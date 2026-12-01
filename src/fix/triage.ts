/**
 * First decision for every issue: is there a codemod for it, does it need words (phase 5), or
 * does it need a person? Pure: works on the issue alone. The page-level part of the risk gate
 * (composite widgets around the element) is `riskyContext`, checked when the page is open.
 */
import type { Issue } from "../group.ts";
import type { Skip } from "./model.ts";

/** Rules with a deterministic codemod, and the codemod's id. */
export const CODEMODS: Record<string, string> = {
  "html-has-lang": "add-lang",
  "html-lang-valid": "add-lang",
  "r11y-keyboard": "div-to-button",
  "color-contrast": "contrast-color",
  "r11y-focus-visible": "focus-visible-selector",
  "r11y-reflow": "reflow-max-width",
};

/**
 * Rules whose fix is words: a name, a label, alternative text. A codemod cannot know what an
 * image shows or what a button does, so these wait for phase 5 (an LLM draft, reviewed by a
 * person) instead of getting an invented text.
 */
export const NEEDS_TEXT = new Set([
  "image-alt",
  "input-image-alt",
  "role-img-alt",
  "svg-img-alt",
  "area-alt",
  "object-alt",
  "button-name",
  "link-name",
  "label",
  "select-name",
  "input-button-name",
  "aria-command-name",
  "aria-input-field-name",
  "aria-toggle-field-name",
  "aria-dialog-name",
  "document-title",
  "frame-title",
]);

export type Triage = { kind: "codemod"; codemod: string } | Skip;

export function triage(issue: Issue): Triage {
  const source = issue.source;
  if (NEEDS_TEXT.has(issue.ruleId)) {
    return { kind: "needs-text", reason: "the fix is words (a name, label or text alternative)" };
  }
  const codemod = CODEMODS[issue.ruleId];
  if (codemod === undefined) {
    return { kind: "needs-person", reason: `no automatic fix for ${issue.ruleId}` };
  }
  // CSS codemods find their own location (the CSS rule) at fix time; the others edit the
  // element's own source and need it for certain.
  const cssCodemod = codemod !== "add-lang" && codemod !== "div-to-button";
  if (!cssCodemod && (source === undefined || source.confidence !== "exact" || !source.host)) {
    return {
      kind: "not-mapped",
      reason: "the element's own source line is not known for certain (needs an exact mapping)",
    };
  }
  return { kind: "codemod", codemod };
}

/** Roles of widgets whose keyboard model a codemod must not touch (they manage focus themselves). */
export const COMPOSITE_ROLES = [
  "grid",
  "treegrid",
  "tree",
  "listbox",
  "menu",
  "menubar",
  "tablist",
  "combobox",
  "radiogroup",
  "toolbar",
];

/**
 * The risk gate's page-level half, for an element's own markers and those of its ancestors:
 * a composite widget, drag and drop, rich text or a live region → a person decides.
 * `chain` lists, from the element up, each node's role, and whether it is draggable,
 * contenteditable or a live region.
 */
export function riskyContext(
  chain: readonly { role: string; draggable: boolean; editable: boolean; live: boolean }[],
): string | null {
  for (const node of chain) {
    if (COMPOSITE_ROLES.includes(node.role)) return `inside a ${node.role} widget`;
    if (node.draggable) return "part of drag and drop";
    if (node.editable) return "inside rich-text editing";
    if (node.live) return "inside a live region";
  }
  return null;
}
