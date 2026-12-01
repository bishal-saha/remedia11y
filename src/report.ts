/** Turn a scan into something a person (terminal) or a program (JSON) can read. */
import type { ScanResult } from "./crawl/crawler.ts";
import type { Issue } from "./group.ts";
import { formatLocation, type Impact, type SourceMapping } from "./model.ts";
import type { ScanSummary } from "./register.ts";

export const VERSION_LABEL = "remedia11y";
const IMPACTS: Impact[] = ["critical", "serious", "moderate", "minor"];

export interface ReportInput {
  version: string;
  result: ScanResult;
  issues: readonly Issue[];
  /** Register changes; absent when the scan was not stored. */
  summary?: ScanSummary;
  /** How many issues to list in detail (the rest are counted). */
  top?: number;
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Text from the scanned site goes to a terminal: drop control characters (escape codes). */
export function printable(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
  return text.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "\u2400");
}

export function renderSummary(input: ReportInput): string {
  const { result, issues, summary } = input;
  const top = input.top ?? 10;
  const states = result.pages.reduce((n, p) => n + p.states.length, 0);
  const pageErrors = result.pages.filter((p) => p.status === "error");
  const stateErrors = result.pages.flatMap((p) => p.stateErrors.map((e) => `${p.url} ${e}`));
  const seconds = (Date.parse(result.finishedAt) - Date.parse(result.startedAt)) / 1000;

  const lines = [
    `${VERSION_LABEL} ${input.version} · ${result.startUrl}`,
    `Scanned ${plural(result.pages.length, "page")} in ${plural(states, "state")} in ${seconds.toFixed(1)} s · ${
      result.complete ? "complete" : "INCOMPLETE"
    }`,
  ];

  const counts = IMPACTS.map((impact) => [impact, issues.filter((i) => i.impact === impact).length])
    .filter(([, n]) => n !== 0)
    .map(([impact, n]) => `${impact} ${n}`);
  let issueLine = `Issues: ${issues.length}${counts.length > 0 ? ` (${counts.join(", ")})` : ""}`;
  if (summary !== undefined) {
    issueLine += ` · new ${summary.newIssues} · reopened ${summary.reopened} · gone ${summary.gone}`;
  }
  lines.push(issueLine);
  const mapped = mappingCounts(issues);
  if (mapped !== null) lines.push(mapped);
  lines.push("");

  const listed = issues.slice(0, top);
  // Custom rule ids (r11y-no-keyboard-trap) are longer than axe's: size the column to fit.
  const ruleWidth = Math.max(18, ...listed.map((i) => i.ruleId.length));
  for (const issue of listed) {
    const where =
      issue.wcag.criteria.length > 0
        ? `${issue.wcag.criteria.join(",")} ${issue.wcag.level ?? ""}`.trim()
        : "best practice";
    const first = issue.occurrences[0];
    lines.push(
      `  ${(issue.impact ?? "-").padEnd(8)}  ${issue.ruleId.padEnd(ruleWidth)} ${where.padEnd(14)} ${plural(
        issue.pages,
        "page",
      ).padEnd(8)} ${String(issue.occurrences.length).padStart(3)}×  ${issue.help}`,
    );
    if (first !== undefined) {
      const state = first.state === "default" ? "" : `  [${first.state}]`;
      lines.push(`            ${first.pageUrl}  ${first.target.join(" ")}${state}`);
    }
    if (issue.source !== undefined) lines.push(`            ${describeSource(issue.source)}`);
  }
  if (issues.length > top) lines.push(`  … and ${issues.length - top} more (remedia11y issues)`);
  if (issues.length > 0) lines.push("");

  if (result.limitHit) lines.push("Stopped at maxPages: some pages were not scanned.");
  for (const page of pageErrors) lines.push(`Page error: ${page.url}: ${page.error ?? ""}`);
  for (const error of stateErrors) lines.push(`State error: ${error}`);
  lines.push(
    "Automated checks find only part of WCAG 2.2; keyboard use, meaning and many criteria still need a person.",
  );
  return `${lines.map(printable).join("\n")}\n`;
}

/**
 * One line on where to fix an issue:
 *   source components/Card.tsx:9:7 (exact) · used at app/page.tsx:9:7 (ProductCard)
 *   source in a library · used at app/layout.tsx:17:13 (LinkComponent)
 *   source app/page.tsx:12 (guess, not fixed automatically)
 */
export function describeSource(source: SourceMapping): string {
  const owner = source.owners[0];
  const usedAt =
    owner === undefined ? null : `used at ${formatLocation(owner.at)} (${owner.component})`;
  const where =
    source.host === null
      ? "source in a library"
      : `source ${formatLocation(source.host)} (${
          source.confidence === "heuristic" ? "guess, not fixed automatically" : "exact"
        })`;
  return usedAt === null ? where : `${where} · ${usedAt}`;
}

/** "Mapped to source: 25 exact, 2 call-site, 1 guess, 3 unmapped"; null when nothing was mapped. */
function mappingCounts(issues: readonly { source?: SourceMapping }[]): string | null {
  const count = (c: string) => issues.filter((i) => i.source?.confidence === c).length;
  const unmapped = issues.filter((i) => i.source === undefined).length;
  if (unmapped === issues.length) return null;
  return `Mapped to source: ${count("exact")} exact, ${count("call-site")} call-site, ${count(
    "heuristic",
  )} guess, ${unmapped} unmapped`;
}

/** A stable, documented JSON shape for CI and other tools. */
export function toJson(input: ReportInput): Record<string, unknown> {
  const { result, issues, summary } = input;
  return {
    tool: VERSION_LABEL,
    version: input.version,
    startUrl: result.startUrl,
    startedAt: result.startedAt,
    finishedAt: result.finishedAt,
    complete: result.complete,
    limitHit: result.limitHit,
    pages: result.pages,
    register: summary ?? null,
    issues: issues.map((issue) => ({
      fingerprint: issue.fingerprint,
      ruleId: issue.ruleId,
      impact: issue.impact,
      wcag: issue.wcag,
      help: issue.help,
      helpUrl: issue.helpUrl,
      pages: issue.pages,
      /** Where to fix it (phase 3): null when the scan could not map it. */
      source: issue.source ?? null,
      occurrences: issue.occurrences.map((o) => ({
        pageUrl: o.pageUrl,
        state: o.state,
        target: o.target,
        ancestry: o.ancestry,
        html: o.html,
        summary: o.summary,
        source: o.source ?? null,
      })),
    })),
  };
}
