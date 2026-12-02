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

/** One row per verified fix, named like its evidence bundle (NN-rule), grade left empty. */
export function gradingSheet(app: string, outcomes: readonly FixOutcome[], patchDir: string | null): string {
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
  const comment = patchDir === null ? "" : `# evidence bundles: ${patchDir}\n`;
  return `${comment}${[HEADER, ...rows].map((r) => r.map(csvCell).join(",")).join("\n")}\n`;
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
  return rows.filter((r) => !(r.length === 1 && r[0] === "") && !r[0]?.startsWith("#"));
}

export interface GradeResult {
  file: string;
  counts: Record<Grade, number>;
  falseFixes: { bundle: string; note: string }[];
}

export class GradeError extends Error {
  override name = "GradeError";
}

/** Read a filled sheet. Every row must be graded: a half-graded sheet gives no rate. */
export function gradeSheet(text: string, file = "sheet"): GradeResult {
  const [header, ...rows] = parseCsv(text);
  const col = (name: string) => header?.indexOf(name) ?? -1;
  const gradeAt = col("grade");
  const bundleAt = col("bundle");
  const noteAt = col("note");
  if (gradeAt < 0 || bundleAt < 0) throw new GradeError(`${file}: not a remedia11y grading sheet`);
  const counts: Record<Grade, number> = { correct: 0, acceptable: 0, "false-fix": 0 };
  const falseFixes: GradeResult["falseFixes"] = [];
  const ungraded: string[] = [];
  const bad: string[] = [];
  for (const row of rows) {
    const grade = (row[gradeAt] ?? "").trim().toLowerCase();
    const bundle = row[bundleAt] ?? "?";
    if (grade === "") ungraded.push(bundle);
    else if (!(GRADES as readonly string[]).includes(grade)) bad.push(`${bundle}: "${grade}"`);
    else {
      counts[grade as Grade]++;
      if (grade === "false-fix") falseFixes.push({ bundle, note: row[noteAt] ?? "" });
    }
  }
  if (bad.length > 0) {
    throw new GradeError(`${file}: grades must be ${GRADES.join(", ")}; found ${bad.join(", ")}`);
  }
  if (ungraded.length > 0) {
    throw new GradeError(`${file}: ${ungraded.length} fixes are not graded yet (${ungraded.join(", ")})`);
  }
  return { file, counts, falseFixes };
}

export function renderGrade(results: readonly GradeResult[]): string {
  const total: Record<Grade, number> = { correct: 0, acceptable: 0, "false-fix": 0 };
  for (const r of results) for (const g of GRADES) total[g] += r.counts[g];
  const n = total.correct + total.acceptable + total["false-fix"];
  const pct = (x: number) => (n === 0 ? "–" : `${Math.round((x / n) * 100)} %`);
  const lines = [
    `Graded verified fixes: ${n} (${results.map((r) => r.file).join(", ")})`,
    "",
    "| Grade | Fixes | Share |",
    "|---|---|---|",
    ...GRADES.map((g) => `| ${g} | ${total[g]} | ${pct(total[g])} |`),
    "",
    `**False-fix rate: ${total["false-fix"]}/${n} (${pct(total["false-fix"])})**: fixes that passed every automated check but are wrong.`,
  ];
  const all = results.flatMap((r) => r.falseFixes);
  if (all.length > 0) {
    lines.push("", "False fixes:", ...all.map((f) => `- ${f.bundle}: ${f.note || "(no note)"}`));
  }
  return `${lines.join("\n")}\n`;
}
