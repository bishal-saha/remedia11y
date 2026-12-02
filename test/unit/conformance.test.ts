import { describe, expect, it } from "vitest";
import {
  conformance,
  coveredWording,
  NOT_A_CLAIM,
  type ReportIssue,
  type Scope,
} from "../../src/compliance/conformance.ts";
import { axeRules, customRules } from "../../src/compliance/coverage.ts";

const scope: Scope = {
  site: "http://shop.test",
  scanId: 3,
  startedAt: "2026-12-02T10:00:00Z",
  finishedAt: "2026-12-02T10:01:00Z",
  complete: true,
  pages: [{ url: "http://shop.test/", states: ["default"] }],
  tool: "remedia11y 0.1.0",
  coverage: {
    axe: "4.14.1",
    ran: [...axeRules(), ...customRules()].map((r) => r.id),
    applicable: [...axeRules(), ...customRules()].map((r) => r.id),
    needsReview: {},
  },
  notRechecked: 0,
};

function issue(ruleId: string, criteria: string[], extra: Partial<ReportIssue> = {}): ReportIssue {
  return {
    fingerprint: `fp-${ruleId}`,
    ruleId,
    help: "h",
    helpUrl: "https://dequeuniversity.com/x",
    impact: "serious",
    status: "open",
    criteria,
    bestPractice: false,
    pages: 1,
    occurrences: 2,
    examplePage: "http://shop.test/",
    exampleTarget: ".x",
    source: null,
    firstSeen: "2026-12-01T00:00:00Z",
    prUrl: null,
    ...extra,
  };
}

describe("conformance", () => {
  const issues = [
    issue("image-alt", ["1.1.1"]),
    issue("target-size", ["2.5.8"]),
    issue("color-contrast", ["1.4.3"], { occurrences: 5 }),
  ];

  it("lists every criterion with fails / no failures found / not tested, never a pass", () => {
    const report = conformance("wcag22", issues, scope);
    expect(report.rows).toHaveLength(55);
    const row = (n: string) => report.rows.find((r) => r.criterion === n);
    expect(row("1.1.1")?.result).toBe("fails");
    expect(row("1.1.1")?.finding).toMatch(/1 issue \(2 elements\) found by image-alt/);
    expect(row("2.4.2")?.result).toBe("no-failures-found");
    expect(row("2.4.2")?.finding).toMatch(/Manual review required/);
    expect(row("2.4.6")?.result).toBe("not-tested");
    expect(report.counts).toEqual({
      fails: 3,
      "needs-review": 0,
      "no-failures-found": 22,
      "not-tested": 30,
    });
    for (const r of report.rows) {
      expect(r.manualReview).toBe(true);
      expect(r.conclusion).toBeNull();
      // Quoted phrases name the choices a person makes; outside quotes the tool never concludes.
      const own = r.finding.replace(/"[^"]*"/g, "");
      expect(own).not.toMatch(/\b(supports?|passe[sd]|conform\w*|compliant)\b/i);
    }
  });

  it("EN 301 549 V3.2.1 numbers clauses and puts WCAG 2.2-only issues outside", () => {
    const report = conformance("en301549-v3", issues, scope);
    expect(report.rows).toHaveLength(50);
    expect(report.rows[0]?.clause).toBe("9.1.1.1");
    expect(report.outside.map((i) => i.ruleId)).toEqual(["target-size"]);
    expect(report.voidClauses).toContain("9.1.4.6");
    const v4 = conformance("en301549-v4", issues, scope);
    expect(v4.rows.find((r) => r.criterion === "2.5.8")?.clause).toBe("9.2.5.8");
    expect(v4.outside).toEqual([]);
  });

  it("best-practice issues never count as a WCAG failure", () => {
    const report = conformance(
      "wcag22",
      [issue("region", ["1.3.1"], { bestPractice: true })],
      scope,
    );
    expect(report.rows.find((r) => r.criterion === "1.3.1")?.result).toBe("no-failures-found");
    expect(report.outside).toHaveLength(1);
  });

  it("a scan that examined nothing tests nothing (review #1)", () => {
    const empty = {
      ...scope,
      pages: [],
      coverage: { axe: "4.14.1", ran: [], applicable: [], needsReview: {} },
    };
    const report = conformance("wcag22", [], empty);
    expect(report.counts["no-failures-found"]).toBe(0);
    expect(report.counts["not-tested"]).toBe(55);
  });

  it("rules that found nothing to examine do not count as tested (review #1)", () => {
    const noVideo = {
      ...scope,
      coverage: {
        axe: "4.14.1",
        ran: ["video-caption", "document-title"],
        applicable: ["document-title"],
        needsReview: {},
      },
    };
    const report = conformance("wcag22", [], noVideo);
    const captions = report.rows.find((r) => r.criterion === "1.2.2");
    expect(captions?.result).toBe("not-tested");
    expect(captions?.finding).toContain("(video-caption) found nothing to examine");
    expect(report.rows.find((r) => r.criterion === "2.4.2")?.result).toBe("no-failures-found");
  });

  it("axe's needs-review results are shown, not hidden as nothing flagged (review #1)", () => {
    const undecided = {
      ...scope,
      coverage: {
        axe: "4.14.1",
        ran: ["color-contrast"],
        applicable: ["color-contrast"],
        needsReview: { "color-contrast": 4 },
      },
    };
    const row = conformance("wcag22", [], undecided).rows.find((r) => r.criterion === "1.4.3");
    expect(row?.result).toBe("needs-review");
    expect(row?.finding).toContain("could not decide for 4 elements");
  });

  it("a scan without a coverage record shows only failures (review #3)", () => {
    const old = { ...scope, coverage: null };
    const report = conformance("wcag22", issues, old);
    expect(report.counts["no-failures-found"]).toBe(0);
    expect(report.counts.fails).toBe(3);
    expect(report.rows.find((r) => r.criterion === "2.4.2")?.finding).toMatch(
      /did not record which checks ran/,
    );
  });

  it("the covered wording lists only the kinds of state that were scanned (review #6)", () => {
    expect(
      coveredWording({
        ...scope,
        pages: [{ url: "http://shop.test/", states: ["default", "toggle: Menu"] }],
      }),
    ).toBe("1 page in 2 states: the default view (1), opened menus and dialogs (1)");
  });

  it("states what the document is not", () => {
    expect(NOT_A_CLAIM.join(" ")).toMatch(/not a conformance claim/);
  });
});
