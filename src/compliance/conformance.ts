/**
 * A conformance report skeleton: every criterion of a standard, with what automation found, and
 * with the conclusion left to a person.
 *
 * What automation may say about a criterion, and nothing more:
 * - fails: issues in the register map to it. How far the page falls short (does not support or
 *   partially supports) is a judgement: left to a person.
 * - needs review: axe examined elements for it but could not decide (text over a background
 *   image…): a person must look at those.
 * - nothing flagged: rules for it ran in this scan AND examined at least one element, and flagged
 *   nothing. They cover only part of what the criterion asks: manual review required.
 * - not tested: no rule exists, or none ran, or the ones that ran found nothing to examine (no
 *   video on the site): manual review required.
 * No criterion is ever marked as supported, passed or conformant by the tool. What ran comes from
 * the scan itself (its recorded coverage), never from today's configuration or version.
 */
import type { ScanCoverage } from "../crawl/crawler.ts";
import { axeRules, customRules, type RuleInfo } from "./coverage.ts";
import type { Level } from "./criteria.ts";
import {
  clauseFor,
  requirementsOf,
  STANDARDS,
  type Standard,
  type StandardId,
  voidClauses,
} from "./standards.ts";

export type Result = "fails" | "needs-review" | "no-failures-found" | "not-tested";
export const RESULTS: readonly Result[] = [
  "fails",
  "needs-review",
  "no-failures-found",
  "not-tested",
];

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
  /** What the scan really ran; null for scans recorded before remedia11y recorded it. */
  coverage: ScanCoverage | null;
  /** Open issues the scan did not see again (their page or state was not scanned). */
  notRechecked: number;
}

export interface Row {
  criterion: string;
  handle: string;
  level: Level;
  clause: string | null;
  result: Result;
  /** The sentence shown for this result. */
  finding: string;
  /** Rules behind the result (failing, undecided or examined-and-silent ones). */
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
  "needs-review": "Needs review (automation could not decide)",
  "no-failures-found": "Nothing flagged by automated checks",
  "not-tested": "Not tested by automation",
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export interface Why {
  /** needs-review: elements axe could not decide. */
  undecided?: number;
  /** not-tested: rules for the criterion that ran but found nothing to examine. */
  idle?: readonly string[];
  /** not-tested: the scan has no coverage record. */
  unrecorded?: boolean;
}

export function findingFor(
  result: Result,
  issues: readonly ReportIssue[],
  rules: readonly string[],
  why: Why = {},
): string {
  switch (result) {
    case "fails": {
      const elements = issues.reduce((n, i) => n + i.occurrences, 0);
      return `${plural(issues.length, "issue")} (${plural(elements, "element")}) found by ${[...new Set(issues.map((i) => i.ruleId))].join(", ")}. A person decides whether this is "does not support" or "partially supports".`;
    }
    case "needs-review":
      return `${rules.join(", ")} could not decide for ${plural(why.undecided ?? 0, "element")} (for example text over an image). A person must check them. Manual review required.`;
    case "no-failures-found":
      return `${rules.join(", ")} examined elements on the scanned pages and flagged none. These rules cover only part of the criterion. Manual review required.`;
    case "not-tested":
      if (why.unrecorded) {
        return "This scan did not record which checks ran (it was made by an older remedia11y), so only failures can be shown. Manual review required.";
      }
      if ((why.idle?.length ?? 0) > 0) {
        return `The rules for it (${why.idle?.join(", ")}) found nothing to examine on the scanned pages. Manual review required.`;
      }
      return "No automated rule tests this criterion. Manual review required.";
  }
}

export function conformance(
  id: StandardId,
  issues: readonly ReportIssue[],
  scope: Scope,
  /** Every rule remedia11y knows, to map rule ids to criteria. */
  catalogue: readonly RuleInfo[] = [...axeRules(), ...customRules()],
): ConformanceReport {
  const standard = STANDARDS[id];
  const required = requirementsOf(id);
  const inStandard = new Set(required.map((c) => c.num));
  const applicable = new Set(scope.coverage?.applicable ?? []);
  const needsReview = scope.coverage?.needsReview ?? {};
  const rows: Row[] = required.map((c) => {
    const mine = issues.filter((i) => !i.bestPractice && i.criteria.includes(c.num));
    const forIt = catalogue.filter((r) => r.criteria.includes(c.num)).map((r) => r.id);
    const examined = forIt.filter((r) => applicable.has(r));
    const undecided = examined.filter((r) => (needsReview[r] ?? 0) > 0);
    const result: Result =
      mine.length > 0
        ? "fails"
        : undecided.length > 0
          ? "needs-review"
          : examined.length > 0
            ? "no-failures-found"
            : "not-tested";
    const rules =
      result === "fails"
        ? [...new Set(mine.map((i) => i.ruleId))]
        : result === "needs-review"
          ? undecided
          : examined;
    return {
      criterion: c.num,
      handle: c.handle,
      level: c.level,
      clause: clauseFor(c.num, id),
      result,
      finding: findingFor(result, mine, rules, {
        undecided: undecided.reduce((n, r) => n + (needsReview[r] ?? 0), 0),
        idle: forIt.filter((r) => !applicable.has(r)),
        unrecorded: scope.coverage === null,
      }),
      rules,
      issues: mine,
      manualReview: true,
      conclusion: null,
    };
  });
  const counts: Record<Result, number> = {
    fails: 0,
    "needs-review": 0,
    "no-failures-found": 0,
    "not-tested": 0,
  };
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

/** "5 pages in 18 states: the default view (5), opened menus and dialogs (6), …": only what ran. */
export function coveredWording(scope: Scope): string {
  const states = scope.pages.flatMap((p) => p.states);
  const kinds: [string, number][] = [
    ["the default view", states.filter((s) => s === "default").length],
    ["opened menus and dialogs", states.filter((s) => s.startsWith("toggle: ")).length],
    ["scripted journeys", states.filter((s) => s.startsWith("journey: ")).length],
    ["a 320 px wide window (reflow)", states.filter((s) => s.startsWith("viewport: ")).length],
  ];
  const parts = kinds.filter(([, n]) => n > 0).map(([what, n]) => `${what} (${n})`);
  return `${plural(scope.pages.length, "page")} in ${plural(states.length, "state")}${parts.length > 0 ? `: ${parts.join(", ")}` : ""}`;
}
