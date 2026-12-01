import { readFileSync } from "node:fs";
import type { AxeResults } from "axe-core";
import { describe, expect, it } from "vitest";
import { AXE_TAGS, flattenSelector, normaliseAxe } from "../../src/engine/axe.ts";

// Real axe-core 4.14.1 output for demo/kestrel-shop/category.html (recorded in step 5).
const recorded = JSON.parse(
  readFileSync(new URL("../fixtures/axe-category.json", import.meta.url), "utf8"),
) as AxeResults;
const ctx = { pageUrl: "http://127.0.0.1:4173/category.html", state: "default" };

describe("normaliseAxe", () => {
  const findings = normaliseAxe(recorded, ctx);

  it("makes one finding per failing element", () => {
    expect(findings.map((f) => f.ruleId)).toEqual([
      "button-name",
      "button-name",
      "link-name",
      "target-size",
      "target-size",
      "target-size",
      "target-size",
    ]);
  });

  it("copies the element details and the page context", () => {
    const tiny = findings.find(
      (f) => f.ruleId === "target-size" && f.html.includes("Compare Ridge"),
    );
    expect(tiny).toMatchObject({
      impact: "serious",
      pageUrl: ctx.pageUrl,
      state: "default",
      target: ['button[aria-label="Compare Ridge Trail Boot"]'],
      ancestry: [
        "html > body > main:nth-child(2) > ul:nth-child(2) > li:nth-child(1) > span:nth-child(4) > button:nth-child(2)",
      ],
      html: '<button type="button" class="tiny" aria-label="Compare Ridge Trail Boot">=</button>',
    });
    expect(tiny?.summary).toContain("insufficient size (16px by 16px");
    expect(tiny?.helpUrl).toMatch(
      /^https:\/\/dequeuniversity\.com\/rules\/axe\/4\.14\/target-size/,
    );
  });

  it("parses the WCAG and EN 301 549 tags", () => {
    expect(findings.find((f) => f.ruleId === "target-size")?.wcag).toEqual({
      criteria: ["2.5.8"],
      level: "AA",
      version: "2.2",
      en301549: ["9.2.5.8"],
      bestPractice: false,
    });
  });

  it("returns nothing for a clean page", () => {
    expect(normaliseAxe({ ...recorded, violations: [] }, ctx)).toEqual([]);
  });
});

describe("flattenSelector", () => {
  it("keeps plain selectors, one entry per frame", () => {
    expect(flattenSelector(["iframe#shop", "button.buy"])).toEqual(["iframe#shop", "button.buy"]);
  });

  it("joins shadow-DOM hops inside one frame with >>>", () => {
    expect(flattenSelector([["kestrel-cart", "button"]])).toEqual(["kestrel-cart >>> button"]);
  });
});

describe("AXE_TAGS", () => {
  it("covers WCAG 2.0, 2.1 and 2.2 at levels A and AA, and nothing else", () => {
    expect(AXE_TAGS).toEqual(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]);
  });
});
