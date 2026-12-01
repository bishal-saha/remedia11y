/**
 * The checks remedia11y runs itself, because axe-core cannot: they need a keyboard, a screenshot or
 * a different viewport, not just the DOM. Each produces ordinary Findings, so grouping, the
 * register and the report treat them exactly like axe rules. Rule ids start with "r11y-".
 */
import type { Finding, Impact, WcagInfo } from "../model.ts";

export type CustomRuleId =
  | "r11y-keyboard"
  | "r11y-no-keyboard-trap"
  | "r11y-focus-visible"
  | "r11y-focus-not-obscured"
  | "r11y-reflow";

export interface CustomRule {
  id: CustomRuleId;
  impact: Impact;
  wcag: WcagInfo;
  help: string;
  helpUrl: string;
}

const UNDERSTANDING = "https://www.w3.org/WAI/WCAG22/Understanding/";

/** EN 301 549 numbers web criteria 9.<WCAG number>; 9.2.4.11 exists only from V4.1.1 (WCAG 2.2). */
function wcag(criterion: string, level: "A" | "AA", version: "2.0" | "2.1" | "2.2"): WcagInfo {
  return {
    criteria: [criterion],
    level,
    version,
    en301549: [`9.${criterion}`],
    bestPractice: false,
  };
}

export const CUSTOM_RULES: Record<CustomRuleId, CustomRule> = {
  "r11y-keyboard": {
    id: "r11y-keyboard",
    impact: "serious",
    wcag: wcag("2.1.1", "A", "2.0"),
    help: "Everything you can click must be reachable with the Tab key",
    helpUrl: `${UNDERSTANDING}keyboard.html`,
  },
  "r11y-no-keyboard-trap": {
    id: "r11y-no-keyboard-trap",
    impact: "critical",
    wcag: wcag("2.1.2", "A", "2.0"),
    help: "Keyboard focus must be able to leave every part of the page",
    helpUrl: `${UNDERSTANDING}no-keyboard-trap.html`,
  },
  "r11y-focus-visible": {
    id: "r11y-focus-visible",
    impact: "serious",
    wcag: wcag("2.4.7", "AA", "2.0"),
    help: "The element with keyboard focus must look different from when it has none",
    helpUrl: `${UNDERSTANDING}focus-visible.html`,
  },
  "r11y-focus-not-obscured": {
    id: "r11y-focus-not-obscured",
    impact: "serious",
    wcag: wcag("2.4.11", "AA", "2.2"),
    help: "The element with keyboard focus must not be completely hidden by other content",
    helpUrl: `${UNDERSTANDING}focus-not-obscured-minimum.html`,
  },
  "r11y-reflow": {
    id: "r11y-reflow",
    impact: "serious",
    wcag: wcag("1.4.10", "AA", "2.1"),
    help: "Content must fit a 320 CSS px wide window without scrolling sideways",
    helpUrl: `${UNDERSTANDING}reflow.html`,
  },
};

/** What a check knows about the element it reports (describe.ts computes it in the page). */
export interface ElementInfo {
  /** Short selector, axe style: one entry per iframe hop. */
  target: string[];
  /** Full structural path ("html > body > main:nth-child(2) > a"), used for grouping. */
  ancestry: string[];
  /** Opening tag plus a little content, like axe's html snippet. */
  html: string;
}

export interface CheckContext {
  pageUrl: string;
  state: string;
}

export function customFinding(
  ruleId: CustomRuleId,
  element: ElementInfo,
  ctx: CheckContext,
  summary: string,
): Finding {
  const rule = CUSTOM_RULES[ruleId];
  return {
    ruleId,
    impact: rule.impact,
    wcag: rule.wcag,
    help: rule.help,
    helpUrl: rule.helpUrl,
    pageUrl: ctx.pageUrl,
    state: ctx.state,
    target: element.target,
    ancestry: element.ancestry,
    html: element.html,
    summary,
  };
}
