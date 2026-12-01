import { describe, expect, it } from "vitest";
import { stateLabels } from "../../src/crawl/crawler.ts";

describe("stateLabels", () => {
  it("keeps two controls with the same name as two states", () => {
    expect(stateLabels(["Menu", "More", "More", "More"])).toEqual([
      "toggle: Menu",
      "toggle: More",
      "toggle: More (2)",
      "toggle: More (3)",
    ]);
  });
});
