/** The Claude drafter against a stubbed fetch: no network, no key, no cost. */
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { ClaudeDrafter, DEFAULT_MODEL } from "../../src/llm/claude.ts";
import type { DraftRequest } from "../../src/llm/drafter.ts";

const request: DraftRequest = {
  ruleId: "image-alt",
  kind: "alt",
  html: '<img src="boot.svg" class="product-photo">',
  nearbyText: "Ridge Trail Boot",
  pageTitle: "Ridge Trail Boot · Kestrel Outfitters",
  pageUrl: "http://shop.test/product.html",
  image: Buffer.from("png").toString("base64"),
};

/** A client whose fetch records the request and answers with `body` (status 200 unless given). */
function stub(body: object, status = 200) {
  const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const client = new Anthropic({
    apiKey: "test-key",
    maxRetries: 0,
    fetch: async (url, init) => {
      sent.push({
        url: String(url),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)),
      });
      return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json", "request-id": "req_test" },
      });
    },
  });
  return { client, sent };
}

const message = (text: string, stop = "end_turn") => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: DEFAULT_MODEL,
  content: [{ type: "text", text }],
  stop_reason: stop,
  stop_sequence: null,
  usage: { input_tokens: 1000, output_tokens: 100 },
});

describe("ClaudeDrafter", () => {
  it("asks once, with the crop, structured output, low effort and refusal fallbacks", async () => {
    const answer = {
      text: "Brown leather hiking boot",
      decorative: false,
      reason: "Product photo",
    };
    const { client, sent } = stub(message(JSON.stringify(answer)));
    const result = await new ClaudeDrafter({ client }).draft(request);
    expect(result.draft).toEqual(answer);
    expect(result.costUsd).toBeCloseTo((1000 * 4 + 100 * 20) / 1e6, 9);
    expect(sent).toHaveLength(1);
    const body = sent[0]?.body as {
      model: string;
      fallbacks: string;
      output_config: { effort: string; format: { type: string } };
      messages: { content: unknown[] }[];
    };
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.fallbacks).toBe("default");
    expect(body.output_config.effort).toBe("low");
    expect(body.output_config.format.type).toBe("json_schema");
    expect(body.messages[0]?.content[0]).toMatchObject({
      type: "image",
      source: { media_type: "image/png" },
    });
    expect(sent[0]?.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
  });

  it("turns a refusal into no draft, and keeps the cost", async () => {
    const { client } = stub(message("", "refusal"));
    const result = await new ClaudeDrafter({ client }).draft(request);
    expect(result).toMatchObject({ failed: "the model declined to write this" });
    expect(result.costUsd).toBeGreaterThan(0);
  });

  it("turns a bad key into a plain message, with no cost", async () => {
    const { client } = stub(
      { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } },
      401,
    );
    const result = await new ClaudeDrafter({ client }).draft(request);
    expect(result).toEqual({
      failed: "no valid Anthropic credentials (set ANTHROPIC_API_KEY or run `ant auth login`)",
      costUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
    });
  });

  it("refuses answers that are not JSON or have the wrong shape", async () => {
    const notJson = stub(message("Brown boot"));
    expect((await new ClaudeDrafter({ client: notJson.client }).draft(request)).failed).toBe(
      "the model's answer was not valid JSON",
    );
    const wrong = stub(message(JSON.stringify({ alt: "Brown boot" })));
    expect((await new ClaudeDrafter({ client: wrong.client }).draft(request)).failed).toBe(
      "the model's answer had the wrong shape",
    );
  });

  it("prices each model that ran, and reads the answer after a fallback (review p5-s08)", async () => {
    const answer = {
      text: "Brown leather hiking boot",
      decorative: false,
      reason: "Product photo",
    };
    const body = {
      ...message(JSON.stringify(answer)),
      model: "claude-sonnet-5-5",
      content: [
        { type: "text", text: '{"text": "partial' },
        {
          type: "fallback",
          from: { model: "claude-opus-5-5" },
          to: { model: "claude-sonnet-5-5" },
        },
        { type: "text", text: JSON.stringify(answer) },
      ],
      usage: {
        input_tokens: 2000,
        output_tokens: 150,
        iterations: [
          { type: "message", model: "claude-opus-5-5", input_tokens: 1000, output_tokens: 50 },
          {
            type: "fallback_message",
            model: "claude-sonnet-5-5",
            input_tokens: 1000,
            output_tokens: 100,
          },
        ],
      },
    };
    const { client } = stub(body);
    const result = await new ClaudeDrafter({ client }).draft(request);
    expect(result.draft).toEqual(answer);
    // Opus 1000 in + 50 out at $4/$20, Sonnet 1000 in + 100 out at $2/$10.
    expect(result.costUsd).toBeCloseTo((1000 * 4 + 50 * 20 + 1000 * 2 + 100 * 10) / 1e6, 9);
  });
});
