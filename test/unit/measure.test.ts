import { describe, expect, it } from "vitest";
import { measureMapping, scoreTable } from "../../src/mapper/measure.ts";
import type { Finding, SourceMapping } from "../../src/model.ts";

const at = (file: string, line: number) => ({ file, line, column: 5 });
const finding = (ruleId: string, source?: SourceMapping, state = "default"): Finding => ({
  ruleId,
  impact: "serious",
  wcag: { criteria: [], level: null, version: null, en301549: [], bestPractice: false },
  help: "",
  helpUrl: "",
  pageUrl: "http://app.test/",
  state,
  target: ["x"],
  ancestry: ["x"],
  html: "<x>",
  summary: "",
  ...(source === undefined ? {} : { source }),
});

describe("measureMapping", () => {
  it("scores host, wrong exact and edit-location coverage against labels", () => {
    const score = measureMapping(
      [
        // right host, and the call site is where to fix
        finding("image-alt", {
          confidence: "exact",
          method: "attribute",
          host: at("Card.tsx", 9),
          owners: [{ component: "Card", at: at("page.tsx", 9) }],
        }),
        // library element: call site only
        finding("link-name", {
          confidence: "call-site",
          method: "stack",
          host: null,
          owners: [{ component: "Link", at: at("layout.tsx", 17) }],
        }),
        // exact but WRONG line
        finding("label", {
          confidence: "exact",
          method: "stack",
          host: at("form.tsx", 4),
          owners: [],
        }),
        // a guess on the right line: never counts as found
        finding("button-name", {
          confidence: "heuristic",
          method: "search",
          host: at("Nav.tsx", 3),
          owners: [],
        }),
        finding("region"), // nobody expects it
      ],
      [
        { rule: "image-alt", page: "/", count: 1, host: "Card.tsx:9", fixAt: "page.tsx:9" },
        { rule: "link-name", page: "/", count: 1, host: null, fixAt: "layout.tsx:17" },
        { rule: "label", page: "/", count: 1, host: "form.tsx:5", fixAt: "form.tsx:5" },
        { rule: "button-name", page: "/", count: 1, host: "Nav.tsx:3", fixAt: "Nav.tsx:3" },
        { rule: "color-contrast", page: "/", count: 2, host: "a.tsx:1", fixAt: "a.tsx:1" },
      ],
    );
    expect(score).toEqual({
      findings: 5,
      byMethod: { attribute: 1, stack: 2, search: 1, unmapped: 1 },
      byConfidence: { exact: 2, "call-site": 1, heuristic: 1, unmapped: 1 },
      hostChecked: 3,
      hostCorrect: 1,
      wrongExact: 1,
      editFound: 2,
      unexpected: ["region / [default]"],
      missing: ["color-contrast / [default] ×2"],
    });
    expect(scoreTable([{ mode: "demo", score }]).split("\n")[2]).toBe(
      "| demo | 5 | 1 | 2 | 0 | 0 | 1 | 1 | 33% (1/3) | 1 | 40% (2/5) |",
    );
  });
});
