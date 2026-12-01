import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Run the real CLI with Node (Node 24 runs the TypeScript source directly). */
function cli(...args: string[]) {
  const run = spawnSync(process.execPath, ["src/cli.ts", ...args], { encoding: "utf8" });
  return { code: run.status, out: run.stdout, err: run.stderr };
}

describe("remedia11y CLI", { timeout: 20_000 }, () => {
  it("prints its version", () => {
    expect(cli("--version")).toMatchObject({ code: 0, out: "0.1.0\n" });
  });

  it("lists the commands in --help", () => {
    const { code, out } = cli("--help");
    expect(code).toBe(0);
    expect(out).toContain("scan [options] [url]");
    expect(out).toContain("issues [options]");
  });

  it("exits 3 with every config problem listed", () => {
    const dir = mkdtempSync(join(tmpdir(), "r11y-"));
    const config = join(dir, "c.json");
    writeFileSync(config, JSON.stringify({ url: "ftp://x", maxPages: 0 }));
    const { code, err } = cli("scan", "--config", config, "--no-store");
    expect(code).toBe(3);
    expect(err).toContain("url:");
    expect(err).toContain("maxPages:");
  });

  it("exits 3 for an unknown option", () => {
    expect(cli("scan", "--max-pagez", "2").code).toBe(3);
  });

  it("explains a missing register", () => {
    const { code, err } = cli("issues", "--db", join(tmpdir(), "nope", "register.db"));
    expect(code).toBe(3);
    expect(err).toContain('run "remedia11y scan" first');
  });
});
