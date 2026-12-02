import { describe, expect, it } from "vitest";
import { axeRules, coverage, customRules } from "../../src/compliance/coverage.ts";
import { requirementsOf } from "../../src/compliance/standards.ts";

describe("coverage", () => {
  const rules = [...axeRules(), ...customRules()];
  const tested = coverage(rules);

  it("takes axe's rules from axe, without disabled ones but with target-size", () => {
    const ids = axeRules().map((r) => r.id);
    expect(ids).toContain("color-contrast");
    expect(ids).toContain("target-size");
    expect(ids).not.toContain("audio-caption"); // deprecated, disabled in axe
    expect(ids).not.toContain("css-orientation-lock"); // experimental
    expect(tested.get("2.5.8")?.map((r) => r.id)).toEqual(["target-size"]);
  });

  it("adds remedia11y's checks, and drops the ones switched off", () => {
    expect(tested.get("2.4.11")?.map((r) => r.id)).toEqual(["r11y-focus-not-obscured"]);
    expect(tested.get("2.1.2")?.map((r) => r.engine)).toEqual(["remedia11y"]);
    const off = coverage([...axeRules(), ...customRules({ reflow: false, keyboard: false })]);
    expect(off.has("1.4.10")).toBe(false);
    expect(off.has("2.1.2")).toBe(false);
    expect(off.get("2.1.1")?.some((r) => r.engine === "remedia11y")).toBe(false);
  });

  it("leaves most WCAG 2.2 AA criteria without any automated rule", () => {
    const required = requirementsOf("wcag22");
    const withRule = required.filter((c) => tested.has(c.num));
    // A real number, printed in the reports: automation reaches well under half the criteria.
    expect(withRule.length).toBeGreaterThan(20);
    expect(withRule.length).toBeLessThan(required.length / 2 + 5);
    for (const num of ["1.2.5", "2.4.6", "3.3.8", "1.4.11"]) expect(tested.has(num)).toBe(false);
  });
});
