import { describe, expect, it } from "vitest";
import { impactRank, maxImpact, parseWcagTags } from "../../src/model.ts";

describe("parseWcagTags", () => {
  it("reads criteria, level, version and EN clauses from axe tags", () => {
    const tags = [
      "cat.sensory-and-visual-cues",
      "wcag22aa",
      "wcag258",
      "EN-301-549v4",
      "EN-9.2.5.8",
    ];
    expect(parseWcagTags(tags)).toEqual({
      criteria: ["2.5.8"],
      level: "AA",
      version: "2.2",
      en301549: ["9.2.5.8"],
      bestPractice: false,
    });
  });

  it("splits two-digit success criterion numbers", () => {
    expect(parseWcagTags(["wcag2aa", "wcag1410"]).criteria).toEqual(["1.4.10"]);
    expect(parseWcagTags(["wcag22aa", "wcag2411"]).criteria).toEqual(["2.4.11"]);
    expect(parseWcagTags(["wcag2a", "wcag111", "wcag412"]).criteria).toEqual(["1.1.1", "4.1.2"]);
  });

  it("treats WCAG 2.0 level tags as version 2.0", () => {
    expect(parseWcagTags(["wcag2a", "wcag111"])).toMatchObject({ level: "A", version: "2.0" });
  });

  it("keeps the strictest level and the newest version when several are present", () => {
    expect(parseWcagTags(["wcag2a", "wcag21aa", "wcag143"])).toMatchObject({
      level: "AA",
      version: "2.1",
    });
  });

  it("flags best-practice rules, which have no WCAG criterion", () => {
    expect(parseWcagTags(["cat.semantics", "best-practice"])).toEqual({
      criteria: [],
      level: null,
      version: null,
      en301549: [],
      bestPractice: true,
    });
  });

  it("ignores tags it does not know, such as ACT or TT ids", () => {
    expect(parseWcagTags(["ACT", "TTv5", "TT4.a", "section508", "wcag111"]).criteria).toEqual([
      "1.1.1",
    ]);
  });
});

describe("impact ordering", () => {
  it("ranks critical highest and unknown lowest", () => {
    expect(impactRank("critical")).toBeGreaterThan(impactRank("serious"));
    expect(impactRank("serious")).toBeGreaterThan(impactRank("moderate"));
    expect(impactRank("moderate")).toBeGreaterThan(impactRank("minor"));
    expect(impactRank(null)).toBe(0);
  });

  it("picks the highest impact of a list", () => {
    expect(maxImpact(["minor", null, "serious", "moderate"])).toBe("serious");
    expect(maxImpact([])).toBeNull();
  });
});
