/**
 * The vocabulary of fixing: a codemod proposes text edits for one issue; the verifier decides
 * whether they may stay. Nothing here touches files or pages.
 */
import type { Issue } from "../group.ts";

/** Replace [start, end) of a project file's text with `text`. Offsets are UTF-16 indexes. */
export interface TextEdit {
  /** Project-relative path, "/" separators. */
  file: string;
  start: number;
  end: number;
  text: string;
}

/**
 * What a fix may change on screen and in the accessibility tree, besides removing the issue:
 * - none: nothing at all (a lang attribute, a selector only used on focus);
 * - element: only inside the fixed element's box / its own line in the tree.
 */
export type Allowance = "none" | "element";

export interface FixProposal {
  /** Codemod id, e.g. "div-to-button". */
  codemod: string;
  /** One line for people: what the edit does. */
  description: string;
  edits: TextEdit[];
  allow: { pixels: Allowance; tree: Allowance };
}

/** Why an issue gets no automatic fix. */
export type Skip =
  | { kind: "needs-text"; reason: string }
  | { kind: "needs-person"; reason: string }
  | { kind: "not-mapped"; reason: string };

export type FixOutcome =
  | { kind: "verified"; issue: Issue; proposal: FixProposal; patch: string; notes: string[] }
  | { kind: "rejected"; issue: Issue; proposal: FixProposal; reasons: string[] }
  | ({ issue: Issue } & Skip);
