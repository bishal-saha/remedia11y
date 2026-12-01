/**
 * The Claude drafter: one structured-output call per issue.
 *
 * - Model: claude-opus-5-5 by default (configurable). Its thinking is always on; effort "low"
 *   keeps a short writing task short.
 * - Output: JSON constrained by a Zod schema (`betaZodOutputFormat`) and validated again here,
 *   never free text.
 * - Refusals: server-side fallbacks ("default" routing, beta server-side-fallback-2026-07-01);
 *   a refusal that stands becomes "no draft", never an edit.
 * - Errors: the SDK's typed errors become "no draft" with the reason; the SDK already retries
 *   429/5xx twice.
 * - Cost: from the response's usage and the model that served it.
 * Credentials come from the environment the SDK reads (ANTHROPIC_API_KEY, or an `ant auth login`
 * profile); nothing else from the environment is sent.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { costOf, type DraftRequest, type DraftResult, type TextDrafter } from "./drafter.ts";

export const DEFAULT_MODEL = "claude-opus-5-5";

const DraftSchema = z.object({
  text: z.string(),
  decorative: z.boolean(),
  reason: z.string(),
});

const SYSTEM = `You write short accessible names for web page elements, to fix WCAG failures. A person reviews every draft before it ships.

Rules:
- Alt text (images): say what the image shows that matters on this page, as the page uses it. Do not start with "image of" or "picture of". At most 125 characters. If the image adds nothing beyond nearby text and is only decoration, set decorative to true and text to "".
- Names (buttons, links): say what it does or where it goes, in 1 to 5 words ("Add to wishlist", "Follow us on Instagram"). Use the visible icon, the surrounding text and the code to work it out.
- Labels (form fields): say what to enter ("Quantity", "Email address").
- Use the page's language. Never invent facts the context does not support; if unsure, prefer plain, literal words and say why in reason.
- text must not contain quotes, angle brackets or braces.
- reason: one sentence for the reviewer.`;

const KIND_TASK = {
  alt: "Write the alt text for this image.",
  name: "Write the accessible name for this control.",
  label: "Write the label for this form field.",
} as const;

/** The user message: the crop (when there is one), then the facts. Exported for tests. */
export function buildMessage(request: DraftRequest): Anthropic.Beta.BetaContentBlockParam[] {
  const facts = [
    KIND_TASK[request.kind],
    `Rule: ${request.ruleId}`,
    `Page: ${request.pageTitle} (${request.pageUrl})`,
    `Element: ${request.html}`,
    `Nearby text: ${request.nearbyText || "(none)"}`,
    request.source
      ? `Source ${request.source.file} from line ${request.source.startLine}:\n${request.source.text}`
      : "",
    request.callSite
      ? `Where the component is used, ${request.callSite.file} from line ${request.callSite.startLine}:\n${request.callSite.text}`
      : "",
  ].filter(Boolean);
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (request.image) {
    blocks.push({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: request.image },
    });
  }
  blocks.push({ type: "text", text: facts.join("\n\n") });
  return blocks;
}

export class ClaudeDrafter implements TextDrafter {
  readonly model: string;
  readonly #client: Anthropic;

  constructor(options: { model?: string; client?: Anthropic } = {}) {
    this.model = options.model ?? DEFAULT_MODEL;
    this.#client = options.client ?? new Anthropic();
  }

  async draft(request: DraftRequest): Promise<DraftResult> {
    try {
      // create, not parse: parse throws on an empty refusal before stop_reason can be read,
      // and the call's cost would be lost. The JSON is validated below instead.
      const response = await this.#client.beta.messages.create({
        model: this.model,
        max_tokens: 2_000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: SYSTEM,
        output_config: { effort: "low", format: betaZodOutputFormat(DraftSchema) },
        messages: [{ role: "user", content: buildMessage(request) }],
      });
      const spend = spendOf(response);
      if (response.stop_reason === "refusal") {
        return { failed: "the model declined to write this", ...spend };
      }
      if (response.stop_reason === "max_tokens") {
        return { failed: "the model's answer was incomplete", ...spend };
      }
      // With a fallback, content keeps what the declining model wrote before the fallback block:
      // the answer is the text after the last one.
      const lastFallback = response.content.map((b) => b.type).lastIndexOf("fallback");
      const text =
        response.content.slice(lastFallback + 1).find((b) => b.type === "text")?.text ?? "";
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return { failed: "the model's answer was not valid JSON", ...spend };
      }
      const parsed = DraftSchema.safeParse(json);
      if (!parsed.success) return { failed: "the model's answer had the wrong shape", ...spend };
      return { draft: parsed.data, ...spend };
    } catch (error) {
      const failed =
        error instanceof Anthropic.AuthenticationError
          ? "no valid Anthropic credentials (set ANTHROPIC_API_KEY or run `ant auth login`)"
          : error instanceof Anthropic.RateLimitError
            ? "rate limited by the API"
            : error instanceof Anthropic.APIError
              ? `API error ${error.status ?? ""}: ${error.message}`
              : `drafting failed: ${error instanceof Error ? error.message : String(error)}`;
      return { failed, costUsd: 0, inputTokens: 0, outputTokens: 0 };
    }
  }
}

/**
 * Tokens and cost of a response. With a server-side fallback the top-level usage covers every
 * model that ran; each entry of usage.iterations says which model and how much, so price those.
 */
export function spendOf(response: {
  model: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    iterations?: { model?: string | null; input_tokens?: number; output_tokens?: number }[] | null;
  };
}): { costUsd: number; inputTokens: number; outputTokens: number } {
  const { usage } = response;
  const parts = usage.iterations?.filter((i) => typeof i.input_tokens === "number") ?? [];
  const costUsd =
    parts.length > 0
      ? parts.reduce(
          (sum, i) =>
            sum + costOf(i.model ?? response.model, i.input_tokens ?? 0, i.output_tokens ?? 0),
          0,
        )
      : costOf(response.model, usage.input_tokens, usage.output_tokens);
  return { costUsd, inputTokens: usage.input_tokens, outputTokens: usage.output_tokens };
}
