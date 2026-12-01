import { describe, expect, it } from "vitest";
import type { ScanResult } from "../../src/crawl/crawler.ts";
import { groupFindings } from "../../src/group.ts";
import type { Finding } from "../../src/model.ts";
import { describeSource, printable, renderSummary, toJson } from "../../src/report.ts";

const base: Finding = {
  ruleId: "image-alt",
  impact: "critical",
  wcag: { criteria: ["1.1.1"], level: "A", version: "2.0", en301549: [], bestPractice: false },
  help: "Images must have alternative text",
  helpUrl: "https://dequeuniversity.com/rules/axe/4.14/image-alt",
  pageUrl: "http://shop.test/",
  state: "default",
  target: [".hero"],
  ancestry: ["html > body > main > img"],
  html: '<img src="hero.svg" class="hero">',
  summary: "Element does not have an alt attribute",
};

const result: ScanResult = {
  startUrl: "http://shop.test/",
  startedAt: "2026-12-01T10:00:00.000Z",
  finishedAt: "2026-12-01T10:00:12.500Z",
  pages: [
    {
      url: "http://shop.test/",
      depth: 0,
      status: "scanned",
      states: ["default", "toggle: Menu"],
      stateErrors: [],
    },
    {
      url: "http://shop.test/x",
      depth: 1,
      status: "error",
      error: "HTTP 500",
      states: [],
      stateErrors: [],
    },
  ],
  findings: [
    base,
    {
      ...base,
      ruleId: "link-name",
      impact: "serious",
      state: "toggle: Menu",
      html: '<a class="sale">',
      target: [".sale"],
    },
  ],
  limitHit: false,
  complete: false,
};
const issues = groupFindings(result.findings);

describe("renderSummary", () => {
  const text = renderSummary({
    version: "0.1.0",
    result,
    issues,
    summary: { scanId: 3, newIssues: 1, reopened: 0, stillOpen: 1, gone: 2 },
  });

  it("starts with the scan totals and register changes", () => {
    expect(text.split("\n").slice(0, 3)).toEqual([
      "remedia11y 0.1.0 · http://shop.test/",
      "Scanned 2 pages in 2 states in 12.5 s · INCOMPLETE",
      "Issues: 2 (critical 1, serious 1) · new 1 · reopened 0 · gone 2",
    ]);
  });

  it("lists issues with WCAG criterion, first location and state", () => {
    expect(text).toContain(
      "critical  image-alt          1.1.1 A        1 page     1×  Images must have alternative text",
    );
    expect(text).toContain("http://shop.test/  .sale  [toggle: Menu]");
  });

  it("explains why the scan is incomplete and what automation cannot check", () => {
    expect(text).toContain("Page error: http://shop.test/x: HTTP 500");
    expect(text).toContain("Automated checks find only part of WCAG 2.2");
  });

  it("caps the list", () => {
    const short = renderSummary({ version: "0.1.0", result, issues, top: 1 });
    expect(short).toContain("… and 1 more (remedia11y issues)");
  });
});

describe("printable", () => {
  it("replaces control characters from the site but keeps newlines", () => {
    expect(printable("Menu\u001b[31m red\nnext")).toBe("Menu\u2400[31m red\nnext");
  });
});

describe("toJson", () => {
  it("has the documented top-level shape", () => {
    const json = toJson({ version: "0.1.0", result, issues });
    expect(Object.keys(json)).toEqual([
      "tool",
      "version",
      "startUrl",
      "startedAt",
      "finishedAt",
      "complete",
      "limitHit",
      "pages",
      "register",
      "issues",
    ]);
    expect(json.register).toBeNull();
    expect((json.issues as { occurrences: unknown[] }[])[0]?.occurrences).toHaveLength(1);
  });
});

describe("describeSource", () => {
  const at = (file: string, line: number, column = 7) => ({ file, line, column });
  it("says where to fix, how sure it is, and where the component is used", () => {
    expect(
      describeSource({
        confidence: "exact",
        method: "attribute",
        host: at("components/Card.tsx", 9),
        owners: [{ component: "ProductCard", at: at("app/page.tsx", 9) }],
      }),
    ).toBe("source components/Card.tsx:9:7 (exact) · used at app/page.tsx:9:7 (ProductCard)");
    expect(
      describeSource({
        confidence: "call-site",
        method: "stack",
        host: null,
        owners: [{ component: "LinkComponent", at: at("app/layout.tsx", 17, 13) }],
      }),
    ).toBe("source in a library · used at app/layout.tsx:17:13 (LinkComponent)");
    expect(
      describeSource({
        confidence: "heuristic",
        method: "search",
        host: at("a.tsx", 3, 0),
        owners: [],
      }),
    ).toBe("source a.tsx:3 (guess, not fixed automatically)");
  });
});
