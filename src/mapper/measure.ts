/**
 * How good is the mapping? Compare a scan's findings with hand-labelled answers.
 *
 * Each label says, for one rule on one page and state: how many findings to expect, the element's
 * own line (`host`, null when a library renders it) and the line a developer would edit (`fixAt`).
 *
 * Numbers reported (phase 3's headline; phase 8 runs them on real apps):
 * - by method / by confidence: how each finding was mapped;
 * - host correct: of findings whose element is in the project, how many point at the right line;
 * - wrong exact: findings marked `exact` that point at the wrong line (the dangerous kind, since
 *   phase 4 may edit them; must be 0);
 * - edit location found: the line to edit is among the places the mapping offers (the host and
 *   the call sites), counting only exact and call-site mappings, never guesses.
 */
import type { Finding, SourceLocation } from "../model.ts";

export interface LocationLabel {
  rule: string;
  /** URL path, e.g. "/cart". */
  page: string;
  state?: string;
  count: number;
  /**
   * "file:line" or "file:line:col", or null when the element is rendered inside a library. With a
   * column, the mapping must match it too: right line, wrong element is wrong.
   */
  host: string | null;
  fixAt: string;
}

export interface MappingScore {
  findings: number;
  byMethod: Record<string, number>;
  byConfidence: Record<string, number>;
  hostChecked: number;
  hostCorrect: number;
  wrongExact: number;
  editFound: number;
  /** Findings no label expects (rule page [state]). */
  unexpected: string[];
  /** Labels with fewer findings than expected. */
  missing: string[];
}

/** Does a location match a label written as file:line or file:line:col? */
export function matches(at: SourceLocation | null | undefined, label: string): boolean {
  if (at === null || at === undefined) return false;
  const full = `${at.file}:${at.line}:${at.column}`;
  return label === full || label === `${at.file}:${at.line}`;
}

export function measureMapping(
  findings: readonly Finding[],
  labels: readonly LocationLabel[],
): MappingScore {
  const left = labels.map((label) => ({ label, remaining: label.count }));
  const score: MappingScore = {
    findings: findings.length,
    byMethod: {},
    byConfidence: {},
    hostChecked: 0,
    hostCorrect: 0,
    wrongExact: 0,
    editFound: 0,
    unexpected: [],
    missing: [],
  };
  const bump = (record: Record<string, number>, key: string) => {
    record[key] = (record[key] ?? 0) + 1;
  };

  for (const finding of findings) {
    const page = new URL(finding.pageUrl).pathname;
    const source = finding.source;
    const candidates = left.filter(
      ({ label, remaining }) =>
        remaining > 0 &&
        label.rule === finding.ruleId &&
        label.page === page &&
        (label.state ?? "default") === finding.state,
    );
    // Two findings of one rule on one page (two small buttons on one line): pair each with the
    // label of its own location when there is one, so the order of findings does not matter.
    const slot =
      candidates.find(({ label }) => label.host !== null && matches(source?.host, label.host)) ??
      candidates[0];
    bump(score.byMethod, source?.method ?? "unmapped");
    bump(score.byConfidence, source?.confidence ?? "unmapped");
    if (slot === undefined) {
      score.unexpected.push(`${finding.ruleId} ${page} [${finding.state}]`);
      continue;
    }
    slot.remaining--;
    const { label } = slot;
    const hostRight = label.host !== null && matches(source?.host, label.host);
    if (label.host !== null) {
      score.hostChecked++;
      if (hostRight && source?.confidence !== "heuristic") score.hostCorrect++;
    }
    if (source?.confidence === "exact" && !hostRight) score.wrongExact++;
    if (source !== undefined && source.confidence !== "heuristic") {
      const offered = [source.host, ...source.owners.map((o) => o.at)];
      if (offered.some((at) => matches(at, label.fixAt))) score.editFound++;
    }
  }
  for (const { label, remaining } of left) {
    if (remaining > 0) {
      score.missing.push(`${label.rule} ${label.page} [${label.state ?? "default"}] ×${remaining}`);
    }
  }
  return score;
}

const percent = (part: number, whole: number) =>
  whole === 0 ? "-" : `${Math.round((100 * part) / whole)}% (${part}/${whole})`;

/** One Markdown table row per mode. */
export function scoreTable(rows: readonly { mode: string; score: MappingScore }[]): string {
  const methods = ["attribute", "stack", "html", "ancestor", "search", "unmapped"];
  const header = `| Mode | Findings | ${methods.join(" | ")} | Host correct | Wrong exact | Edit location found |`;
  const rule = `|${" --- |".repeat(methods.length + 5)}`;
  const lines = rows.map(({ mode, score }) =>
    [
      mode,
      score.findings,
      ...methods.map((m) => score.byMethod[m] ?? 0),
      percent(score.hostCorrect, score.hostChecked),
      score.wrongExact,
      percent(score.editFound, score.findings),
    ].join(" | "),
  );
  return [header, rule, ...lines.map((l) => `| ${l} |`)].join("\n");
}
