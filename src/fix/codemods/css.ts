/**
 * Codemods that edit a CSS rule (found by fix/css.ts). Each edits as little text as possible and
 * refuses values it does not fully understand (custom properties, functions, shorthands with
 * several parts) rather than guess.
 */
import { fixContrast, parseColor, parseContrastSummary, toHex } from "../color.ts";
import { type CssDeclaration, cssRules } from "../css.ts";
import type { TextEdit } from "../model.ts";
import type { CodemodResult } from "./markup.ts";

/** color-contrast: move the text colour's lightness until it meets the ratio axe asks for. */
export function contrastColor(decl: CssDeclaration, axeSummary: string): CodemodResult {
  const facts = parseContrastSummary(axeSummary);
  if (facts === null)
    return { reason: "axe did not report the colours (image or gradient background?)" };
  const declared = parseColor(decl.value);
  if (declared === null)
    return { reason: `"${decl.value}" is not a plain colour (a token or function?)` };
  // The declared colour must be the one on screen; otherwise opacity, filters or another rule
  // are involved and changing this value may not be the fix.
  if (toHex(declared) !== toHex(facts.fg)) {
    return { reason: `the rule says ${decl.value} but the text is drawn in ${toHex(facts.fg)}` };
  }
  const fixed = fixContrast(facts.fg, facts.bg, facts.ratio);
  if (fixed === null)
    return { reason: "no colour of this hue reaches the ratio on this background" };
  const hex = toHex(fixed);
  return {
    proposals: [
      {
        codemod: "contrast-color",
        description: `Text colour ${decl.value} → ${hex} in ${decl.selector.text} (${facts.ratio}:1)`,
        edits: [{ file: decl.file, start: decl.valueStart, end: decl.valueEnd, text: hex }],
        allow: { pixels: "element", tree: "none" },
        // Every element this rule colours may change, not only the one axe reported.
        regions: splitSelectors(decl.selector.text)
          .map((s) => s.replace(/:{1,2}[\w-]+(\([^)]*\))?/g, "").trim())
          .filter(Boolean),
      },
    ],
  };
}

/** Top-level commas only: "a, b:is(c, d)" → ["a", "b:is(c, d)"]. */
export function splitSelectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** ":focus" not followed by -visible / -within (global: for replace only, never .test). */
const PLAIN_FOCUS = /:focus(?![-\w])/g;
const hasPlainFocus = (selector: string) => /:focus(?![-\w])/.test(selector);

/**
 * r11y-focus-visible: `X:focus { outline: none }` hides the focus ring from keyboard users too.
 * Take the declaration out of the rule and add it back for mouse focus only:
 *   X:focus { …the rest… }
 *   X:focus:not(:focus-visible) { outline: none; }
 */
export function focusVisibleSelector(decl: CssDeclaration, text: string): CodemodResult {
  if (decl.name !== "outline" && decl.name !== "outline-style" && decl.name !== "outline-width") {
    return { reason: `${decl.name} is not an outline declaration` };
  }
  if (!/^(none|0|0px)$/i.test(decl.value.trim())) {
    return { reason: `outline "${decl.value}" is not "none"` };
  }
  const selectors = splitSelectors(decl.selector.text);
  if (selectors.length === 0 || !selectors.every(hasPlainFocus)) {
    return { reason: `"${decl.selector.text}" is not a plain :focus rule` };
  }
  // Remove the declaration and the ";" after it (or before it, if it was the last).
  let start = decl.start;
  let end = decl.end;
  const after = text.slice(end).match(/^\s*;/)?.[0];
  if (after) end += after.length;
  while (start > 0 && /[ \t]/.test(text[start - 1] ?? "")) start--;
  // The end of this rule (not of a nested block inside it, nor a "}" in a comment).
  const rule = cssRules(text).find((r) => r.bodyStart <= decl.start && decl.end <= r.bodyEnd);
  if (rule === undefined)
    return { reason: "the rule is nested or could not be read: a person should edit it" };
  const close = rule.bodyEnd;
  const mouseOnly = selectors.map((s) => s.replace(PLAIN_FOCUS, ":focus:not(:focus-visible)"));
  const replacement = `${mouseOnly.join(", ")} { ${decl.name}: ${decl.value.trim()}; }`;
  // Without the outline the rule may be empty: then replace the whole rule rather than leave
  // "a:focus { }" behind.
  const rest = (text.slice(rule.bodyStart, start) + text.slice(end, close)).replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  const edits: TextEdit[] =
    rest.trim() === ""
      ? [{ file: decl.file, start: rule.start, end: close + 1, text: replacement }]
      : [
          { file: decl.file, start, end, text: "" },
          { file: decl.file, start: close + 1, end: close + 1, text: `\n${replacement}` },
        ];
  return {
    proposals: [
      {
        codemod: "focus-visible-selector",
        description: `Keep the focus ring for keyboard users: ${decl.name}: ${decl.value} only for ${mouseOnly.join(", ")}`,
        edits,
        allow: { pixels: "none", tree: "none" },
      },
    ],
  };
}

/**
 * r11y-reflow: a fixed `width: 600px` makes a narrow window scroll sideways. Add a max-width right
 * after it, so wide windows look the same and narrow ones fit. `extra` = the element's horizontal
 * padding + border in px when box-sizing is content-box (they add to the width).
 */
export function reflowMaxWidth(decl: CssDeclaration, text: string, extra: number): CodemodResult {
  if (decl.name !== "width") return { reason: `the overflow comes from ${decl.name}, not width` };
  const px = /^(\d+(?:\.\d+)?)px$/.exec(decl.value.trim());
  if (px === null) return { reason: `width "${decl.value}" is not a fixed px value` };
  const ruleEnd = text.indexOf("}", decl.end);
  const body = text.slice(text.lastIndexOf("{", decl.start) + 1, ruleEnd);
  if (/(^|[;\s{])max-width\s*:/.test(body)) return { reason: "the rule already sets max-width" };
  const maxWidth = extra > 0 ? `calc(100% - ${extra}px)` : "100%";
  const semicolon = text.slice(decl.end).match(/^\s*;/)?.[0] ?? "";
  const at = decl.end + semicolon.length;
  return {
    proposals: [
      {
        codemod: "reflow-max-width",
        description: `Let ${decl.selector.text} shrink in narrow windows: max-width: ${maxWidth}`,
        edits: [
          {
            file: decl.file,
            start: at,
            end: at,
            text: `${semicolon ? "" : ";"} max-width: ${maxWidth};`,
          },
        ],
        allow: { pixels: "none", tree: "none" },
        // At 320 px the page is meant to get narrower; everywhere else nothing may move.
        relayout: ["viewport: 320px"],
      },
    ],
  };
}
