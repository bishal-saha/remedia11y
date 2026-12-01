import { describe, expect, it } from "vitest";
import { cssRules, findInRule, readDeclaration } from "../../src/fix/css.ts";

const CSS = `/* Kestrel */
.promo { color: #aaa; font-size: 16px; }
@media (min-width: 40em) {
  .buy:focus { outline: none }
}
`;

describe("readDeclaration", () => {
  it("reads the declaration and its rule's selector, with exact offsets", () => {
    const at = CSS.indexOf("color");
    const found = readDeclaration(CSS, "style.css", at, "color", -1);
    expect(found).toMatchObject({
      found: { name: "color", value: "#aaa", selector: { text: ".promo" } },
    });
    if (!("found" in found)) throw new Error("not found");
    expect(CSS.slice(found.found.valueStart, found.found.valueEnd)).toBe("#aaa");
    expect(CSS.slice(found.found.selector.start, found.found.selector.end)).toBe(".promo");
  });

  it("finds the selector inside @media, and a last declaration without ';'", () => {
    const found = readDeclaration(CSS, "style.css", CSS.indexOf("outline"), "outline", -1);
    expect(found).toMatchObject({ found: { value: "none", selector: { text: ".buy:focus" } } });
  });

  it("refuses when the name at that place is not the expected one", () => {
    expect(readDeclaration(CSS, "style.css", CSS.indexOf("font-size"), "color", -1)).toEqual({
      reason: 'could not find "color" at the mapped place in style.css',
    });
  });
});

describe("findInRule (compiled stylesheets)", () => {
  it("lists rules inside @media and skips comments", () => {
    expect(cssRules(CSS).map((r) => r.selector)).toEqual([".promo", ".buy:focus"]);
  });

  it("finds the one rule with that selector declaring the property", () => {
    expect(findInRule(CSS, "style.css", ".buy:focus", "outline")).toMatchObject({
      found: { value: "none", selector: { text: ".buy:focus" } },
    });
  });

  it("refuses when the selector is missing or declares it twice", () => {
    expect(findInRule(CSS, "style.css", ".nope", "color")).toMatchObject({
      reason: expect.any(String),
    });
    const twice = `${CSS}.promo { color: #bbb }\n`;
    expect(findInRule(twice, "style.css", ".promo", "color")).toEqual({
      reason: '".promo" declares color in 2 places in style.css',
    });
  });
});
