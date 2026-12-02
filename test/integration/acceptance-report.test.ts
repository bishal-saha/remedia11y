/**
 * Phase 7 acceptance on Kestrel: scan → remedia11y report → every document generated, failures and
 * manual review marked, no criterion called a pass; then the HTML reports are served and scanned by
 * remedia11y itself: an accessibility report must have no accessibility issues.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

const CLI = resolve("src/cli.ts");
const CONFIG = resolve("demo/kestrel-shop/remedia11y.config.json");
let dir: string;
let demo: StaticServer;

function cli(args: string[]) {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: dir });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => {
      out += c;
    });
    child.stderr.on("data", (c) => {
      err += c;
    });
    child.on("close", (code) => done({ code, out, err }));
  });
}

const read = (file: string) => readFileSync(join(dir, "remedia11y-report", file), "utf8");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "r11y-report-"));
  demo = await serveStatic("demo/kestrel-shop");
});
afterAll(() => demo.close());

describe("phase 7 acceptance: compliance outputs for Kestrel", () => {
  it("1. scan, then report writes every document", async () => {
    const scan = await cli(["scan", demo.url, "--config", CONFIG, "-q"]);
    expect(scan.code, scan.err).toBe(1);
    const report = await cli(["report"]);
    expect(report.code, report.err).toBe(0);
    for (const file of [
      "index.html",
      "register.md",
      "register.html",
      "register.json",
      "conformance-wcag22.md",
      "conformance-en301549-v4.html",
      "conformance-en301549-v3.json",
    ]) {
      expect(report.out).toContain(file);
    }
    expect(report.out).toContain("27 open issues.");
    expect(report.out).toMatch(
      /WCAG 2\.2: \d+ failing, \d+ need review, \d+ with nothing flagged, \d+ not tested/,
    );
  }, 180_000);

  it("2. the documents mark failures and manual review, and never conclude", () => {
    const v4 = JSON.parse(read("conformance-en301549-v4.json"));
    expect(v4.rows).toHaveLength(55);
    const row = (n: string) => v4.rows.find((r: { criterion: string }) => r.criterion === n);
    expect(row("1.1.1").result).toBe("fails");
    expect(row("1.1.1").clause).toBe("9.1.1.1");
    expect(row("2.5.8").result).toBe("fails"); // target size, WCAG 2.2 only
    expect(row("3.3.8").result).toBe("not-tested");
    expect(
      v4.rows.every(
        (r: { conclusion: unknown; manualReview: boolean }) =>
          r.conclusion === null && r.manualReview,
      ),
    ).toBe(true);

    // What ran was recorded by the scan itself.
    expect(v4.scope.coverage.axe).toMatch(/^4\.14\./);
    expect(v4.scope.coverage.applicable).toEqual(
      expect.arrayContaining(["image-alt", "r11y-reflow", "r11y-keyboard"]),
    );
    expect(v4.scope.coverage.ran).not.toContain("region");
    // No video on the shop: the caption rule found nothing to examine, so 1.2.2 is not tested.
    expect(row("1.2.2").result).toBe("not-tested");

    const v3 = JSON.parse(read("conformance-en301549-v3.json"));
    expect(v3.rows).toHaveLength(50);
    expect(v3.outside.map((i: { ruleId: string }) => i.ruleId)).toContain("target-size");

    const register = JSON.parse(read("register.json"));
    expect(register.issues).toHaveLength(27);
    const alt = register.issues.find(
      (i: { ruleId: string; source: string | null }) =>
        i.ruleId === "image-alt" && i.source === "index.html:28:5",
    );
    expect(alt.en301549).toEqual({ "V4.1.1": "9.1.1.1", "V3.2.1": "9.1.1.1" });

    for (const file of [
      "register.md",
      "conformance-wcag22.md",
      "conformance-en301549-v4.html",
      "index.html",
    ]) {
      const text = read(file);
      expect(text).toMatch(/not a conformance claim/);
      expect(text).not.toMatch(/harmoni[sz]ed|presumption of conformity/i);
      // "compliant" only in the sentence saying the tool never says it.
      expect(
        text.replace(/never marks a criterion as supported, passed or compliant/g, ""),
      ).not.toMatch(/\bcompliant\b/i);
    }
  });

  it("3. the HTML reports pass remedia11y's own scan", async () => {
    const reports = await serveStatic(join(dir, "remedia11y-report"));
    try {
      const self = await cli(["scan", reports.url, "--db", "self.db", "-q"]);
      expect(self.out).toMatch(/Scanned [5-9] pages in \d+ states .* complete/);
      expect(self.out).toContain("Issues: 0 ");
      expect(self.code).toBe(0);
    } finally {
      await reports.close();
    }
  }, 300_000);

  it("4. explains what is missing", async () => {
    const none = await cli(["report", "--db", "missing.db"]);
    expect(none.code).toBe(3);
    expect(none.err).toContain('run "remedia11y scan" first');
    const bad = await cli(["report", "--standard", "wcag30"]);
    expect(bad.code).toBe(3);
    expect(bad.err).toContain("unknown standard wcag30");
  });
});
