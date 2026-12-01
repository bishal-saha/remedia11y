/**
 * Drafting words with a language model: what we ask, what we accept back, what it costs.
 *
 * The model only ever writes the words (an alt text, a button name, a label). Where they go is
 * decided by deterministic codemods, and the result is verified in the browser like any fix. Every
 * draft is marked for a person to review: a model cannot know for certain what an image means to
 * the people who put it there.
 */

/** What kind of words the issue needs. */
export type TextKind = "alt" | "name" | "label";

const KINDS: Record<string, TextKind> = {
  "image-alt": "alt",
  "input-image-alt": "alt",
  "role-img-alt": "alt",
  "svg-img-alt": "alt",
  "area-alt": "alt",
  "button-name": "name",
  "link-name": "name",
  "input-button-name": "name",
  "aria-command-name": "name",
  label: "label",
  "select-name": "label",
  "aria-input-field-name": "label",
};

/** null: not a rule a draft can fix (titles, dialog names: a person decides). */
export function kindFor(ruleId: string): TextKind | null {
  return KINDS[ruleId] ?? null;
}

export interface DraftRequest {
  ruleId: string;
  kind: TextKind;
  /** The element's markup as the browser has it. */
  html: string;
  /** Visible text around the element: its heading, its parent's text. */
  nearbyText: string;
  pageTitle: string;
  pageUrl: string;
  /** A screenshot crop of the element (PNG), for images and icons. */
  image?: string;
  /** The source lines around the element, and around where its component is used. */
  source?: { file: string; startLine: number; text: string };
  callSite?: { file: string; startLine: number; text: string };
}

export interface Draft {
  /** The words to use ("" only when decorative). */
  text: string;
  /** Only for images: purely decorative, so alt="" is right. */
  decorative: boolean;
  /** One sentence: why these words. Shown to the reviewer (clipped, control characters removed). */
  reason: string;
}

/** Model text for a terminal or a report: one line, no control/format characters, clipped. */
export function displayText(text: string, max = 200): string {
  const plain = text
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
}

export interface DraftResult {
  draft?: Draft;
  /** Why no draft: the model declined, or the call failed. */
  failed?: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
}

export interface TextDrafter {
  readonly model: string;
  draft(request: DraftRequest): Promise<DraftResult>;
}

const LIMITS: Record<TextKind, number> = { alt: 125, name: 60, label: 60 };

/** Words that name the kind of thing instead of saying what it is or does. */
const GENERIC =
  /^(image|img|picture|photo|graphic|icon|logo|button|link|click here|here|more|read more|label|input|field|text|untitled|placeholder|todo)\.?$/i;
const GENERIC_PREFIX = /^(image|picture|photo|graphic|icon) of\b/i;

/**
 * Why a draft cannot be used (or null when it can). Checked before any file is touched.
 * A draft that passes still goes through the verifier, and still needs a person's review.
 */
export function rejectDraft(draft: Draft, request: DraftRequest): string | null {
  const text = draft.text.trim();
  if (draft.decorative) {
    if (request.kind !== "alt" || !/^<img\b/i.test(request.html.trim())) {
      return "only an <img> can be decorative";
    }
    return text === "" ? null : "a decorative image takes an empty alt";
  }
  if (text === "") return "the draft is empty";
  if (text.length > LIMITS[request.kind]) {
    return `the draft is ${text.length} characters (at most ${LIMITS[request.kind]})`;
  }
  if (GENERIC.test(text)) return `"${text}" names the kind of element, not what it is or does`;
  if (GENERIC_PREFIX.test(text)) return `"${text}": say what is shown, without "image of"`;
  const fileName = /\bsrc="([^"]+)"/i.exec(request.html)?.[1]?.split("/").pop()?.toLowerCase();
  if (fileName && [fileName, fileName.replace(/\.\w+$/, "")].includes(text.toLowerCase())) {
    return "the draft is the file name";
  }
  // Nothing that could break out of an attribute, decode into something else (& entities,
  // backslash escapes), hide in the file or the terminal (control, bidi and other format
  // characters, line breaks) or look like quoting.
  if (/[<>{}"'`&\\\u201c\u201d\u2018\u2019]/.test(text) || /[\p{Cc}\p{Cf}]/u.test(text)) {
    return "the draft contains characters that do not belong in an attribute";
  }
  return null;
}

/** US$ per million tokens (input, output), first-party API rates, cached 2026-11-03. */
export const PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-fable-5-2": { input: 8, output: 40 },
};

/** Cost of one call; unknown models are priced like the most expensive known one (never 0). */
export function costOf(model: string, inputTokens: number, outputTokens: number): number {
  const fallback = { input: 8, output: 40 };
  const price = PRICES[model] ?? fallback;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}
