import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

let server: StaticServer;
beforeAll(async () => {
  server = await serveStatic("demo/kestrel-shop");
});
afterAll(() => server.close());

/** Async spawn: the static server lives in this process and must keep answering. */
function cli(...args: string[]): Promise<{ code: number | null; out: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, ["src/cli.ts", ...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.on("close", (code) => done({ code, out }));
  });
}

describe("remedia11y scan", () => {
  it("scans, stores, reports, and lists the register", async () => {
    const dir = mkdtempSync(join(tmpdir(), "r11y-"));
    const db = join(dir, "register.db");
    const json = join(dir, "result.json");
    const scan = await cli(
      "scan",
      server.url,
      "--max-depth",
      "0",
      "--no-auto-states",
      "--db",
      db,
      "--json",
      json,
      "-q",
    );
    expect(scan.code).toBe(1);
    expect(scan.out).toContain("Issues: 3 (critical 1, serious 2) · new 3 · reopened 0 · gone 0");
    const result = JSON.parse(readFileSync(json, "utf8"));
    expect(result.issues.map((i: { ruleId: string }) => i.ruleId).sort()).toEqual([
      "color-contrast",
      "image-alt",
      "link-name",
    ]);

    const issues = await cli("issues", "--db", db);
    expect(issues.code).toBe(0);
    expect(issues.out).toContain("3 issues");
    const csv = await cli("issues", "--db", db, "--csv");
    expect(csv.out.split("\n")).toHaveLength(5);
  });

  it("exits 2 when the scan is incomplete", async () => {
    const scan = await cli("scan", `${server.url}missing.html`, "--no-store", "-q");
    expect(scan.code).toBe(2);
    expect(scan.out).toContain("Page error:");
  });
});
