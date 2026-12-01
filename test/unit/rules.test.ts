import { describe, expect, it } from "vitest";
import { CUSTOM_RULES, customFinding } from "../../src/checks/rules.ts";
import { parseWcagTags } from "../../src/model.ts";

describe("custom rule catalogue", () => {
  it("keys every rule by its own id, all prefixed r11y-", () => {
    for (const [id, rule] of Object.entries(CUSTOM_RULES)) {
      expect(rule.id).toBe(id);
      expect(id).toMatch(/^r11y-/);
      expect(rule.helpUrl).toMatch(
        /^https:\/\/www\.w3\.org\/WAI\/WCAG22\/Understanding\/.+\.html$/,
      );
    }
  });

  it("describes WCAG the same way parsed axe tags do", () => {
    // 2.4.11 is a WCAG 2.2 AA criterion; axe would tag it wcag22aa + wcag2411 + EN-9.2.4.11.
    expect(CUSTOM_RULES["r11y-focus-not-obscured"].wcag).toEqual(
      parseWcagTags(["wcag22aa", "wcag2411", "EN-9.2.4.11"]),
    );
    expect(CUSTOM_RULES["r11y-reflow"].wcag).toEqual(
      parseWcagTags(["wcag21aa", "wcag1410", "EN-9.1.4.10"]),
    );
    expect(CUSTOM_RULES["r11y-no-keyboard-trap"].wcag).toEqual(
      parseWcagTags(["wcag2a", "wcag212", "EN-9.2.1.2"]),
    );
  });
});

describe("customFinding", () => {
  it("builds a Finding from a rule, an element and the page context", () => {
    const element = {
      target: ["#buy"],
      ancestry: ["html > body > main > button:nth-child(3)"],
      html: '<button id="buy" class="btn">',
    };
    const finding = customFinding(
      "r11y-focus-visible",
      element,
      { pageUrl: "http://shop.test/product", state: "default" },
      "No visible change when the element receives keyboard focus.",
    );
    expect(finding).toEqual({
      ruleId: "r11y-focus-visible",
      impact: "serious",
      wcag: CUSTOM_RULES["r11y-focus-visible"].wcag,
      help: CUSTOM_RULES["r11y-focus-visible"].help,
      helpUrl: "https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html",
      pageUrl: "http://shop.test/product",
      state: "default",
      target: ["#buy"],
      ancestry: ["html > body > main > button:nth-child(3)"],
      html: '<button id="buy" class="btn">',
      summary: "No visible change when the element receives keyboard focus.",
    });
  });
});
