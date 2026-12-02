/**
 * A conformance report skeleton: every criterion of a standard, with what automation found, and
 * with the conclusion left to a person.
 *
 * What automation may say about a criterion, and nothing more:
 * - fails: issues in the register map to it. How far the page falls short (does not support or
 *   partially supports) is a judgement: left to a person.
 * - no failures found: rules that test it ran and found nothing. They cover only part of what the
 *   criterion asks (contrast of text on images, meaningful alt text…): manual review required.
 * - not tested: no automated rule exists for it: manual review required.
 * No criterion is ever marked as supported, passed or conformant by the tool.
 */
import type { RuleInfo } from "./coverage.ts";
import type { Level } from "./criteria.ts";
import {
  clauseFor,
  requirementsOf,
  STANDARDS,
  type Standard,
  type StandardId,
  voidClauses,
} from "./standards.ts";

export type Result = "fails" | "no-failures-found" | "not-tested";

/** One open issue from the register, as reports need it. */
export interface ReportIssue {
  fingerprint: string;
  ruleId: string;
  help: string;
  helpUrl: string;
  impact: string | null;
  status: string;
  criteria: string[];
  bestPractice: boolean;
  pages: number;
  occurrences: number;
  examplePage: string;
  exampleTarget: string;
  /** "file:line[:col]" where to fix it, when mapped. */
  source: string | null;
  firstSeen: string;
  prUrl: string | null;
}

/** What was scanned: the report's scope, stated at the top of every document. */
export interface Scope {
  site: string;
  scanId: number;
  startedAt: string;
  finishedAt: string;
  complete: boolean;
  pages: { url: string; states: string[] }[];
  tool: string;
  axe: string;
}

export interface Row {
  criterion: string;
  handle: string;
  level: Level;
  clause: string | null;
  result: Result;
  /** The sentence shown for this result. */
  finding: string;
  /** Rules that test this criterion (empty when not tested). */
  rules: string[];
  issues: ReportIssue[];
  /** Always true: the tool never concludes. */
  manualReview: true;
  /** For the person filling the report in; always null when generated. */
  conclusion: null;
}

export interface ConformanceReport {
  standard: Standard;
  scope: Scope;
  rows: Row[];
  voidClauses: string[];
  counts: Record<Result, number>;
  /** Open issues whose criteria this standard does not include (target size in a WCAG 2.1 view). */
  outside: ReportIssue[];
}

export const RESULT_LABEL: Record<Result, string> = {
  fails: "Fails (automated)",
  "no-failures-found": "No failures found by automated checks",
  "not-tested": "Not tested by automation",
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function findingFor(
  result: Result,
  issues: readonly ReportIssue[],
  rules: readonly string[],
): string {
  if (result === "fails") {
    const elements = issues.reduce((n, i) => n + i.occurrences, 0);
    return `${plural(issues.length, "issue")} (${plural(elements, "element")}) found by ${[...new Set(issues.map((i) => i.ruleId))].join(", ")}. A person decides whether this is "does not support" or "partially supports".`;
  }
  if (result === "no-failures-found") {
    return `Tested by ${rules.join(", ")}: no failures found. These rules cover only part of the criterion. Manual review required.`;
  }
  return "No automated rule tests this criterion. Manual review required.";
}

export function conformance(
  id: StandardId,
  issues: readonly ReportIssue[],
  tested: ReadonlyMap<string, readonly RuleInfo[]>,
  scope: Scope,
): ConformanceReport {
  const standard = STANDARDS[id];
  const required = requirementsOf(id);
  const inStandard = new Set(required.map((c) => c.num));
  const rows: Row[] = required.map((c) => {
    const mine = issues.filter((i) => !i.bestPractice && i.criteria.includes(c.num));
    const rules = (tested.get(c.num) ?? []).map((r) => r.id);
    const result: Result =
      mine.length > 0 ? "fails" : rules.length > 0 ? "no-failures-found" : "not-tested";
    return {
      criterion: c.num,
      handle: c.handle,
      level: c.level,
      clause: clauseFor(c.num, id),
      result,
      finding: findingFor(result, mine, rules),
      rules,
      issues: mine,
      manualReview: true,
      conclusion: null,
    };
  });
  const counts: Record<Result, number> = { fails: 0, "no-failures-found": 0, "not-tested": 0 };
  for (const row of rows) counts[row.result]++;
  const outside = issues.filter(
    (i) => i.bestPractice || !i.criteria.some((c) => inStandard.has(c)),
  );
  return { standard, scope, rows, voidClauses: voidClauses(id), counts, outside };
}

/** EN 301 549 clauses outside clause 9 that may apply to a product; never covered by a scan. */
export const OTHER_EN_CLAUSES = [
  "4 Functional performance statements",
  "5 Generic requirements",
  "6 ICT with two-way voice communication",
  "7 ICT with video capabilities",
  "10 Non-web documents",
  "11 Software (including native and web apps' own features, such as 11.7 user preferences)",
  "12 Documentation and support services",
  "13 ICT providing relay or emergency service access",
];

/** The box at the top of every document. */
export const NOT_A_CLAIM = [
  "This is a skeleton generated from automated checks, not a conformance claim.",
  "Automated rules test only part of the criteria, and only part of each criterion they test. Every criterion needs a person's review, ideally with people who use assistive technology.",
  "remedia11y never marks a criterion as supported, passed or compliant: the conclusion column is for a person to fill in.",
];
