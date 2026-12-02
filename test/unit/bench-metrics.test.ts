import { describe, expect, it } from "vitest";
import type { FixOutcome, FixProposal } from "../../src/fix/model.ts";
import type { Issue } from "../../src/group.ts";
import type { Finding } from "../../src/model.ts";
import {
  type AppResult,
  fixCounts,
  mappingCounts,
  rate,
  renderResults,
  totals,
  verifiedFixRates,
} from "../../tools/bench/metrics.ts";

const issue = {} as Issue;
const proposal: FixProposal = {
  codemod: "x",
  description: "",
  edits: [],
  allow: { pixels: "none", tree: "none" },
};
const outcomes: FixOutcome[] = [
  { kind: "verified", issue, proposal, patch: "", notes: [], checked: 3 },
  {
    kind: "verified",
    issue,
    proposal,
    patch: "",
    notes: [],
    checked: 3,
    draft: { text: "t", reason: "r", model: "m" },
  },
  { kind: "rejected", issue, proposal, reasons: [] },
  { kind: "needs-text", issue, reason: "" },
  { kind: "needs-person", issue, reason: "" },
  { kind: "needs-person", issue, reason: "" },
];

describe("benchmark metrics", () => {
  it("counts fix outcomes and drafts", () => {
    expect(fixCounts(outcomes, { calls: 2, costUsd: 0.01 })).toEqual({
      verified: 2,
      rejected: 1,
      needsText: 1,
      needsPerson: 2,
      notMapped: 0,
      drafted: 1,
      llmCalls: 2,
      llmCostUsd: 0.01,
    });
  });

  it("verified of proposed counts only tried fixes; verified of all counts every issue", () => {
    const rates = verifiedFixRates(fixCounts(outcomes));
    expect(rates.ofProposed).toEqual({ part: 2, whole: 3 });
    expect(rates.ofAll).toEqual({ part: 2, whole: 6 });
    expect(rate(rates.ofProposed)).toBe("2/3 (67 %)");
    expect(rate({ part: 0, whole: 0 })).toBe("–");
  });

  it("counts mapped findings by confidence", () => {
    const f = (confidence?: "exact" | "heuristic") =>
      ({ source: confidence === undefined ? undefined : { confidence } }) as unknown as Finding;
    expect(mappingCounts([f("exact"), f("exact"), f("heuristic"), f()])).toEqual({
      mapped: 2, // heuristic guesses are never edited, so not "mapped"
      byConfidence: { exact: 2, heuristic: 1, none: 1 },
    });
  });

  it("renders per app and a total, with denominators stated", () => {
    const app = (name: string, fix: boolean): AppResult => ({
      app: name,
      pages: 2,
      states: 5,
      complete: true,
      seconds: 10,
      findings: 10,
      issues: 6,
      mapped: 8,
      byConfidence: { exact: 8, none: 2 },
      labels: {
        findings: 10,
        byMethod: {},
        byConfidence: {},
        hostChecked: 8,
        hostCorrect: 8,
        wrongExact: 0,
        editFound: 9,
        unexpected: [],
        missing: [],
      },
      fix: fix ? fixCounts(outcomes) : null,
    });
    const md = renderResults([app("a", true), app("b", false)], {
      version: "0.1.0",
      date: "2026-12-02",
      llm: false,
    });
    expect(md).toContain(
      "| **all** | 4 / 10 | 20 | 12 | 16/20 (80 %) (16 / 0 / 0 / 4) | 0 | 0 | 16/16 (100 %) | 0 | 18/20 (90 %) |",
    );
    expect(md).toContain("| a | 2 | 1 | 1 | 2 | 0 | 2/3 (67 %) | 2/6 (33 %) |");
    expect(md).not.toMatch(/\| b \| 2 \| 1 \|/);
    expect(md).toContain("no API key was used");
    expect(totals([app("a", true)]).fix?.verified).toBe(2);
  });
});
