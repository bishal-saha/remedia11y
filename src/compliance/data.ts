/**
 * The facts a report is built from, read from the issue register: one site, its latest scan as
 * the scope, and its open issues (open or reopened; gone ones are history, not findings).
 */

import { fixLocation } from "../group.ts";
import { VERSION } from "../index.ts";
import { formatLocation, type SourceMapping } from "../model.ts";
import type { Register } from "../register.ts";
import type { ReportIssue, Scope } from "./conformance.ts";
import { AXE_VERSION } from "./coverage.ts";

export class ReportError extends Error {
  override name = "ReportError";
}

export interface ReportData {
  scope: Scope;
  issues: ReportIssue[];
  /** Open issues not seen in the latest scan (their page or state was not scanned again). */
  notRechecked: number;
}

/** The site to report on: the one asked for, or the only one, or an explanation. */
export function chooseSite(register: Register, site?: string): { site: string; scanId: number } {
  const sites = register.sites();
  if (sites.length === 0)
    throw new ReportError('the register is empty; run "remedia11y scan" first');
  if (site !== undefined) {
    const origin = (() => {
      try {
        return new URL(site).origin;
      } catch {
        return site;
      }
    })();
    const found = sites.find((s) => s.site === origin);
    if (found === undefined) {
      throw new ReportError(
        `no scans of ${site} in the register; it has: ${sites.map((s) => s.site).join(", ")}`,
      );
    }
    return found;
  }
  if (sites.length > 1) {
    throw new ReportError(
      `the register has several sites; choose one with --site: ${sites.map((s) => s.site).join(", ")}`,
    );
  }
  return sites[0] as { site: string; scanId: number };
}

/** Where to fix: the same rule as everywhere else (exact host, or the call site). */
function sourceOf(mapping: SourceMapping | null): string | null {
  const at = fixLocation(mapping ?? undefined);
  return at === null ? null : formatLocation(at);
}

export function reportData(register: Register, site?: string): ReportData {
  const chosen = chooseSite(register, site);
  const scan = register.scanScope(chosen.scanId);
  if (scan === null) throw new ReportError(`scan ${chosen.scanId} is missing from the register`);
  const dates = register.scanDates();
  const rows = [
    ...register.listIssues({ site: chosen.site, status: "open" }),
    ...register.listIssues({ site: chosen.site, status: "reopened" }),
  ];
  const issues: ReportIssue[] = rows.map((row) => ({
    fingerprint: row.fingerprint,
    ruleId: row.ruleId,
    help: row.help,
    helpUrl: row.helpUrl,
    impact: row.impact,
    status: row.status,
    criteria: [...row.wcag.criteria],
    bestPractice: row.wcag.bestPractice,
    pages: row.pages,
    occurrences: row.occurrences,
    examplePage: row.examplePage,
    exampleTarget: row.exampleTarget,
    source: sourceOf(row.source),
    firstSeen: dates.get(row.firstSeenScan) ?? "",
    prUrl: row.prUrl,
  }));
  return {
    scope: {
      ...scan,
      site: chosen.site,
      scanId: chosen.scanId,
      tool: `remedia11y ${VERSION}`,
      axe: AXE_VERSION,
    },
    issues,
    notRechecked: rows.filter((r) => r.lastSeenScan !== chosen.scanId).length,
  };
}
