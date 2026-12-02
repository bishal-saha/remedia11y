import { describe, expect, it } from "vitest";
import type { FixOutcome, FixProposal } from "../../src/fix/model.ts";
import type { Issue } from "../../src/group.ts";
import {
  GradeError,
  gradeSheet,
  gradingSheet,
  parseCsv,
  renderGrade,
} from "../../tools/bench/grading.ts";

const proposal = (codemod: string, file: string): FixProposal => ({
  codemod,
  description: `${codemod}, "quoted", with commas`,
  edits: [{ file, start: 0, end: 0, text: "" }],
  allow: { pixels: "none", tree: "none" },
});
const issue = (ruleId: string) => ({ ruleId }) as Issue;
const outcomes: FixOutcome[] = [
  {
    kind: "verified",
    issue: issue("html-has-lang"),
    proposal: proposal("add-lang", "index.html"),
    patch: "",
    notes: [],
    checked: 2,
  },
  { kind: "needs-text", issue: issue("image-alt"), reason: "" },
  {
    kind: "verified",
    issue: issue("image-alt"),
    proposal: proposal("draft-name", "index.html"),
    patch: "",
    notes: [],
    checked: 2,
    draft: { text: "=HYPERLINK(1)", reason: "", model: "m" },
  },
];

/** Fill grades into a sheet the way a person would (in a text editor). */
function graded(sheet: string, grades: Record<string, [string, string]>): string {
  return sheet
    .split("\n")
    .map((line) => {
      const bundle = /^[a-z-]+,([0-9]{2}-[a-z0-9-]+),/.exec(line)?.[1];
      if (bundle === undefined || grades[bundle] === undefined) return line;
      const [grade, note] = grades[bundle];
      return line.replace(/,,$/, `,${grade},"${note}"`);
    })
    .join("\n");
}

describe("grading sheet", () => {
  it("is tied to its run, one row per verified fix, formulas defused", () => {
    const csv = gradingSheet("kestrel", "run-1", outcomes, '/x/"odd"/fixes');
    expect(csv.split("\n")[0]).toBe("# remedia11y grading sheet app=kestrel run=run-1 verified=2");
    const rows = parseCsv(
      csv
        .split("\n")
        .filter((l) => !l.startsWith("#"))
        .join("\n"),
    );
    expect(rows[0]?.[7]).toBe("grade");
    expect(rows.slice(1).map((r) => r[1])).toEqual(["01-html-has-lang", "02-image-alt"]);
    expect(rows[1]?.[4]).toBe('add-lang, "quoted", with commas');
    expect(rows[2]?.[6]).toBe("'=HYPERLINK(1)");
  });

  it("computes the false-fix rate from fully graded sheets, naming the app", () => {
    const sheet = graded(gradingSheet("kestrel", "run-1", outcomes, "/x"), {
      "01-html-has-lang": ["correct", ""],
      "02-image-alt": ["False-Fix", "alt text describes the wrong photo"],
    });
    const result = gradeSheet(`${sheet}\n,,,,,,,,\n`, "g.csv");
    expect(result.counts).toEqual({ correct: 1, acceptable: 0, "false-fix": 1 });
    const md = renderGrade([result]);
    expect(md).toContain("**False-fix rate: 1/2 (50 %)**");
    expect(md).toContain("- kestrel 02-image-alt: alt text describes the wrong photo");
  });

  it("refuses what would flatter the rate", () => {
    const sheet = gradingSheet("kestrel", "run-1", outcomes, null);
    const full = graded(sheet, {
      "01-html-has-lang": ["correct", ""],
      "02-image-alt": ["false-fix", "x"],
    });
    // Ungraded rows, unknown grades, a sheet without its first line.
    expect(() => gradeSheet(sheet, "g.csv")).toThrow(/2 fixes are not graded yet/);
    expect(() => gradeSheet(sheet.replace(/,,\n/, ",fine,\n"))).toThrow(GradeError);
    expect(() => gradeSheet("a,b\n1,2\n")).toThrow(/not a remedia11y grading sheet/);
    // The false fix deleted from the sheet.
    const deleted = full
      .split("\n")
      .filter((l) => !l.includes("02-image-alt"))
      .join("\n");
    expect(() => gradeSheet(deleted)).toThrow(/1 rows, but the run verified 2 fixes/);
    // A row repeated.
    const line = full.split("\n").find((l) => l.includes("01-html-has-lang")) as string;
    expect(() => gradeSheet(full.replace("verified=2", "verified=3") + line)).toThrow(
      /rows repeated/,
    );
    // The same sheet twice, or sheets from two runs.
    const one = gradeSheet(full);
    expect(() => renderGrade([one, one])).toThrow(/more than one sheet for kestrel/);
    const other = gradeSheet(
      graded(gradingSheet("next-shop", "run-2", outcomes, null), {
        "01-html-has-lang": ["correct", ""],
        "02-image-alt": ["correct", ""],
      }),
    );
    expect(() => renderGrade([one, other])).toThrow(/different runs/);
  });
});
