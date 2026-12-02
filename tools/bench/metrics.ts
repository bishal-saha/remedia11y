/**
 * Benchmark metrics: what a run on one app measured, and the table that publishes it.
 *
 * Every number has a stated denominator, because the same verified fixes can be reported as a
 * flattering or an honest rate:
 * - verified of proposed: of the fixes remedia11y tried (verified + rejected), how many passed the
 *   browser verification. Says how often a proposal is good enough to keep.
 * - verified of all issues: of every issue found, how many got a verified fix. Says how much of
 *   the work remedia11y actually takes off a person.
 * - mapping: of all findings, how many were mapped, and of those with a label, how many point at
 *   the right line (wrong exact must be 0: phase 4 edits exact locations).
 * - LLM share: of the verified fixes, how many needed drafted words (only with a key).
 */
import type { FixOutcome } from "../../src/fix/model.ts";
import type { MappingScore } from "../../src/mapper/measure.ts";
import type { Finding } from "../../src/model.ts";

export interface AppResult {
  app: string;
  pages: number;
  states: number;
  complete: boolean;
  seconds: number;
  findings: number;
  issues: number;
  /** Findings mapped with a confidence remedia11y edits (exact or call-site). */
  mapped: number;
  byConfidence: Record<string, number>;
  /** Only when the app has hand-labelled expected locations. */
  labels: MappingScore | null;
  /** Only when fixing ran. */
  fix: FixCounts | null;
}

export interface FixCounts {
  verified: number;
  rejected: number;
  needsText: number;
  needsPerson: number;
  notMapped: number;
  /** Verified fixes whose words were drafted by a model. */
  drafted: number;
  llmCalls: number;
  llmCostUsd: number;
}

export function fixCounts(
  outcomes: readonly FixOutcome[],
  llm?: { calls: number; costUsd: number },
): FixCounts {
  const n = (kind: FixOutcome["kind"]) => outcomes.filter((o) => o.kind === kind).length;
  return {
    verified: n("verified"),
    rejected: n("rejected"),
    needsText: n("needs-text"),
    needsPerson: n("needs-person"),
    notMapped: n("not-mapped"),
    drafted: outcomes.filter((o) => o.kind === "verified" && o.draft !== undefined).length,
    llmCalls: llm?.calls ?? 0,
    llmCostUsd: llm?.costUsd ?? 0,
  };
}

export function mappingCounts(findings: readonly Finding[]): {
  mapped: number;
  byConfidence: Record<string, number>;
} {
  const byConfidence: Record<string, number> = {};
  let mapped = 0;
  for (const f of findings) {
    const c = f.source?.confidence ?? "none";
    byConfidence[c] = (byConfidence[c] ?? 0) + 1;
    // Heuristic guesses are never edited, so they do not count as mapped.
    if (c === "exact" || c === "call-site") mapped++;
  }
  return { mapped, byConfidence };
}

export interface Rate {
  part: number;
  whole: number;
}

/** "5/6 (83 %)", or "–" when there is nothing to divide. */
export function rate(r: Rate | null): string {
  if (r === null || r.whole === 0) return "–";
  return `${r.part}/${r.whole} (${Math.round((r.part / r.whole) * 100)} %)`;
}

/**
 * The two fix rates. Which outcomes belong in each denominator decides whether the number is
 * honest (see the file header): needs-text, needs-person and not-mapped issues were never tried.
 */
export function verifiedFixRates(fix: FixCounts): { ofProposed: Rate; ofAll: Rate } {
  const all = fix.verified + fix.rejected + fix.needsText + fix.needsPerson + fix.notMapped;
  return {
    ofProposed: { part: fix.verified, whole: fix.verified + fix.rejected },
    ofAll: { part: fix.verified, whole: all },
  };
}

export function totals(results: readonly AppResult[]): AppResult {
  const sum = (pick: (r: AppResult) => number) => results.reduce((n, r) => n + pick(r), 0);
  const merge = (pick: (r: AppResult) => Record<string, number>) => {
    const out: Record<string, number> = {};
    for (const r of results) for (const [k, v] of Object.entries(pick(r))) out[k] = (out[k] ?? 0) + v;
    return out;
  };
  const withLabels = results.flatMap((r) => (r.labels === null ? [] : [r.labels]));
  const withFix = results.flatMap((r) => (r.fix === null ? [] : [r.fix]));
  const sumFix = (key: keyof FixCounts) => withFix.reduce((n, f) => n + f[key], 0);
  return {
    app: "all",
    pages: sum((r) => r.pages),
    states: sum((r) => r.states),
    complete: results.every((r) => r.complete),
    seconds: sum((r) => r.seconds),
    findings: sum((r) => r.findings),
    issues: sum((r) => r.issues),
    mapped: sum((r) => r.mapped),
    byConfidence: merge((r) => r.byConfidence),
    labels:
      withLabels.length === 0
        ? null
        : {
            findings: withLabels.reduce((n, l) => n + l.findings, 0),
            byMethod: {},
            byConfidence: {},
            hostChecked: withLabels.reduce((n, l) => n + l.hostChecked, 0),
            hostCorrect: withLabels.reduce((n, l) => n + l.hostCorrect, 0),
            wrongExact: withLabels.reduce((n, l) => n + l.wrongExact, 0),
            editFound: withLabels.reduce((n, l) => n + l.editFound, 0),
            unexpected: withLabels.flatMap((l) => l.unexpected),
            missing: withLabels.flatMap((l) => l.missing),
          },
    fix:
      withFix.length === 0
        ? null
        : {
            verified: sumFix("verified"),
            rejected: sumFix("rejected"),
            needsText: sumFix("needsText"),
            needsPerson: sumFix("needsPerson"),
            notMapped: sumFix("notMapped"),
            drafted: sumFix("drafted"),
            llmCalls: sumFix("llmCalls"),
            llmCostUsd: sumFix("llmCostUsd"),
          },
  };
}

export function renderResults(
  results: readonly AppResult[],
  meta: { version: string; date: string; llm: boolean; run?: string },
): string {
  const rows = results.length > 1 ? [...results, totals(results)] : [...results];
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const out = [
    `Measured by \`tools/benchmark.ts\` with remedia11y ${meta.version} on ${meta.date}${meta.run === undefined ? "" : ` (run ${meta.run})`}. Every number below comes from that run.`,
    "",
    "**Scan and mapping**",
    "",
    line(["App", "Pages / states", "Findings", "Issues", "Mapped (exact / call-site / heuristic / none)", "Labelled issues missed", "Unexpected findings", "Right line (labelled)", "Wrong exact", "Edit location offered"]),
    line(["---", "---", "---", "---", "---", "---", "---", "---", "---", "---"]),
    ...rows.map((r) =>
      line([
        r.app === "all" ? "**all**" : r.app,
        `${r.pages} / ${r.states}${r.complete ? "" : " (incomplete)"}`,
        String(r.findings),
        String(r.issues),
        `${rate({ part: r.mapped, whole: r.findings })} (${["exact", "call-site", "heuristic", "none"].map((c) => r.byConfidence[c] ?? 0).join(" / ")})`,
        r.labels === null ? "–" : String(r.labels.missing.length),
        r.labels === null ? "–" : String(r.labels.unexpected.length),
        rate(r.labels === null ? null : { part: r.labels.hostCorrect, whole: r.labels.hostChecked }),
        r.labels === null ? "–" : String(r.labels.wrongExact),
        rate(r.labels === null ? null : { part: r.labels.editFound, whole: r.labels.findings }),
      ]),
    ),
    "",
    "**Fixes** (dry run: each fix verified on its own in the browser, then undone)",
    "",
    line(["App", "Verified", "Rejected", "Needs text", "Needs a person", "Not mapped", "Verified of proposed", "Verified of all issues", ...(meta.llm ? ["LLM share"] : [])]),
    line(["---", "---", "---", "---", "---", "---", "---", "---", ...(meta.llm ? ["---"] : [])]),
    ...rows
      .filter((r) => r.fix !== null)
      .map((r) => {
        const f = r.fix as FixCounts;
        const rates = verifiedFixRates(f);
        return line([
          r.app === "all" ? "**all**" : r.app,
          String(f.verified),
          String(f.rejected),
          String(f.needsText),
          String(f.needsPerson),
          String(f.notMapped),
          rate(rates.ofProposed),
          rate(rates.ofAll),
          ...(meta.llm ? [rate({ part: f.drafted, whole: f.verified })] : []),
        ]);
      }),
    "",
    "- *Verified of proposed*: of the fixes remedia11y tried, how many passed verification. *Verified of all issues*: how much of the work it takes off a person.",
    "- *Mapped* counts only exact and call-site mappings (the ones fixes are written at); heuristic guesses are shown but never edited.",
    "- *Labelled issues missed* and *unexpected findings* compare the scan with the hand-labelled answers; *right line* is the element's own line, of labelled findings whose element is in the project; *wrong exact* counts mappings marked exact that point at the wrong line (it must be 0: fixes are written there).",
    meta.llm
      ? "- *LLM share*: verified fixes whose words were drafted by a model; every one of them still needs a person to check the words."
      : "- Drafted words (alt text, names, labels) were not measured: no API key was used, so those issues count as *needs text*.",
    "- Whether a verified fix is actually *right* is graded by a person: see the false-fix rate.",
  ];
  return `${out.join("\n")}\n`;
}
