import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detectProject, initInstructions } from "../../src/init.ts";

const project = (files: string[]) => {
  const dir = mkdtempSync(join(tmpdir(), "r11y-init-"));
  for (const file of files) writeFileSync(join(dir, file), "");
  return dir;
};

describe("init", () => {
  it("recognises Next, Vite and static sites", () => {
    expect(detectProject(project(["next.config.ts", "index.html"]))).toEqual({
      kind: "next",
      file: "next.config.ts",
    });
    expect(detectProject(project(["vite.config.mts", "index.html"]))).toEqual({
      kind: "vite",
      file: "vite.config.mts",
    });
    expect(detectProject(project(["index.html"])).kind).toBe("static");
    expect(detectProject(project([])).kind).toBe("unknown");
  });

  it("prints the setup for the project it found", () => {
    const next = initInstructions(project(["next.config.mjs"]));
    expect(next).toContain('import { withRemedia11y } from "remedia11y/next";');
    expect(next).toContain("next.config.mjs");
    expect(initInstructions(project(["vite.config.ts"]))).toContain(
      "plugins: [remedia11y(), react()]",
    );
    expect(initInstructions(project(["index.html"]))).toContain('"source": { "static": "." }');
  });
});
