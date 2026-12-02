import { describe, expect, it } from "vitest";
import {
  contrastColor,
  focusVisibleSelector,
  reflowMaxWidth,
  splitSelectors,
} from "../../src/fix/codemods/css.ts";
import type { CodemodResult } from "../../src/fix/codemods/markup.ts";
import { findInRule, readDeclaration } from "../../src/fix/css.ts";
import { applyEdits } from "../../src/fix/edits.ts";

const CSS = `.promo { color: #aaa; font-size: 16px; }
.buy:focus { outline: none; color: navy; }
a:focus, button:focus { outline: 0 }
.promo-strip { width: 600px; padding: 0.5rem; }
.ring:focus-visible { outline: none }
`;

function decl(selector: string, name: string) {
  const found = findInRule(CSS, "style.css", selector, name);
  if (!("found" in found)) throw new Error(found.reason);
  return found.found;
}
function apply(out: CodemodResult): string {
  if ("reason" in out) throw new Error(out.reason);
  return applyEdits(CSS, out.proposals[0]?.edits ?? []);
}

const SUMMARY =
  "Element has insufficient color contrast of 2.32 (foreground color: #aaaaaa, background color: #ffffff, font size: 12.0pt (16px), font weight: normal). Expected contrast ratio of 4.5:1";

describe("contrastColor", () => {
  it("rewrites only the colour value", () => {
    expect(apply(contrastColor(decl(".promo", "color"), SUMMARY))).toBe(
      CSS.replace("color: #aaa;", "color: #767676;"),
    );
  });
  it("refuses tokens, mismatches and summaries without colours", () => {
    const tokenCss = ".promo { color: var(--muted); }";
    const token = findInRule(tokenCss, "s.css", ".promo", "color");
    if (!("found" in token)) throw new Error("x");
    expect(contrastColor(token.found, SUMMARY)).toMatchObject({
      reason: expect.stringContaining("not a plain colour"),
    });
    expect(
      contrastColor(decl(".promo", "color"), SUMMARY.replace("#aaaaaa", "#999999")),
    ).toMatchObject({
      reason: expect.stringContaining("drawn in #999999"),
    });
    expect(contrastColor(decl(".promo", "color"), "background image")).toMatchObject({
      reason: expect.any(String),
    });
  });
});

describe("focusVisibleSelector", () => {
  it("moves outline:none to mouse focus only and keeps the rest of the rule", () => {
    expect(apply(focusVisibleSelector(decl(".buy:focus", "outline"), CSS))).toBe(
      CSS.replace(
        ".buy:focus { outline: none; color: navy; }",
        ".buy:focus { color: navy; }\n.buy:focus:not(:focus-visible) { outline: none; }",
      ),
    );
  });
  it("handles selector lists and replaces a rule left empty (no empty rule behind)", () => {
    const out = apply(focusVisibleSelector(decl("a:focus, button:focus", "outline"), CSS));
    expect(out).toContain(
      "a:focus:not(:focus-visible), button:focus:not(:focus-visible) { outline: 0; }",
    );
    expect(out).not.toMatch(/a:focus, button:focus \{/);
    expect(out).not.toMatch(/\{\s*\}/);
  });
  it("a rule holding only the outline and a comment is replaced too", () => {
    const css = ".buy:focus { /* no ring */ outline: none; }\n";
    const found = findInRule(css, "s.css", ".buy:focus", "outline");
    if (!("found" in found)) throw new Error(found.reason);
    const result = focusVisibleSelector(found.found, css);
    if ("reason" in result) throw new Error(result.reason);
    expect(applyEdits(css, result.proposals[0]?.edits ?? [])).toBe(
      ".buy:focus:not(:focus-visible) { outline: none; }\n",
    );
  });
  it("leaves :focus-visible rules and real rings alone", () => {
    expect(focusVisibleSelector(decl(".ring:focus-visible", "outline"), CSS)).toMatchObject({
      reason: expect.stringContaining("not a plain :focus rule"),
    });
  });
});

describe("reflowMaxWidth", () => {
  it("adds a max-width after the fixed width, allowing for padding and border", () => {
    expect(apply(reflowMaxWidth(decl(".promo-strip", "width"), CSS, 16))).toBe(
      CSS.replace("width: 600px;", "width: 600px; max-width: calc(100% - 16px);"),
    );
    expect(apply(reflowMaxWidth(decl(".promo-strip", "width"), CSS, 0))).toContain(
      "width: 600px; max-width: 100%;",
    );
  });
  it("refuses relative widths", () => {
    const css = ".x { width: 40em }";
    const found = findInRule(css, "s.css", ".x", "width");
    if (!("found" in found)) throw new Error("x");
    expect(reflowMaxWidth(found.found, css, 0)).toMatchObject({
      reason: expect.stringContaining("not a fixed px"),
    });
  });
});

describe("splitSelectors", () => {
  it("splits at top-level commas only", () => {
    expect(splitSelectors("a:focus, b:is(.c, .d):focus")).toEqual([
      "a:focus",
      "b:is(.c, .d):focus",
    ]);
  });
});

describe("focusVisibleSelector with nested CSS (review p4-s10)", () => {
  it("refuses a rule with nested blocks instead of writing inside one", () => {
    const nested = ".x:focus { outline: none; .icon { color: red } }\n";
    const found = readDeclaration(nested, "s.css", nested.indexOf("outline"), "outline", 0);
    if (!("found" in found)) throw new Error(found.reason);
    expect(focusVisibleSelector(found.found, nested)).toMatchObject({
      reason: expect.stringContaining("nested"),
    });
  });
});
