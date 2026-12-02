/**
 * Safe Markdown for GitHub (PR bodies, PR comments, job summaries).
 *
 * Anything that came from the scanned page or a model (element HTML, selectors, drafted words,
 * verifier notes quoting the page) is untrusted: it could close a code span, start an HTML tag,
 * add a link or an image that loads from another server, or @-mention people. So it goes in code
 * spans/blocks with a fence longer than any backtick run inside, or through `text()`, which
 * escapes Markdown and breaks mentions.
 */

/** Longest run of backticks in `value`. */
function longestRun(value: string): number {
  let longest = 0;
  for (const match of value.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  return longest;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/g;

/** Cut to `max` characters (by code point), marking the cut. */
export function clip(value: string, max: number): string {
  const chars = [...value];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : value;
}

/** Inline code on one line: `` `x` ``, or ``` `` a`b `` ``` when the text has backticks. */
export function code(value: string, max = 200): string {
  const flat = clip(value.replace(CONTROL, "").replace(/\s+/g, " ").trim(), max);
  if (flat === "") return "` `";
  const fence = "`".repeat(longestRun(flat) + 1);
  const pad = flat.startsWith("`") || flat.endsWith("`") ? " " : "";
  return `${fence}${pad}${flat}${pad}${fence}`;
}

/** A fenced code block that the content cannot close. */
export function codeBlock(value: string, lang = "", max = 2000): string {
  const body = clip(value.replace(CONTROL, ""), max);
  const fence = "`".repeat(Math.max(3, longestRun(body) + 1));
  return `${fence}${lang}\n${body}\n${fence}`;
}

/**
 * Plain text: Markdown and HTML characters escaped, mentions and references broken, one line.
 * `@team` stays readable but does not notify anyone; `#12` does not link an issue.
 */
export function text(value: string, max = 300): string {
  return (
    clip(value.replace(CONTROL, "").replace(/\s+/g, " ").trim(), max)
      .replace(/[\\`*_{}[\]()<>#+!|~]/g, (c) => `\\${c}`)
      .replace(/&/g, "&amp;")
      .replace(/@/g, "@\u2060")
      // No bare links: GitHub turns "https://…" and "www.…" into links on its own.
      .replace(/:\/\//g, ":\u2060//")
      .replace(/\bwww\./gi, (w) => `${w.slice(0, 3)}\u2060.`)
      .replace(/^([-=])/, "\\$1")
      .replace(/^(\d+)\.(\s)/, "$1\\.$2")
  );
}

/** A table cell: like text(), and the pipe is already escaped. */
export const cell = (value: string, max = 120) => text(value, max);

/**
 * Inline code inside a table cell. GitHub splits table cells at every unescaped "|", even inside
 * a code span, which would let the rest of the value out of the span: escape it.
 */
export const cellCode = (value: string, max = 200) => code(value, max).replace(/\|/g, "\\|");

/** A link to a known-good https URL (axe's rule help); anything else becomes plain text. */
export function link(label: string, url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return text(label);
  }
  if (parsed.protocol !== "https:") return text(label);
  return `[${text(label)}](${parsed.href.replace(/[()\s|]/g, encodeURIComponent)})`;
}
