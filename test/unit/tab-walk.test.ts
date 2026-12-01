import { describe, expect, it } from "vitest";
import { analyseWalk } from "../../src/checks/tab-walk.ts";

describe("analyseWalk", () => {
  it("is unfinished until something repeats", () => {
    expect(analyseWalk([])).toEqual({ kind: "unfinished", stops: [] });
    expect(analyseWalk([1, 2, 3])).toEqual({ kind: "unfinished", stops: [1, 2, 3] });
    expect(analyseWalk([1, 2, 3, null])).toEqual({ kind: "unfinished", stops: [1, 2, 3] });
  });

  it("finishes a full cycle: every element, then <body>, then the first again", () => {
    expect(analyseWalk([1, 2, 3, null, 1])).toEqual({ kind: "cycle", stops: [1, 2, 3] });
  });

  it("counts a cycle that started part-way (an autofocused element)", () => {
    // Focus started on 3, so the walk sees 4, 5, body, 1, 2, 3, then 4 again.
    expect(analyseWalk([4, 5, null, 1, 2, 3, 4])).toEqual({
      kind: "cycle",
      stops: [4, 5, 1, 2, 3],
    });
  });

  it("ends at once on a page where nothing can take focus", () => {
    expect(analyseWalk([null, null])).toEqual({ kind: "cycle", stops: [] });
  });

  it("reports a loop that never reaches <body> as a trap", () => {
    expect(analyseWalk([1, 2, 3, 4, 2])).toEqual({
      kind: "trap",
      stops: [1, 2, 3, 4],
      trap: [2, 3, 4],
    });
  });

  it("reports an element that keeps focus as a one-element trap", () => {
    expect(analyseWalk([1, 2, 2])).toEqual({ kind: "trap", stops: [1, 2], trap: [2] });
  });

  it("finds a trap after a wrap too", () => {
    expect(analyseWalk([1, null, 7, 8, 7])).toEqual({
      kind: "trap",
      stops: [1, 7, 8],
      trap: [7, 8],
    });
  });

  it("keeps going when focus drops to <body> twice after elements were seen", () => {
    // A page that re-renders can leave focus on <body> for a moment; that is not the end.
    expect(analyseWalk([1, 2, null, null])).toEqual({ kind: "unfinished", stops: [1, 2] });
    expect(analyseWalk([1, 2, null, null, 1])).toEqual({ kind: "cycle", stops: [1, 2] });
  });
});
