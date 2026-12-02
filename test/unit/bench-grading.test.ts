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

describe("grading sheet", () => {
  it("one row per verified fix, named like its bundle, grade empty, formulas defused", () => {
    const csv = gradingSheet("kestrel", outcomes, "/x/fixes");
    expect(csv.startsWith("# evidence bundles: /x/fixes\n")).toBe(true);
    const rows = parseCsv(csv);
    expect(rows[0]?.[7]).toBe("grade");
    expect(rows.slice(1).map((r) => r[1])).toEqual(["01-html-has-lang", "02-image-alt"]);
    expect(rows[1]?.[4]).toBe('add-lang, "quoted", with commas');
    expect(rows[2]?.[6]).toBe("'=HYPERLINK(1)");
  });

  it("computes the false-fix rate from a fully graded sheet", () => {
    const rows = parseCsv(gradingSheet("kestrel", outcomes, null));
    (rows[1] as string[])[7] = "correct";
    (rows[2] as string[])[7] = "False-Fix";
    (rows[2] as string[])[8] = "alt text describes the wrong photo";
    const csv = rows
      .map((r) => r.map((c) => `"${c.replaceAll('"', '""')}"`).join(","))
      .join("\r\n");
    const result = gradeSheet(csv, "g.csv");
    expect(result.counts).toEqual({ correct: 1, acceptable: 0, "false-fix": 1 });
    const md = renderGrade([result]);
    expect(md).toContain("**False-fix rate: 1/2 (50 %)**");
    expect(md).toContain("- 02-image-alt: alt text describes the wrong photo");
  });

  it("refuses ungraded rows, unknown grades and other files", () => {
    const blank = gradingSheet("kestrel", outcomes, null);
    expect(() => gradeSheet(blank, "g.csv")).toThrow(/2 fixes are not graded yet/);
    const wrong = blank.replace(/,,\n/, ",fine,\n");
    expect(() => gradeSheet(wrong)).toThrow(GradeError);
    expect(() => gradeSheet("a,b\n1,2\n")).toThrow(/not a remedia11y grading sheet/);
  });
});
