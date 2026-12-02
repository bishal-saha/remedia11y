/**
 * Markdown and JSON versions of the two documents: the issue register report and a conformance
 * report skeleton. Page-derived text (selectors, URLs, rule help) goes through the safe Markdown
 * helpers; the JSON is the same data for other tools.
 */
import { cell, cellCode, link, text } from "../ci/markdown.ts";
import {
  type ConformanceReport,
  coveredWording,
  NOT_A_CLAIM,
  OTHER_EN_CLAUSES,
  RESULT_LABEL,
  type ReportIssue,
  type Scope,
} from "./conformance.ts";
import type { ReportData } from "./data.ts";
import { clauseFor } from "./standards.ts";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const day = (iso: string) => iso.slice(0, 10);

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

const IMPACTS = ["critical", "serious", "moderate", "minor"];
const byImpact = (a: ReportIssue, b: ReportIssue) =>
  (a.impact === null ? 9 : IMPACTS.indexOf(a.impact)) -
    (b.impact === null ? 9 : IMPACTS.indexOf(b.impact)) ||
  b.occurrences - a.occurrences ||
  a.ruleId.localeCompare(b.ruleId);

export function scopeLines(scope: Scope): string[] {
  const lines = [
    `- Site: ${cellCode(scope.site)}`,
    `- Scan ${scope.scanId}, ${scope.startedAt} to ${scope.finishedAt}`,
    `- Covered: ${coveredWording(scope)}`,
    `- Tools: ${scope.tool} (report), axe-core ${scope.coverage?.axe ?? "version not recorded"} (scan)`,
  ];
  if (scope.notRechecked > 0) {
    lines.push(
      `- Not re-checked: ${plural(scope.notRechecked, "open issue")} from earlier scans whose page or state this scan did not reach; they are included as open.`,
    );
  }
  if (scope.coverage === null) {
    lines.push(
      "- This scan did not record which checks ran (older remedia11y): only failures can be shown.",
    );
  }
  if (!scope.complete) {
    lines.unshift(
      "> [!WARNING]",
      "> **The scan was incomplete**: some pages or states failed or a limit was hit. Issues there are missing from this document.",
      "",
    );
  }
  return lines;
}

function disclaimer(lines: readonly string[]): string[] {
  return ["> [!IMPORTANT]", ...lines.map((l) => `> ${l}`)];
}

function pagesBlock(scope: Scope): string[] {
  const out = ["<details><summary>Pages and states scanned</summary>", ""];
  for (const page of scope.pages) {
    out.push(
      `- ${cellCode(pathOf(page.url), 120)}: ${page.states.map((s) => cellCode(s, 60)).join(", ")}`,
    );
  }
  out.push("", "</details>");
  return out;
}

function clauses(issue: ReportIssue, id: "en301549-v4" | "en301549-v3"): string {
  return issue.criteria
    .map((c) => clauseFor(c, id))
    .filter((c): c is string => c !== null)
    .join(", ");
}

export function renderRegisterMd(data: ReportData): string {
  const { scope, issues } = data;
  const out = [
    `# Accessibility issue register: ${cellCode(scope.site)}`,
    "",
    ...disclaimer([
      "This lists what automated checks found and have not seen fixed yet. It is not a conformance claim and not a complete audit: most WCAG criteria need a person to check them.",
    ]),
    "",
    "## Scope",
    "",
    ...scopeLines(scope),
    "",
    ...pagesBlock(scope),
    "",
    "## Summary",
    "",
  ];
  const impacts = IMPACTS.map((i) => [i, issues.filter((x) => x.impact === i).length] as const);
  out.push(
    `${plural(issues.length, "open issue")}: ${impacts.map(([i, n]) => `${n} ${i}`).join(", ")}.`,
  );
  if (data.notRechecked > 0) {
    out.push(
      "",
      `${plural(data.notRechecked, "issue")} were not seen in the latest scan because their page or state was not scanned again; they stay open until a scan checks them.`,
    );
  }
  out.push(
    "",
    "## Open issues",
    "",
    "| Impact | Rule | WCAG | EN 301 549 V4.1.1 | EN 301 549 V3.2.1 | Where to fix | Pages | Example | Status | First seen | Pull request |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
  );
  for (const issue of [...issues].sort(byImpact)) {
    out.push(
      `| ${issue.impact ?? "-"} | ${link(issue.ruleId, issue.helpUrl)}: ${cell(issue.help)} | ${cell(issue.bestPractice ? "best practice" : issue.criteria.join(", "))} | ${clauses(issue, "en301549-v4") || "-"} | ${clauses(issue, "en301549-v3") || "-"} | ${issue.source === null ? "not mapped" : cellCode(issue.source)} | ${issue.pages} | ${cellCode(pathOf(issue.examplePage), 80)} ${cellCode(issue.exampleTarget, 80)} | ${issue.status} | ${day(issue.firstSeen)} | ${issue.prUrl === null ? "" : link("PR", issue.prUrl)} |`,
    );
  }
  if (issues.length === 0)
    out.push("| | No open issues found by automated checks. | | | | | | | | | |");
  return `${out.join("\n")}\n`;
}

export function renderConformanceMd(report: ConformanceReport): string {
  const { standard, scope, counts } = report;
  const out = [
    // Our own fixed strings (standard names and descriptions) need no escaping.
    `# Conformance report skeleton: ${standard.name}`,
    "",
    ...disclaimer(NOT_A_CLAIM),
    "",
    "## The standard",
    "",
    standard.about,
    "",
    "## Scope",
    "",
    ...scopeLines(scope),
    "",
    ...pagesBlock(scope),
    "",
    "## Summary",
    "",
    `${report.rows.length} criteria: ${counts.fails} with failures found by automated checks, ${counts["needs-review"]} where automation could not decide for some elements, ${counts["no-failures-found"]} where the rules that ran flagged nothing (manual review still required), ${counts["not-tested"]} not tested by automation (manual review required).`,
    "",
    "## Criteria",
    "",
    `| ${standard.clauses ? "Clause | " : ""}Criterion | Level | Automated result | What automation found | Conclusion (by a person) |`,
    `|${standard.clauses ? "---|" : ""}---|---|---|---|---|`,
  ];
  for (const row of report.rows) {
    out.push(
      `| ${standard.clauses ? `${row.clause ?? ""} | ` : ""}${row.criterion} ${cell(row.handle)} | ${row.level} | ${RESULT_LABEL[row.result]} | ${cell(row.finding, 400)} | |`,
    );
  }
  if (report.outside.length > 0) {
    out.push(
      "",
      "## Issues outside this standard",
      "",
      `These open issues map to criteria ${text(standard.short)} does not include (or are best practice). They are still worth fixing.`,
      "",
    );
    for (const issue of report.outside) {
      out.push(
        `- ${link(issue.ruleId, issue.helpUrl)} (${text(issue.bestPractice ? "best practice" : `WCAG ${issue.criteria.join(", ")}`)}): ${text(issue.help)}`,
      );
    }
  }
  if (standard.clauses) {
    out.push(
      "",
      "## Void clauses",
      "",
      `${text(standard.short)} keeps these clause numbers as "Void" so its numbering follows WCAG: ${report.voidClauses.join(", ")}.`,
      "",
      "## Not covered by this report",
      "",
      "Clause 9 covers web content only. Depending on the product, these clauses may also apply and need their own evaluation:",
      "",
      ...OTHER_EN_CLAUSES.map((c) => `- ${text(c)}`),
    );
  }
  return `${out.join("\n")}\n`;
}

export function conformanceJson(report: ConformanceReport): string {
  return `${JSON.stringify(
    {
      kind: "remedia11y-conformance-skeleton",
      notAClaim: NOT_A_CLAIM,
      standard: report.standard,
      scope: report.scope,
      counts: report.counts,
      rows: report.rows,
      outside: report.outside,
      voidClauses: report.voidClauses,
      notCovered: report.standard.clauses ? OTHER_EN_CLAUSES : [],
    },
    null,
    2,
  )}\n`;
}

export function registerJson(data: ReportData): string {
  return `${JSON.stringify(
    {
      kind: "remedia11y-issue-register",
      notAClaim: "Automated findings only; not a conformance claim or a complete audit.",
      scope: data.scope,
      notRechecked: data.notRechecked,
      issues: data.issues.map((i) => ({
        ...i,
        en301549: { "V4.1.1": clauses(i, "en301549-v4"), "V3.2.1": clauses(i, "en301549-v3") },
      })),
    },
    null,
    2,
  )}\n`;
}
