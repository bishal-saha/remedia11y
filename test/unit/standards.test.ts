import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CRITERIA } from "../../src/compliance/criteria.ts";
import {
  clauseFor,
  criterion,
  isStandardId,
  requirementsOf,
  STANDARDS,
  voidClauses,
} from "../../src/compliance/standards.ts";

/** Clause numbers and "Void" flags of clause 9, taken from the two ETSI PDFs. */
const etsi = JSON.parse(readFileSync("test/fixtures/en301549-clause9.json", "utf8")) as Record<
  "V3.2.1" | "V4.1.1",
  { requirements: string[]; void: string[] }
>;

describe("WCAG criteria (generated from W3C)", () => {
  it("has all 87 WCAG 2.2 criteria plus 4.1.1, with levels", () => {
    expect(CRITERIA.filter((c) => c.versions.includes("2.2"))).toHaveLength(86);
    expect(criterion("4.1.1")).toEqual({
      num: "4.1.1",
      handle: "Parsing",
      level: "A",
      versions: ["2.0", "2.1"],
    });
    expect(criterion("2.5.8")?.level).toBe("AA");
    expect(criterion("2.4.13")?.level).toBe("AAA");
  });

  it("WCAG 2.2 AA has 55 criteria, WCAG 2.1 AA 50", () => {
    expect(requirementsOf("wcag22")).toHaveLength(55);
    expect(requirementsOf("en301549-v3")).toHaveLength(50);
    expect(requirementsOf("wcag22").some((c) => c.num === "4.1.1")).toBe(false);
  });
});

describe("EN 301 549 clause 9, checked against the ETSI documents", () => {
  for (const [id, edition] of [
    ["en301549-v3", "V3.2.1"],
    ["en301549-v4", "V4.1.1"],
  ] as const) {
    it(`${edition}: the requirements are exactly the ETSI clauses`, () => {
      expect(requirementsOf(id).map((c) => clauseFor(c.num, id))).toEqual(
        etsi[edition].requirements,
      );
    });
    it(`${edition}: the void placeholders are exactly ETSI's`, () => {
      expect(voidClauses(id)).toEqual(etsi[edition].void);
    });
  }

  it("V4.1.1 voids Parsing and adds the six WCAG 2.2 criteria", () => {
    expect(clauseFor("4.1.1", "en301549-v3")).toBe("9.4.1.1");
    expect(clauseFor("4.1.1", "en301549-v4")).toBeNull();
    expect(voidClauses("en301549-v4")).toContain("9.4.1.1");
    for (const num of ["2.4.11", "2.5.7", "2.5.8", "3.2.6", "3.3.7", "3.3.8"]) {
      expect(clauseFor(num, "en301549-v4")).toBe(`9.${num}`);
      expect(clauseFor(num, "en301549-v3")).toBeNull();
    }
  });

  it("WCAG has no clauses, AAA criteria have none, ids are checked", () => {
    expect(clauseFor("1.1.1", "wcag22")).toBeNull();
    expect(clauseFor("2.4.13", "en301549-v4")).toBeNull();
    expect(isStandardId("en301549-v4")).toBe(true);
    expect(isStandardId("toString")).toBe(false);
    expect(STANDARDS["en301549-v4"].about).not.toMatch(/harmonised|presumption/i);
  });
});
