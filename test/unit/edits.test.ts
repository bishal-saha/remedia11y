import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyEdits, EditError, unifiedDiff, Workspace } from "../../src/fix/edits.ts";

describe("applyEdits", () => {
  it("applies edits in any order and refuses overlaps", () => {
    const text = '<div role="button">Save</div>';
    expect(
      applyEdits(text, [
        { start: 25, end: 28, text: "button" },
        { start: 1, end: 18, text: 'button type="button"' },
      ]),
    ).toBe('<button type="button">Save</button>');
    expect(() =>
      applyEdits(text, [
        { start: 0, end: 5, text: "" },
        { start: 3, end: 6, text: "" },
      ]),
    ).toThrow(EditError);
  });
});

describe("unifiedDiff", () => {
  it("writes one hunk with context around the changed lines", () => {
    const before = ["a", "b", "c", "d", "e", "f", "g", "h"].join("\n");
    const after = before.replace("e", "E");
    expect(unifiedDiff("x.html", before, after)).toBe(
      [
        "--- a/x.html",
        "+++ b/x.html",
        "@@ -2,7 +2,7 @@",
        " b",
        " c",
        " d",
        "-e",
        "+E",
        " f",
        " g",
        " h",
        "\\ No newline at end of file",
        "",
      ].join("\n"),
    );
    expect(unifiedDiff("x.html", before, before)).toBe("");
  });

  it("writes patches that git apply accepts and that give exactly the new text", () => {
    const repo = mkdtempSync(join(tmpdir(), "r11y-diff-"));
    execFileSync("git", ["init", "-q"], { cwd: repo });
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");
    const cases: [string, string][] = [
      [
        ".promo { color: #999; }\n.buy { color: red; }\n",
        ".promo { color: #767676; }\n.buy { color: red; }\n",
      ],
      [`${lines(20)}\n`, `${lines(20).replace("line 10", "line ten")}\n`],
      [lines(20), lines(20).replace("line 20", "last")],
      [`${lines(5)}\n`, lines(5)],
      [lines(5), `${lines(5)}\n`],
      ["", "new file\n"],
      ["old\n", ""],
      [`${lines(8)}\n`, `inserted\n${lines(8)}\n`],
      [`${lines(8)}\n`, `${lines(8)}\nappended\nand more\n`],
      [`${lines(12)}\n`, `${lines(12).replace("line 3\nline 4\n", "")}\n`],
      ["<html>\n<body>\n", '<html lang="en">\n<body>\n'],
    ];
    for (const [i, [before, after]] of cases.entries()) {
      const file = `f${i}.txt`;
      writeFileSync(join(repo, file), before);
      writeFileSync(join(repo, "p.patch"), unifiedDiff(file, before, after));
      execFileSync("git", ["apply", "p.patch"], { cwd: repo, stdio: "pipe" });
      expect(readFileSync(join(repo, file), "utf8"), `case ${i}`).toBe(after);
    }
  });
});

function project() {
  const root = mkdtempSync(join(tmpdir(), "r11y-ws-"));
  writeFileSync(join(root, "page.html"), "<html>\r\n<body>Hi</body>\r\n</html>\r\n");
  return { root, state: join(root, ".remedia11y") };
}

describe("Workspace", () => {
  it("edits, then restores the exact original bytes (line endings included)", () => {
    const { root, state } = project();
    const original = readFileSync(join(root, "page.html"));
    const ws = new Workspace({ root, stateDir: state });
    ws.edit("page.html", [{ file: "page.html", start: 5, end: 5, text: ' lang="en"' }]);
    expect(readFileSync(join(root, "page.html"), "utf8")).toContain('<html lang="en">\r\n');
    ws.restoreAll();
    expect(readFileSync(join(root, "page.html")).equals(original)).toBe(true);
    ws.close();
  });

  it("refuses files outside the project, through .. or a symlink", () => {
    const { root, state } = project();
    const outside = mkdtempSync(join(tmpdir(), "r11y-out-"));
    writeFileSync(join(outside, "x.html"), "x");
    symlinkSync(join(outside, "x.html"), join(root, "link.html"));
    const ws = new Workspace({ root, stateDir: state });
    const edit = (file: string) => ws.edit(file, [{ file, start: 0, end: 0, text: "!" }]);
    expect(() => edit("../x.html")).toThrow(/outside the project/);
    expect(() => edit("link.html")).toThrow(/outside the project/);
    ws.close();
  });

  it("refuses a file with uncommitted changes in git", () => {
    const { root, state } = project();
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
    git("init", "-q");
    git("-c", "user.email=t@t", "-c", "user.name=t", "add", "page.html");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x");
    writeFileSync(join(root, "page.html"), "<html>changed</html>\n");
    const ws = new Workspace({ root, stateDir: state });
    expect(() => ws.edit("page.html", [{ file: "page.html", start: 0, end: 0, text: "" }])).toThrow(
      /uncommitted changes/,
    );
    ws.close();
  });

  it("after a crash, the next run restores what the last one left, unless someone changed it", () => {
    const { root, state } = project();
    const original = readFileSync(join(root, "page.html"));
    writeFileSync(join(root, "other.html"), "<p>x</p>");
    const crashed = new Workspace({ root, stateDir: state });
    crashed.edit("page.html", [{ file: "page.html", start: 0, end: 0, text: "<!-- edit -->" }]);
    crashed.edit("other.html", [{ file: "other.html", start: 0, end: 0, text: "<!-- edit -->" }]);
    crashed.close(); // as if the process died: no restore ran
    writeFileSync(join(root, "other.html"), "<p>the developer's own change</p>");

    const next = new Workspace({ root, stateDir: state });
    expect(next.recover()).toEqual({ restored: ["page.html"], changedSince: ["other.html"] });
    expect(readFileSync(join(root, "page.html")).equals(original)).toBe(true);
    expect(readFileSync(join(root, "other.html"), "utf8")).toContain("developer's own change");
    next.close();
  });

  it("ignores a planted manifest that names files outside the project or foreign backups", () => {
    const { root, state } = project();
    const outside = mkdtempSync(join(tmpdir(), "r11y-victim-"));
    const victim = join(outside, "victim.txt");
    writeFileSync(victim, "keep me");
    mkdirSync(join(state, "backup"), { recursive: true });
    writeFileSync(join(state, "backup", "evil"), "overwritten!");
    writeFileSync(
      join(state, "backup", "manifest.json"),
      JSON.stringify([
        { path: victim, backup: join(state, "backup", "evil"), written: "x" },
        { path: join(root, "page.html"), backup: join(state, "backup", "evil"), written: "x" },
      ]),
    );
    const ws = new Workspace({ root, stateDir: state });
    expect(ws.recover()).toEqual({ restored: [], changedSince: [] });
    expect(readFileSync(victim, "utf8")).toBe("keep me");
    ws.close();
  });

  it("never overwrites a save made during the run, and keeps the backup (review p4-s10)", () => {
    const { root, state } = project();
    const ws = new Workspace({ root, stateDir: state });
    ws.edit("page.html", [{ file: "page.html", start: 0, end: 0, text: "<!-- r11y -->" }]);
    writeFileSync(join(root, "page.html"), "<html>the developer saved this</html>\n");
    ws.restoreAll();
    expect(readFileSync(join(root, "page.html"), "utf8")).toContain("the developer saved this");
    expect(ws.untouched).toEqual(["page.html"]);
    ws.close();
    // The original is still kept for them: a later run reports it, again, without touching it.
    const next = new Workspace({ root, stateDir: state });
    expect(next.recover().changedSince).toEqual(["page.html"]);
    next.close();
  });

  it("refuses edits computed from a text the file no longer has", () => {
    const { root, state } = project();
    const ws = new Workspace({ root, stateDir: state });
    expect(() =>
      ws.edit("page.html", [{ file: "page.html", start: 0, end: 0, text: "!" }], "something else"),
    ).toThrow(/changed while remedia11y was working/);
    ws.close();
  });
});
