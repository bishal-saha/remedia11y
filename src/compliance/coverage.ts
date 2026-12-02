/**
 * Which WCAG criteria the scan can say anything about: the criteria tagged on the rules that
 * actually run, axe's (asked from axe itself, not a hand-kept list) plus remedia11y's own checks
 * that are switched on.
 *
 * A criterion with a rule is "tested by automation", which is NOT "verified": axe's
 * color-contrast covers 1.4.3 for text it can measure, not text on images. That is why even a
 * tested criterion with no failures stays "manual review required" in every report.
 */
import axe from "axe-core";
import { CUSTOM_RULES, type CustomRuleId } from "../checks/rules.ts";
import type { ChecksConfig } from "../config.ts";
import { AXE_TAGS, ENABLED_RULES } from "../engine/axe.ts";
import { parseWcagTags } from "../model.ts";

export interface RuleInfo {
  id: string;
  /** axe-core or remedia11y. */
  engine: "axe" | "remedia11y";
  criteria: string[];
}

/** axe rules that run with remedia11y's settings: WCAG A/AA tags, minus disabled ones, plus target-size. */
export function axeRules(): RuleInfo[] {
  return axe
    .getRules(AXE_TAGS)
    .filter(
      (rule) =>
        ENABLED_RULES.includes(rule.ruleId) ||
        !(rule.tags.includes("deprecated") || rule.tags.includes("experimental")),
    )
    .map((rule) => ({
      id: rule.ruleId,
      engine: "axe" as const,
      criteria: parseWcagTags(rule.tags).criteria,
    }))
    .filter((rule) => rule.criteria.length > 0);
}

/** Config switch names of the custom checks (src/config.ts "checks"). */
const SWITCH: Record<CustomRuleId, keyof ChecksConfig> = {
  "r11y-keyboard": "keyboard",
  "r11y-no-keyboard-trap": "keyboard",
  "r11y-focus-visible": "focusVisible",
  "r11y-focus-not-obscured": "focusNotObscured",
  "r11y-reflow": "reflow",
};

export function customRules(checks?: Partial<ChecksConfig>): RuleInfo[] {
  return Object.values(CUSTOM_RULES)
    .filter((rule) => checks?.[SWITCH[rule.id]] !== false)
    .map((rule) => ({ id: rule.id, engine: "remedia11y" as const, criteria: rule.wcag.criteria }));
}

/** criterion → the rules that test it. */
export function coverage(rules: readonly RuleInfo[]): Map<string, RuleInfo[]> {
  const out = new Map<string, RuleInfo[]>();
  for (const rule of rules) {
    for (const c of rule.criteria) out.set(c, [...(out.get(c) ?? []), rule]);
  }
  return out;
}

export const AXE_VERSION: string = axe.version;
