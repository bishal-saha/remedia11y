import { describe, expect, it } from "vitest";
import { riskyContext, triage } from "../../src/fix/triage.ts";
import type { Issue } from "../../src/group.ts";
import type { SourceMapping } from "../../src/model.ts";

const exact: SourceMapping = {
  confidence: "exact",
  method: "attribute",
  host: { file: "a.tsx", line: 3, column: 5 },
  owners: [],
};
const issue = (ruleId: string, source?: SourceMapping) =>
  ({ ruleId, fingerprint: "f", ...(source ? { source } : {}) }) as Issue;

describe("triage", () => {
  it("picks the codemod for mechanical rules", () => {
    expect(triage(issue("r11y-keyboard", exact))).toEqual({
      kind: "codemod",
      codemod: "div-to-button",
    });
    expect(triage(issue("html-has-lang", exact))).toMatchObject({ codemod: "add-lang" });
  });

  it("never invents words: alt text, names and labels wait for phase 5", () => {
    for (const rule of ["image-alt", "button-name", "link-name", "label"]) {
      expect(triage(issue(rule, exact)).kind).toBe("needs-text");
    }
  });

  it("sends unknown rules to a person and refuses element edits without an exact mapping", () => {
    expect(triage(issue("r11y-no-keyboard-trap", exact)).kind).toBe("needs-person");
    expect(triage(issue("r11y-keyboard")).kind).toBe("not-mapped");
    expect(triage(issue("r11y-keyboard", { ...exact, confidence: "heuristic" })).kind).toBe(
      "not-mapped",
    );
    // CSS codemods locate the CSS rule themselves.
    expect(triage(issue("color-contrast")).kind).toBe("codemod");
  });
});

describe("riskyContext", () => {
  const plain = { role: "", draggable: false, editable: false, live: false };
  it("stops at composite widgets, drag and drop, rich text and live regions", () => {
    expect(riskyContext([plain, plain])).toBeNull();
    expect(
      riskyContext([
        { ...plain, role: "option" },
        { ...plain, role: "listbox" },
      ]),
    ).toBe("inside a listbox widget");
    expect(riskyContext([{ ...plain, draggable: true }])).toBe("part of drag and drop");
    expect(riskyContext([plain, { ...plain, editable: true }])).toBe("inside rich-text editing");
    expect(riskyContext([plain, { ...plain, live: true }])).toBe("inside a live region");
  });
});
