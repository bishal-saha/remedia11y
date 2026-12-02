/**
 * The pull request for one verified fix: branch name, commit message, title, body, labels.
 *
 * Pure: a bundle's meta in, text out. Everything quoted from the page or written by a model
 * (element HTML, selector, verifier notes, drafted words) goes through the safe Markdown helpers;
 * a PR body is read by people who will click on it and by GitHub, which would act on a mention.
 */
import { createHash } from "node:crypto";
import { code, codeBlock, link, text } from "../ci/markdown.ts";
import type { BundleMeta } from "../fix/bundle.ts";
import { VERSION } from "../index.ts";

/** Marker carrying the issue's fingerprint, so a rerun finds its own PR. */
export const PR_MARKER = "<!-- remedia11y:pr";
export const LABELS = ["accessibility", "remedia11y"];

/** What a reviewer should look at, by codemod. */
const CHECKLIST: Record<string, string[]> = {
  "contrast-color": [
    "The new colour still fits the design (it is the closest colour that reaches the contrast ratio).",
    "Other elements using the same CSS rule still look right (the rule is shared).",
  ],
  "add-lang": ["The language is right for the page's main content."],
  "div-to-button": [
    "The control still looks the same (button styles are reset in the patch).",
    "It still works with a mouse, and now with Enter and Space.",
  ],
  "div-keyboard": [
    "Tab reaches the control, and Enter and Space do what a click does.",
    "Consider a real `<button>` instead when the styling allows it.",
  ],
  "focus-visible-selector": [
    "Tab through the page: every control shows a clear focus outline.",
    "Mouse clicks do not leave an outline behind (that is what :focus-visible is for).",
  ],
  "reflow-max-width": [
    "At 320 px wide (or 400 % zoom) the content reads without scrolling sideways.",
    "At normal width the layout is unchanged.",
  ],
  "draft-name": [
    "**The words are true and useful**: they say what the image shows or what the control does, in the page's language.",
  ],
  "draft-name-prop": [
    "**The words are true and useful**: they say what the image shows or what the control does, in the page's language.",
    "The prop is set at the right call site (every place the component is used gets its own words).",
  ],
};

const GENERAL = [
  "Try the changed part with the keyboard alone.",
  "If you can, check it with a screen reader (NVDA, VoiceOver or TalkBack).",
];

export function branchName(meta: Pick<BundleMeta, "ruleId" | "fingerprint">): string {
  const rule = meta.ruleId
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .slice(0, 40);
  const id = createHash("sha256").update(meta.fingerprint).digest("hex").slice(0, 8);
  return `remedia11y/${rule}-${id}`;
}

function wcagLabel(meta: BundleMeta): string {
  if (meta.bestPractice || meta.wcag.length === 0) return "best practice";
  return `WCAG ${meta.wcag.join(", ")}${meta.level === null ? "" : ` (Level ${meta.level})`}`;
}

export function prTitle(meta: BundleMeta): string {
  // The file the edit is in (for a CSS fix that is the stylesheet, not the element's page).
  const where = meta.files.length === 1 ? meta.files[0] : `${meta.files.length} files`;
  const title = `a11y: ${meta.help} (${wcagLabel(meta)}) in ${where}`;
  // One line, no control characters, GitHub's limit is 256.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
  return title.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200);
}

export function commitMessage(meta: BundleMeta): string {
  return `${prTitle(meta)}\n\n${meta.description}\nRule: ${meta.ruleId} (${meta.helpUrl}).\nVerified by remedia11y in ${meta.checked} page states.\n`;
}

export interface Images {
  before: string;
  after: string;
}

export function prBody(meta: BundleMeta, images: Images | null): string {
  const out: string[] = [];
  out.push(`${PR_MARKER} fingerprint=${meta.fingerprint} -->`);

  if (meta.draft !== null) {
    out.push(
      "",
      `> [!WARNING]`,
      `> **The words in this fix were drafted by ${text(meta.draft.model, 60)}.** remedia11y checked where they go and that the issue is gone, not whether they are true. Please read them before merging: ${code(meta.draft.text, 160)}`,
    );
  }

  out.push(
    "",
    "## What was wrong",
    "",
    `**${text(meta.help)}** (${link(meta.ruleId, meta.helpUrl)}) · ${wcagLabel(meta)}${meta.impact === null ? "" : ` · impact: ${meta.impact}`}`,
    "",
    `Seen on ${meta.pageCount} page${meta.pageCount === 1 ? "" : "s"} (${meta.pages
      .slice(0, 5)
      .map((p) => code(p, 80))
      .join(
        ", ",
      )}${meta.pageCount > 5 ? ", …" : ""}), ${meta.occurrences} element${meta.occurrences === 1 ? "" : "s"}. The first one: ${code(meta.target, 120)}`,
    "",
    "<details><summary>Element as the scan saw it</summary>",
    "",
    codeBlock(meta.html, "html", 800),
    "",
    "</details>",
  );

  out.push(
    "",
    "## The fix",
    "",
    `${text(meta.description, 300)} (codemod ${code(meta.codemod)}).`,
    "",
    `Files changed: ${meta.files.map((f) => code(f, 120)).join(", ")}${meta.source === null ? "" : `. The element comes from ${code(meta.source)}.`}`,
  );
  if (meta.draft !== null) {
    out.push("", `Why the model chose these words: ${text(meta.draft.reason, 300)}`);
  }

  out.push(
    "",
    "## How it was verified",
    "",
    `remedia11y opened ${meta.checked} page state${meta.checked === 1 ? "" : "s"} in a browser with and without this change, and kept it only because all of these held in every one:`,
    "",
    "- the issue is gone where it was;",
    "- no other check reports anything new;",
    "- the accessibility tree changed only for the fixed element;",
    "- the screen changed only inside the fixed element (layout fixes: only in the state they fix).",
  );
  if (meta.notes.length > 0) {
    out.push("", "<details><summary>What the verifier noted</summary>", "");
    for (const note of meta.notes.slice(0, 10)) out.push(`- ${code(note, 200)}`);
    out.push("", "</details>");
  }
  if (images !== null && meta.shown !== null) {
    const state = meta.shown.state === "default" ? "" : ` (${code(meta.shown.state, 60)})`;
    out.push(
      "",
      `On ${code(meta.shown.page, 80)}${state}:`,
      "",
      "| Before | After |",
      "|---|---|",
      `| ![before](${images.before}) | ![after](${images.after}) |`,
    );
  } else {
    out.push(
      "",
      meta.images
        ? "Before/after pictures were not published with this pull request (`--no-images`, or publishing them failed); they are in the local evidence bundle."
        : "No before/after pictures: the change does not show in a still screenshot of the verified state (a `lang` attribute, or a focus style that only appears while a control has focus).",
    );
  }

  out.push("", "## Please check", "");
  for (const item of [...(CHECKLIST[meta.codemod] ?? []), ...GENERAL]) out.push(`- [ ] ${item}`);

  out.push(
    "",
    "---",
    `Opened by remedia11y ${VERSION}. A verified fix is not proof of accessibility: testing with people who use assistive technology still matters.`,
  );
  return `${out.join("\n")}\n`;
}

export interface Marker {
  fingerprint: string;
  /** The commit remedia11y pushed for this PR. */
  commit: string | null;
  /** Hash of the title and body remedia11y wrote: anything else means a person edited them. */
  stamp: string | null;
}

const MARKER_LINE =
  /^<!-- remedia11y:pr fingerprint=([\w:.-]+)(?: commit=([0-9a-f]{40,64}))?(?: stamp=([0-9a-f]{16}))? -->$/;

/** Read the first line of a PR body this tool wrote. */
export function parseMarker(body: string): Marker | null {
  const match = MARKER_LINE.exec(body.split("\n", 1)[0]?.trim() ?? "");
  if (!match) return null;
  return { fingerprint: match[1] as string, commit: match[2] ?? null, stamp: match[3] ?? null };
}

export function fingerprintOf(body: string): string | null {
  return parseMarker(body)?.fingerprint ?? null;
}

/** Everything after the marker line, line endings as GitHub may store them (CRLF) normalised. */
const rest = (body: string) =>
  body
    .replace(/\r\n/g, "\n")
    .replace(/^[^\n]*\n?/, "")
    .trimEnd();

const stampOf = (title: string, body: string) =>
  createHash("sha256")
    .update(`${title}\n${rest(body)}`)
    .digest("hex")
    .slice(0, 16);

/** The body as pushed: the marker carries the commit and a stamp of exactly this title + text. */
export function stampedBody(
  title: string,
  body: string,
  commit: string,
  fingerprint: string,
): string {
  return `${PR_MARKER} fingerprint=${fingerprint} commit=${commit} stamp=${stampOf(title, body)} -->\n${rest(body)}\n`;
}

/** A person changed the title or text since remedia11y last wrote them (or the marker is gone). */
export function editedByPerson(pr: { title: string; body: string }): boolean {
  const marker = parseMarker(pr.body);
  return marker?.stamp == null || stampOf(pr.title, pr.body) !== marker.stamp;
}
