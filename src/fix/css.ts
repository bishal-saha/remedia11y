/**
 * CSS source mapping: which rule in which project file gives an element a CSS property.
 *
 * Chrome's DevTools protocol lists every rule that matches an element, with the stylesheet it
 * came from and the exact range of each declaration (0-based line/column in the sheet's text).
 * - A stylesheet served as-is (a static site): its text is the file's text, so the ranges are
 *   positions in the file. Checked by comparing the texts.
 * - A compiled stylesheet (Next, Vite): its source map names the project file. Positions in it are
 *   not trusted (Turbopack maps point into a reformatted copy), so the rule is found in that file by
 *   its exact selector, and only a single match counts.
 * Inline style="" attributes, user-agent styles and anything not traceable to a project file give
 * a reason instead of a location.
 */
import type { CDPSession, Page } from "playwright";
import type { Symbolicator } from "../mapper/stack.ts";
import { offsetOf } from "./codemods/locate.ts";

/** A declaration inside a project file, with offsets for editing. */
export interface CssDeclaration {
  file: string;
  /** The rule's selector text and its range in the file. */
  selector: { text: string; start: number; end: number };
  name: string;
  value: string;
  /** Range of the whole declaration ("color: #aaa"), without the ";". */
  start: number;
  end: number;
  valueStart: number;
  valueEnd: number;
}

export interface CssContext {
  /** Project-relative file of a stylesheet URL served as-is (static sites), or null. */
  staticFile(url: string): string | null;
  /** Read a project file (only inside the project). */
  read(file: string): string;
  /** For compiled stylesheets. */
  symbolicator?: Symbolicator;
}

interface Range {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

interface CdpRule {
  origin: string;
  styleSheetId?: string;
  selectorList: { text: string; range?: Range };
  style: {
    range?: Range;
    cssProperties: {
      name: string;
      value: string;
      important?: boolean;
      range?: Range;
      disabled?: boolean;
      /** false: the browser could not parse it, so it does not apply. */
      parsedOk?: boolean;
    }[];
  };
}

type Found = { found: CssDeclaration } | { reason: string };

/**
 * The declaration that decides `property` for the element at `selector` (a CSS selector for one
 * element in the main document). `pseudo`: force :focus / :focus-visible first.
 */
export async function locateDeclaration(
  page: Page,
  selector: string,
  property: string,
  context: CssContext,
  pseudo: string[] = [],
): Promise<Found> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const sheets = new Map<string, string>();
    cdp.on(
      "CSS.styleSheetAdded",
      (event: { header: { styleSheetId: string; sourceURL: string } }) => {
        sheets.set(event.header.styleSheetId, event.header.sourceURL);
      },
    );
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    if (!nodeId) return { reason: "the element is no longer on the page" };
    if (pseudo.length > 0) {
      await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: pseudo });
    }
    const matched = (await cdp.send("CSS.getMatchedStylesForNode", { nodeId })) as unknown as {
      inlineStyle?: { cssProperties: { name: string; range?: Range }[] };
      matchedCSSRules: { rule: CdpRule }[];
    };
    if (matched.inlineStyle?.cssProperties.some((p) => p.name === property && p.range)) {
      return { reason: `${property} is set in a style="" attribute` };
    }
    // The winning declaration: the last !important one, else the last one (rules come in
    // cascade order, lowest first).
    const candidates = matched.matchedCSSRules
      .map((m) => m.rule)
      .flatMap((rule) =>
        rule.style.cssProperties
          .filter((p) => p.name === property && p.range && !p.disabled && p.parsedOk !== false)
          .map((p) => ({ rule, declaration: p })),
      );
    const winner =
      [...candidates].reverse().find((c) => c.declaration.important) ?? candidates.at(-1);
    if (winner === undefined) return { reason: `no stylesheet rule sets ${property}` };
    if (winner.rule.origin !== "regular" || winner.rule.styleSheetId === undefined) {
      return { reason: `${property} comes from the browser or an extension, not the site` };
    }
    const url = sheets.get(winner.rule.styleSheetId) ?? "";
    const sheetText = await sheetTextOf(cdp, winner.rule.styleSheetId);
    return await toProject(url, sheetText, winner.rule, winner.declaration, context);
  } catch (error) {
    return {
      reason: `CSS lookup failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    await cdp.detach().catch(() => {});
  }
}

async function sheetTextOf(cdp: CDPSession, styleSheetId: string): Promise<string> {
  const { text } = (await cdp.send("CSS.getStyleSheetText", { styleSheetId })) as { text: string };
  return text;
}

async function toProject(
  url: string,
  sheetText: string,
  rule: CdpRule,
  declaration: { name: string; range?: Range },
  context: CssContext,
): Promise<Found> {
  const range = declaration.range as Range;
  // 1. Served as-is: positions in the sheet are positions in the file.
  const file = url === "" ? null : context.staticFile(url);
  if (file !== null) {
    let text: string;
    try {
      text = context.read(file);
    } catch {
      return { reason: `cannot read ${file}` };
    }
    if (text !== sheetText) return { reason: `${file} differs from what the browser loaded` };
    const at = offsetOf(text, range.startLine + 1, range.startColumn + 1);
    const selectorRange = rule.selectorList.range;
    const selectorAt = selectorRange
      ? offsetOf(text, selectorRange.startLine + 1, selectorRange.startColumn + 1)
      : -1;
    return readDeclaration(text, file, at, declaration.name, selectorAt);
  }
  // 2. Compiled: follow the stylesheet's source map.
  if (context.symbolicator === undefined || url === "") {
    return { reason: "the stylesheet is not a project file (give --source to follow its map)" };
  }
  const mapped = await context.symbolicator.resolve({
    fn: "",
    url,
    line: range.startLine + 1,
    column: range.startColumn + 1,
  });
  if (mapped.kind !== "project")
    return { reason: "the stylesheet's source map does not lead to the project" };
  let text: string;
  try {
    text = context.read(mapped.at.file);
  } catch {
    return { reason: `cannot read ${mapped.at.file}` };
  }
  return findInRule(text, mapped.at.file, rule.selectorList.text, declaration.name);
}

/** CSS rules of a file: selector and body ranges, @media and other blocks looked into. */
export function cssRules(
  text: string,
): { selector: string; start: number; bodyStart: number; bodyEnd: number }[] {
  // Blank out comments, keeping every offset.
  const plain = text.replace(/\/\*[\s\S]*?\*\//g, (c) => " ".repeat(c.length));
  const rules: { selector: string; start: number; bodyStart: number; bodyEnd: number }[] = [];
  let preludeStart = 0;
  const open: { start: number; brace: number }[] = [];
  for (let i = 0; i < plain.length; i++) {
    const ch = plain[i];
    if (ch === "{") {
      open.push({ start: preludeStart, brace: i });
      preludeStart = i + 1;
    } else if (ch === "}") {
      const block = open.pop();
      if (block !== undefined) {
        const prelude = plain.slice(block.start, block.brace).trim();
        const nested = plain.slice(block.brace + 1, i).includes("{");
        if (!prelude.startsWith("@") && !nested) {
          const start = block.start + plain.slice(block.start, block.brace).search(/\S/);
          rules.push({ selector: prelude, start, bodyStart: block.brace + 1, bodyEnd: i });
        }
      }
      preludeStart = i + 1;
    } else if (ch === ";" && open.length === 0) {
      preludeStart = i + 1;
    }
  }
  return rules;
}

const squash = (selector: string) =>
  selector
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .trim();

/** The one rule in a file with this selector that declares `name`, and that declaration. */
export function findInRule(text: string, file: string, selector: string, name: string): Found {
  const plain = text.replace(/\/\*[\s\S]*?\*\//g, (c) => " ".repeat(c.length));
  const hits = cssRules(text)
    .filter((r) => squash(r.selector) === squash(selector))
    .flatMap((r) => {
      const body = plain.slice(r.bodyStart, r.bodyEnd);
      const at = new RegExp(`(^|[;{\\s])(${name.replace(/[-]/g, "\\-")})\\s*:`).exec(body);
      return at === null ? [] : [{ rule: r, at: r.bodyStart + at.index + (at[1] ?? "").length }];
    });
  if (hits.length !== 1) {
    return {
      reason:
        hits.length === 0
          ? `no "${selector}" rule declaring ${name} in ${file}`
          : `"${selector}" declares ${name} in ${hits.length} places in ${file}`,
    };
  }
  const hit = hits[0] as (typeof hits)[number];
  return readDeclaration(text, file, hit.at, name, hit.rule.start);
}

const DECLARATION = /^([-\w]+)\s*:\s*([^;}]*?)\s*(?=;|}|$)/;

/**
 * Read the declaration starting at `at` in a CSS file and the selector of its rule. The name must
 * be the expected one: a source map that lands anywhere else is not trusted.
 */
export function readDeclaration(
  text: string,
  file: string,
  at: number,
  name: string,
  selectorAt: number,
): Found {
  const match = at < 0 ? null : DECLARATION.exec(text.slice(at));
  if (match === null || match[1] !== name) {
    return { reason: `could not find "${name}" at the mapped place in ${file}` };
  }
  const value = match[2] ?? "";
  const valueStart = at + match[0].indexOf(value, (match[1] as string).length + 1);
  // The rule's selector, up to the "{".
  const brace = text.lastIndexOf("{", at);
  if (brace < 0) return { reason: `no rule around "${name}" in ${file}` };
  // Without a known start, the selector begins after the previous "}", "{" (an @media block) or
  // ";" (an @import line).
  const previous = Math.max(
    text.lastIndexOf("}", brace - 1),
    text.lastIndexOf("{", brace - 1),
    text.lastIndexOf(";", brace - 1),
  );
  let start = selectorAt >= 0 ? selectorAt : previous + 1;
  while (start < brace && /\s/.test(text[start] ?? "")) start++;
  // Skip a comment before the selector.
  const comment = text.lastIndexOf("*/", brace);
  if (selectorAt < 0 && comment >= start) start = comment + 2;
  while (start < brace && /\s/.test(text[start] ?? "")) start++;
  let end = brace;
  while (end > start && /\s/.test(text[end - 1] ?? "")) end--;
  return {
    found: {
      file,
      selector: { text: text.slice(start, end), start, end },
      name,
      value,
      start: at,
      end: valueStart + value.length,
      valueStart,
      valueEnd: valueStart + value.length,
    },
  };
}
