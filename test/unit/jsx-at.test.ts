import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { jsxElements, ProjectFiles } from "../../src/mapper/jsx-at.ts";

const PAGE = `import { Card } from "./Card";

export default function Page() {
  return (
    <main>
      <Card name="a" /> <img src="x" />
      <motion.div />
    </main>
  );
}
`;

describe("jsxElements", () => {
  it("lists every opening element with line, 1-based column and name", () => {
    expect(jsxElements(PAGE, "page.tsx")).toEqual([
      { line: 5, column: 5, name: "main" },
      { line: 6, column: 7, name: "Card" },
      { line: 6, column: 25, name: "img" },
      { line: 7, column: 7, name: "motion.div" },
    ]);
  });
});

describe("ProjectFiles.elementAt", () => {
  const root = mkdtempSync(join(tmpdir(), "r11y-project-"));
  mkdirSync(join(root, "app"));
  writeFileSync(join(root, "app/page.tsx"), PAGE);
  const outside = mkdtempSync(join(tmpdir(), "r11y-outside-"));
  writeFileSync(join(outside, "secret.tsx"), "export const A = () => <p>secret</p>;\n");
  symlinkSync(join(outside, "secret.tsx"), join(root, "app/link.tsx"));
  const files = new ProjectFiles(root);

  it("finds the element on a line, preferring the given name", async () => {
    expect(await files.elementAt("app/page.tsx", 6)).toEqual({ column: 7, name: "Card" });
    expect(await files.elementAt("app/page.tsx", 6, "img")).toEqual({ column: 25, name: "img" });
    expect(await files.elementAt("app/page.tsx", 3)).toBeNull();
  });

  it("never reads outside the project, through .. or a symlink", async () => {
    expect(await files.elementAt("../../etc/passwd", 1)).toBeNull();
    expect(await files.elementAt("app/link.tsx", 1)).toBeNull();
    expect(await files.elementAt("app/missing.tsx", 1)).toBeNull();
  });
});
