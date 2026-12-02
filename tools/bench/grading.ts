/**
 * The false-fix rate needs a person: the verifier proves an edit removes the issue and changes
 * nothing else on screen or in the accessibility tree, not that the edit is right. Each benchmark
 * run writes a grading sheet, one row per verified fix; a person fills in `grade` following
 * docs/false-fix-rubric.md, and `node tools/benchmark.ts grade <sheet>` computes the rate.
 */
import type { FixOutcome } from "../../src/fix/model.ts";
import { csvCell } from "../../src/register.ts";

export const GRADES = ["correct", "acceptable", "false-fix"] as const;
export type Grade = (typeof GRADES)[number];

const HEADER = ["app", "bundle", "rule", "codemod", "what it does", "files", "drafted words", "grade", "note"];

/**
 * One row per verified fix, named like its evidence bundle (NN-rule), grade left empty. The first
 * comment line ties the sheet to its run (app, run id, how many fixes were verified), so a sheet
 * with deleted rows, or sheets from different runs, are refused when graded.
 */
export function gradingSheet(
  app: string,
  run: string,
  outcomes: readonly FixOutcome[],
  patchDir: string | null,
): string {
  const verified = outcomes.filter(
    (o): o is Extract<FixOutcome, { kind: "verified" }> => o.kind === "verified",
  );
  const rows = verified.map((fix, i) => [
    app,
    `${String(i + 1).padStart(2, "0")}-${fix.issue.ruleId}`,
    fix.issue.ruleId,
    fix.proposal.codemod,
    fix.proposal.description,
    [...new Set(fix.proposal.edits.map((e) => e.file))].join(" "),
    fix.draft?.text ?? "",
    "",
    "",
  ]);
  const meta = `# remedia11y grading sheet app=${app} run=${run} verified=${rows.length}\n`;
  const bundles = patchDir === null ? "" : `# evidence bundles: ${patchDir.replace(/[\r\n]/g, " ")}\n`;
  return `${meta}${bundles}${[HEADER, ...rows].map((r) => r.map(csvCell).join(",")).join("\n")}\n`;
}

/** Minimal RFC 4180 parser (quotes, doubled quotes, commas and newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  // Blank rows (spreadsheets add them) are not fixes.
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

const META = /^# remedia11y grading sheet app=([a-z0-9-]+) run=(\S+) verified=(\d+)$/;

/** The comment lines at the top, then the CSV (comments are split off before parsing). */
function splitSheet(text: string): { meta: RegExpExecArray | null; csv: string } {
  const lines = text.split(/\r?\n/);
  let i = 0;
  let meta: RegExpExecArray | null = null;
  while (i < lines.length && (lines[i] ?? "").startsWith("#")) {
    meta ??= META.exec((lines[i] ?? "").trim());
    i++;
  }
  return { meta, csv: lines.slice(i).join("\n") };
}

export interface GradeResult {
  file: string;
  app: string;
  run: string;
  counts: Record<Grade, number>;
  falseFixes: { app: string; bundle: string; note: string }[];
}

export class GradeError extends Error {
  override name = "GradeError";
}

/** Read a filled sheet. Every row must be graded: a half-graded sheet gives no rate. */
export function gradeSheet(text: string, file = "sheet"): GradeResult {
  const { meta, csv } = splitSheet(text);
  if (meta === null) {
    throw new GradeError(`${file}: not a remedia11y grading sheet (its first line is missing)`);
  }
  const app = meta[1] as string;
  const run = meta[2] as string;
  const expected = Number(meta[3]);
  const [header, ...rows] = parseCsv(csv);
  const col = (name: string) => header?.indexOf(name) ?? -1;
  const gradeAt = col("grade");
  const bundleAt = col("bundle");
  const noteAt = col("note");
  if (gradeAt < 0 || bundleAt < 0) throw new GradeError(`${file}: not a remedia11y grading sheet`);
  const counts: Record<Grade, number> = { correct: 0, acceptable: 0, "false-fix": 0 };
  const falseFixes: GradeResult["falseFixes"] = [];
  const ungraded: string[] = [];
  const bad: string[] = [];
  const names = rows.map((r) => r[bundleAt] ?? "");
  const repeated = names.filter((n, i) => names.indexOf(n) !== i);
  if (repeated.length > 0) throw new GradeError(`${file}: rows repeated: ${repeated.join(", ")}`);
  if (rows.length !== expected) {
    throw new GradeError(
      `${file}: ${rows.length} rows, but the run verified ${expected} fixes: every fix must be graded`,
    );
  }
  for (const row of rows) {
    const grade = (row[gradeAt] ?? "").trim().toLowerCase();
    const bundle = row[bundleAt] ?? "?";
    if (grade === "") ungraded.push(bundle);
    else if (!(GRADES as readonly string[]).includes(grade)) bad.push(`${bundle}: "${grade}"`);
    else {
      counts[grade as Grade]++;
      if (grade === "false-fix") falseFixes.push({ app, bundle, note: row[noteAt] ?? "" });
    }
  }
  if (bad.length > 0) {
    throw new GradeError(`${file}: grades must be ${GRADES.join(", ")}; found ${bad.join(", ")}`);
  }
  if (ungraded.length > 0) {
    throw new GradeError(`${file}: ${ungraded.length} fixes are not graded yet (${ungraded.join(", ")})`);
  }
  return { file, app, run, counts, falseFixes };
}

export function renderGrade(results: readonly GradeResult[]): string {
  const apps = results.map((r) => r.app);
  const twice = apps.filter((a, i) => apps.indexOf(a) !== i);
  if (twice.length > 0) throw new GradeError(`more than one sheet for ${twice.join(", ")}`);
  const runs = new Set(results.map((r) => r.run));
  if (runs.size > 1) throw new GradeError(`the sheets come from different runs: ${[...runs].join(", ")}`);
  const total: Record<Grade, number> = { correct: 0, acceptable: 0, "false-fix": 0 };
  for (const r of results) for (const g of GRADES) total[g] += r.counts[g];
  const n = total.correct + total.acceptable + total["false-fix"];
  const pct = (x: number) => (n === 0 ? "–" : `${Math.round((x / n) * 100)} %`);
  const lines = [
    `Graded verified fixes: ${n}, run ${[...runs][0] ?? "?"} (${results.map((r) => r.app).join(", ")})`,
    "",
    "| Grade | Fixes | Share |",
    "|---|---|---|",
    ...GRADES.map((g) => `| ${g} | ${total[g]} | ${pct(total[g])} |`),
    "",
    `**False-fix rate: ${total["false-fix"]}/${n} (${pct(total["false-fix"])})**: fixes that passed every automated check but are wrong.`,
  ];
  const all = results.flatMap((r) => r.falseFixes);
  if (all.length > 0) {
    lines.push("", "False fixes:", ...all.map((f) => `- ${f.app} ${f.bundle}: ${f.note || "(no note)"}`));
  }
  return `${lines.join("\n")}\n`;
}
