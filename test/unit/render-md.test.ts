import { describe, expect, it } from "vitest";
import { conformance, type ReportIssue, type Scope } from "../../src/compliance/conformance.ts";
import { axeRules, customRules } from "../../src/compliance/coverage.ts";
import {
  conformanceJson,
  registerJson,
  renderConformanceMd,
  renderRegisterMd,
} from "../../src/compliance/render-md.ts";

const scope: Scope = {
  site: "http://shop.test",
  scanId: 2,
  startedAt: "2026-12-02T10:00:00Z",
  finishedAt: "2026-12-02T10:01:00Z",
  complete: true,
  pages: [{ url: "http://shop.test/", states: ["default", "toggle: Menu"] }],
  tool: "remedia11y 0.1.0",
  coverage: {
    axe: "4.14.1",
    ran: [...axeRules(), ...customRules()].map((r) => r.id),
    applicable: [...axeRules(), ...customRules()].map((r) => r.id),
    needsReview: {},
  },
  notRechecked: 0,
};

const issue = (
  ruleId: string,
  criteria: string[],
  extra: Partial<ReportIssue> = {},
): ReportIssue => ({
  fingerprint: `fp-${ruleId}`,
  ruleId,
  help: "Help text",
  helpUrl: `https://dequeuniversity.com/rules/axe/4.14/${ruleId}`,
  impact: "serious",
  status: "open",
  criteria,
  bestPractice: false,
  pages: 2,
  occurrences: 3,
  examplePage: "http://shop.test/cart.html",
  exampleTarget: ".x",
  source: "style.css:4",
  firstSeen: "2026-12-01T09:00:00Z",
  prUrl: null,
  ...extra,
});

const issues = [
  issue("color-contrast", ["1.4.3"]),
  issue("target-size", ["2.5.8"], { impact: "minor" }),
];

describe("register report (Markdown + JSON)", () => {
  const data = { scope, issues, notRechecked: 0 };

  it("lists open issues with WCAG and both EN clause numbers", () => {
    const md = renderRegisterMd(data);
    expect(md).toContain("# Accessibility issue register: `http://shop.test`");
    expect(md).toContain("It is not a conformance claim");
    expect(md).toMatch(
      /\| serious \| \[color-contrast\]\([^)]+\): Help text \| 1\\?\.4\\?\.3 \| 9\.1\.4\.3 \| 9\.1\.4\.3 \| `style.css:4` \|/,
    );
    // Target size exists only in V4.1.1.
    expect(md).toMatch(/target-size.*\| 9\.2\.5\.8 \| - \|/);
    expect(md).toContain("2 open issues: 0 critical, 1 serious, 0 moderate, 1 minor.");
    const json = JSON.parse(registerJson(data));
    expect(json.issues[1].en301549).toEqual({ "V4.1.1": "9.2.5.8", "V3.2.1": "" });
  });

  it("warns about an incomplete scan and issues not re-checked", () => {
    const md = renderRegisterMd({ scope: { ...scope, complete: false }, issues, notRechecked: 1 });
    expect(md).toContain("**The scan was incomplete**");
    expect(md).toContain("1 issue were not seen in the latest scan");
  });

  it("keeps page text inert", () => {
    const md = renderRegisterMd({
      scope,
      issues: [
        issue("image-alt", ["1.1.1"], {
          exampleTarget: "img|@everyone",
          examplePage: "http://shop.test/a|@team",
        }),
      ],
      notRechecked: 0,
    });
    const row = md.split("\n").find((l) => l.includes("everyone")) as string;
    for (const part of row.split(/(?<!\\)\|/)) {
      const at = part.indexOf("@");
      if (at >= 0) expect((part.slice(0, at).match(/`/g) ?? []).length % 2).toBe(1);
    }
  });
});

describe("conformance skeleton (Markdown + JSON)", () => {
  it("EN 301 549 V4.1.1: clauses, results, an empty conclusion column, void and other clauses", () => {
    const md = renderConformanceMd(conformance("en301549-v4", issues, scope));
    expect(md).toContain("# Conformance report skeleton: EN 301 549 V4.1.1, clause 9 (web)");
    expect(md).toContain("not a conformance claim");
    expect(md).toContain(
      "| Clause | Criterion | Level | Automated result | What automation found | Conclusion (by a person) |",
    );
    expect(md).toMatch(
      /\| 9\.1\.4\.3 \| 1\.4\.3 Contrast \\\(Minimum\\\) \| AA \| Fails \(automated\) \|/,
    );
    expect(md).toMatch(
      /\| 9\.2\.4\.6 \| 2\.4\.6 Headings and Labels \| AA \| Not tested by automation \|/,
    );
    expect(md).toContain("9.4.1.1");
    expect(md).toContain("12 Documentation and support services");
    expect(md).not.toMatch(/harmoni[sz]ed|presumption of conformity/i);
  });

  it("WCAG 2.2: no clause column; V3.2.1 lists target size as outside the standard", () => {
    const wcag = renderConformanceMd(conformance("wcag22", issues, scope));
    expect(wcag).toContain("| Criterion | Level | Automated result |");
    expect(wcag).not.toContain("Void clauses");
    const v3 = renderConformanceMd(conformance("en301549-v3", issues, scope));
    expect(v3).toContain("## Issues outside this standard");
    expect(v3).toMatch(/\[target-size\]/);
  });

  it("JSON carries every row with a null conclusion", () => {
    const json = JSON.parse(conformanceJson(conformance("wcag22", issues, scope)));
    expect(json.kind).toBe("remedia11y-conformance-skeleton");
    expect(json.rows).toHaveLength(55);
    expect(
      json.rows.every(
        (r: { conclusion: null; manualReview: boolean }) => r.conclusion === null && r.manualReview,
      ),
    ).toBe(true);
    expect(json.notCovered).toEqual([]);
  });
});
