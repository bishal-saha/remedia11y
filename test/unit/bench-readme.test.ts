import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MarkerError, replaceBetweenMarkers } from "../../tools/bench/readme.ts";

describe("replaceBetweenMarkers", () => {
  it("replaces only what is between the markers, and can run again", () => {
    const doc = "# T\n<!-- benchmark:start -->\nold\n<!-- benchmark:end -->\nafter\n";
    const once = replaceBetweenMarkers(doc, "benchmark", "| a |\n");
    expect(once).toBe("# T\n<!-- benchmark:start -->\n| a |\n<!-- benchmark:end -->\nafter\n");
    expect(replaceBetweenMarkers(once, "benchmark", "| a |")).toBe(once);
  });

  it("refuses a document without one well-formed section", () => {
    expect(() => replaceBetweenMarkers("no markers", "benchmark", "x")).toThrow(MarkerError);
    const twice = "<!-- b:start -->\n<!-- b:end -->\n<!-- b:start -->\n<!-- b:end -->";
    expect(() => replaceBetweenMarkers(twice, "b", "x")).toThrow(/more than one/);
    expect(() => replaceBetweenMarkers("<!-- b:end -->\n<!-- b:start -->", "b", "x")).toThrow(
      MarkerError,
    );
  });

  it("the README has the benchmark section, still a placeholder in the reference", () => {
    const readme = readFileSync("README.md", "utf8");
    expect(() => replaceBetweenMarkers(readme, "benchmark", "x")).not.toThrow();
    expect(readme).toMatch(/<!-- benchmark:start -->\n[^|]*node tools\/benchmark\.ts --write/);
  });
});
