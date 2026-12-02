import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MARKER, outProblem } from "../../tools/fixed-demo.ts";

describe("fixed-demo --out guard", () => {
  // A stand-in repository: the guard is never pointed at the real one.
  const repo = mkdtempSync(join(tmpdir(), "r11y-guard-repo-"));
  mkdirSync(join(repo, "demo"));

  it("refuses the repository itself and anything inside it", () => {
    expect(outProblem(repo, repo)).toMatch(/outside the repository/);
    expect(outProblem(join(repo, "demo"), repo)).toMatch(/outside the repository/);
    expect(outProblem(join(repo, "new-folder"), repo)).toMatch(/outside the repository/);
  });

  it("refuses a non-empty folder it did not make, accepts its own or a new one", () => {
    const other = mkdtempSync(join(tmpdir(), "r11y-guard-other-"));
    writeFileSync(join(other, "precious.txt"), "keep me");
    expect(outProblem(other, repo)).toMatch(/was not made by fixed-demo/);
    const own = mkdtempSync(join(tmpdir(), "r11y-guard-own-"));
    writeFileSync(join(own, MARKER), "");
    writeFileSync(join(own, "index.html"), "");
    expect(outProblem(own, repo)).toBeNull();
    expect(outProblem(join(tmpdir(), "r11y-guard-does-not-exist"), repo)).toBeNull();
    writeFileSync(join(other, "file.txt"), "");
    expect(outProblem(join(other, "file.txt"), repo)).toMatch(/is a file/);
  });
});
