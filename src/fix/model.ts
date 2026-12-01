/**
 * The vocabulary of fixing: a codemod proposes text edits for one issue; the verifier decides
 * whether they may stay. Nothing here touches files or pages.
 */
import type { Issue } from "../group.ts";
import type { Evidence } from "./evidence.ts";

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
 * - name (tree only): the element gains the drafted name and nothing else changes:
 *   `- img` → `- img "Brown leather boot"`.
 */
export type Allowance = "none" | "element" | "name";

export interface FixProposal {
  /** Codemod id, e.g. "div-to-button". */
  codemod: string;
  /** One line for people: what the edit does. */
  description: string;
  edits: TextEdit[];
  allow: { pixels: Allowance; tree: Allowance };
  /**
   * CSS selectors of the elements the fix may change on screen, when that is more than the
   * issue's own elements (a colour rule changes every element it matches).
   */
  regions?: string[];
  /**
   * States whose layout the fix is meant to change (the 320 px state for a reflow fix): there the
   * screen is not compared, only findings and the accessibility tree.
   */
  relayout?: string[];
}

/** Why an issue gets no automatic fix. */
export type Skip =
  | { kind: "needs-text"; reason: string }
  | { kind: "needs-person"; reason: string }
  | { kind: "not-mapped"; reason: string };

export type FixOutcome =
  | {
      kind: "verified";
      issue: Issue;
      proposal: FixProposal;
      patch: string;
      notes: string[];
      /** Set when the words were drafted by a model: a person must review them. */
      draft?: { text: string; reason: string; model: string };
      /** Screenshots of the issue's own state before and after, for the reviewer. */
      evidence?: Evidence;
      /** How many page states the verifier checked. */
      checked: number;
    }
  | { kind: "rejected"; issue: Issue; proposal: FixProposal; reasons: string[] }
  | ({ issue: Issue } & Skip);
