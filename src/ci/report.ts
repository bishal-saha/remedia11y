/**
 * What `remedia11y ci` says: a verdict, then what to do about each new issue and each stale entry.
 * Text for the terminal, Markdown for the job summary and the PR comment (same content).
 */
import type { PageRecord } from "../crawl/crawler.ts";
import type { Issue } from "../group.ts";
import { fixLocation } from "../group.ts";
import { formatLocation } from "../model.ts";
import { plural, printable } from "../report.ts";
import { type BaselineEntry, type Comparison, pathOf } from "./baseline.ts";
import { cell, cellCode, code, link, text } from "./markdown.ts";

export interface CiReport {
  comparison: Comparison;
  pages: readonly PageRecord[];
  /** The crawl had no page or state errors and hit no limit. */
  complete: boolean;
  baselineFile: string;
  /** --update-baseline: the file was rewritten. */
  updated: boolean;
  /** --allow-incomplete: a scan with failed pages or states may still pass. */
  allowIncomplete?: boolean;
}

export type CiStatus = "pass" | "fail" | "incomplete";

/** Marker of remedia11y's own PR comment, so it is updated instead of added again. */
export const COMMENT_MARKER = "<!-- remedia11y -->";

/**
 * fail: new issues or stale entries. incomplete: nothing got worse where we looked, but some pages
 * or states could not be scanned, so new issues there would be invisible (a pull request that
 * breaks a page must not pass as "no new issues"). pass: everything else.
 */
export function ciStatus(
  report: Pick<CiReport, "comparison" | "updated" | "complete" | "allowIncomplete">,
): CiStatus {
  if (report.updated) return "pass";
  if (report.comparison.new.length > 0 || report.comparison.stale.length > 0) return "fail";
  if (!report.complete && !report.allowIncomplete) return "incomplete";
  return "pass";
}

export const passed = (report: Parameters<typeof ciStatus>[0]) => ciStatus(report) === "pass";

const entries = (n: number, adjective = "") => `${n} ${adjective}${n === 1 ? "entry" : "entries"}`;

function verdict(report: CiReport): string {
  const { comparison: c } = report;
  if (report.updated) {
    return `Baseline updated: ${entries(c.new.length)} added, ${entries(c.stale.length)} removed.`;
  }
  const status = ciStatus(report);
  if (status === "pass") {
    return `No new accessibility issues (${c.known.length} known in the baseline).`;
  }
  if (status === "incomplete") {
    return "Incomplete: some pages or states could not be scanned, so new issues there would not be seen (see the log; --allow-incomplete to accept).";
  }
  const parts: string[] = [];
  if (c.new.length > 0) parts.push(plural(c.new.length, "new issue"));
  if (c.stale.length > 0) parts.push(entries(c.stale.length, "stale baseline "));
  return `Failed: ${parts.join(" and ")}.`;
}

/** Where to look: the source line when mapped, else the first page and element. */
function whereIssue(issue: Issue): { source: string | null; page: string; target: string } {
  const at = fixLocation(issue.source);
  const first = issue.occurrences[0];
  return {
    source: at === null ? null : formatLocation(at),
    page: first === undefined ? "" : pathOf(first.pageUrl),
    target: first?.target.join(" ") ?? "",
  };
}

const pagesNote = (issue: Issue) => (issue.pages > 1 ? ` (+${issue.pages - 1} more pages)` : "");

const STALE_HELP =
  "These issues are in the baseline but were not found although their pages were scanned. If they are fixed, run `remedia11y ci --update-baseline` and commit the file, so they cannot come back unnoticed.";
const NOT_CHECKED_HELP =
  "Not checked this time: none of the places they were seen was scanned (page not reached, or a menu or dialog did not open). They stay in the baseline.";

export function renderCiText(report: CiReport): string {
  const { comparison: c } = report;
  const lines = [verdict(report)];
  const scanned = report.pages.filter((p) => p.status === "scanned").length;
  lines.push(
    `Scanned ${plural(scanned, "page")}${report.complete ? "" : " (INCOMPLETE: some pages or states failed)"} · baseline ${report.baselineFile}: ${c.known.length} known, ${c.stale.length} stale, ${c.notChecked.length} not checked`,
  );
  if (c.new.length > 0 && !report.updated) {
    lines.push("", "New issues:");
    for (const issue of c.new) {
      const where = whereIssue(issue);
      lines.push(
        `  ${(issue.impact ?? "-").padEnd(9)} ${issue.ruleId}  ${issue.help}`,
        `      ${where.source ?? "(not mapped)"}  ${where.page} ${where.target}${pagesNote(issue)}`,
      );
    }
  }
  if (c.stale.length > 0 && !report.updated) {
    lines.push("", "Stale baseline entries (fixed? remove them with --update-baseline):");
    for (const entry of c.stale) lines.push(`  ${entryLine(entry)}`);
  }
  if (c.notChecked.length > 0) {
    lines.push("", "Not checked this time (kept):");
    for (const entry of c.notChecked) lines.push(`  ${entryLine(entry)}`);
  }
  return `${lines.map(printable).join("\n")}\n`;
}

function entryLine(entry: BaselineEntry): string {
  return `${entry.ruleId}  ${entry.source ?? "(not mapped)"}  ${entry.places[0]?.page ?? ""} ${entry.target}`;
}

export function renderCiMarkdown(report: CiReport): string {
  const { comparison: c } = report;
  const icon = { pass: "✅", fail: "❌", incomplete: "⚠️" }[ciStatus(report)];
  const out = [COMMENT_MARKER, `### ${icon} remedia11y: ${text(verdict(report))}`, ""];
  const scanned = report.pages.filter((p) => p.status === "scanned").length;
  out.push(
    `Scanned ${plural(scanned, "page")}${report.complete ? "" : " **(incomplete: some pages or states failed)**"}. Baseline ${code(report.baselineFile)}: ${c.known.length} known, ${c.stale.length} stale, ${c.notChecked.length} not checked.`,
  );
  if (c.new.length > 0 && !report.updated) {
    out.push(
      "",
      "#### New issues",
      "",
      "| Impact | Rule | WCAG | Where | Element |",
      "|---|---|---|---|---|",
    );
    for (const issue of c.new.slice(0, 50)) {
      const where = whereIssue(issue);
      out.push(
        `| ${issue.impact ?? "-"} | ${link(issue.ruleId, issue.helpUrl)}: ${cell(issue.help)} | ${cell(issue.wcag.criteria.join(", ") || "best practice")} | ${where.source === null ? "" : `${cellCode(where.source)} `}${cellCode(where.page)}${cell(pagesNote(issue))} | ${cellCode(where.target, 80)} |`,
      );
    }
    if (c.new.length > 50) out.push("", `…and ${c.new.length - 50} more (see the job log).`);
  }
  if (c.stale.length > 0 && !report.updated) {
    out.push("", "#### Stale baseline entries", "", STALE_HELP, "");
    for (const entry of c.stale.slice(0, 50)) out.push(`- ${entryMarkdown(entry)}`);
  }
  if (c.notChecked.length > 0) {
    out.push("", "<details><summary>Not checked this time</summary>", "", NOT_CHECKED_HELP, "");
    for (const entry of c.notChecked.slice(0, 50)) out.push(`- ${entryMarkdown(entry)}`);
    out.push("", "</details>");
  }
  return `${out.join("\n")}\n`;
}

function entryMarkdown(entry: BaselineEntry): string {
  const where = entry.source === null ? "" : ` ${code(entry.source)}`;
  const note = entry.note === undefined ? "" : ` (note: ${text(entry.note, 120)})`;
  return `${code(entry.ruleId)}${where} on ${code(entry.places[0]?.page ?? "")} ${code(entry.target, 80)}${note}`;
}
