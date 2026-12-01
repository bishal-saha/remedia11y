/**
 * remedia11y baseline + ci on a copy of the Kestrel demo: a new issue fails, a fixed issue makes
 * its baseline entry stale (fails until removed), an update accepts the scan, --start runs the app.
 */
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseBaseline } from "../../src/ci/baseline.ts";
import { COMMENT_MARKER } from "../../src/ci/report.ts";
import { listening } from "../../src/ci/server.ts";
import { fakeGitHub, TOKEN } from "../helpers/fake-github.ts";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

const CLI = resolve("src/cli.ts");
let dir: string;
let server: StaticServer;

function cli(
  args: string[],
  env: Record<string, string> = {},
): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: dir,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GITHUB_STEP_SUMMARY: "", ...env },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.stderr.on("data", (chunk) => {
      err += chunk;
    });
    child.on("close", (code) => done({ code, out, err }));
  });
}

const INDEX = () => join(dir, "index.html");
const original = () => readFileSync(resolve("demo/kestrel-shop/index.html"), "utf8");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "r11y-ci-"));
  cpSync("demo/kestrel-shop", dir, { recursive: true });
  server = await serveStatic(dir);
  // Only the home page, no automatic states: a fast, deterministic scan.
  writeFileSync(
    join(dir, "remedia11y.config.json"),
    JSON.stringify({ url: server.url, maxDepth: 0, autoStates: false }),
  );
});
afterAll(() => server.close());

describe("remedia11y baseline + ci", () => {
  it("writes a baseline, then passes while nothing changes", async () => {
    const made = await cli(["baseline", "-q"]);
    expect(made.code, made.err).toBe(0);
    expect(made.out).toMatch(/Wrote remedia11y\.baseline\.json: 3 known issues/);
    const baseline = parseBaseline(readFileSync(join(dir, "remedia11y.baseline.json"), "utf8"));
    expect(baseline.entries.map((e) => e.ruleId).sort()).toEqual([
      "color-contrast",
      "image-alt",
      "link-name",
    ]);
    expect(baseline.entries.every((e) => e.places[0]?.page === "/")).toBe(true);

    const again = await cli(["baseline", "-q"]);
    expect(again.code).toBe(3);
    expect(again.err).toMatch(/exists; use "remedia11y ci --update-baseline"/);

    const ci = await cli(["ci", "-q"]);
    expect(ci.code, ci.err).toBe(0);
    expect(ci.out).toContain("No new accessibility issues (3 known in the baseline).");
  });

  it("fails on a new issue and names it, in the log and the job summary", async () => {
    writeFileSync(
      INDEX(),
      original().replace("</main>", '<img src="boot.svg" class="promo-boot"></main>'),
    );
    const summary = join(dir, "summary.md");
    try {
      const ci = await cli(["ci", "-q"], { GITHUB_STEP_SUMMARY: summary });
      expect(ci.code).toBe(1);
      expect(ci.out).toContain("Failed: 1 new issue.");
      expect(ci.out).toMatch(/critical\s+image-alt/);
      expect(ci.out).toContain(".promo-boot");
      const markdown = readFileSync(summary, "utf8");
      expect(markdown.startsWith(COMMENT_MARKER)).toBe(true);
      expect(markdown).toContain("### ❌ remedia11y");
      expect(markdown).toContain("`.promo-boot`");
    } finally {
      writeFileSync(INDEX(), original());
    }
  });

  it("fails on a stale entry until the baseline is updated", async () => {
    writeFileSync(
      INDEX(),
      original().replace('class="hero"', 'class="hero" alt="Hikers on a ridge at dawn"'),
    );
    try {
      const ci = await cli(["ci", "-q"]);
      expect(ci.code).toBe(1);
      expect(ci.out).toContain("Failed: 1 stale baseline entry.");
      expect(ci.out).toMatch(/Stale baseline entries[^\n]*\n\s+image-alt/);

      const update = await cli(["ci", "--update-baseline", "-q"]);
      expect(update.code).toBe(0);
      expect(update.out).toContain("Baseline updated: 0 entries added, 1 entry removed.");
      const after = await cli(["ci", "-q"]);
      expect(after.code).toBe(0);
      expect(after.out).toContain("2 known in the baseline");
    } finally {
      writeFileSync(INDEX(), original());
    }
  });

  it("--start runs the app for the scan and stops it afterwards", async () => {
    const port = 4391;
    expect(await listening(port)).toBe(false);
    const helper = resolve("test/helpers/static-server.ts");
    const ci = await cli([
      "ci",
      `http://127.0.0.1:${port}/`,
      "--start",
      `"${process.execPath}" "${helper}" . ${port}`,
      "-q",
    ]);
    // The hero alt fix was reverted, so the earlier update made image-alt new again.
    expect(ci.code).toBe(1);
    expect(ci.out).toContain("Failed: 1 new issue.");
    expect(await listening(port)).toBe(false);
  });

  it("--comment keeps one report comment on the pull request; a refusal is only a warning", async () => {
    const gh = await fakeGitHub("acme", "shop");
    try {
      const event = join(dir, "event.json");
      writeFileSync(event, JSON.stringify({ pull_request: { number: 5 } }));
      const env = {
        GITHUB_TOKEN: TOKEN,
        GITHUB_API_URL: gh.url,
        GITHUB_REPOSITORY: "acme/shop",
        GITHUB_EVENT_PATH: event,
      };
      gh.login = null; // an Actions token
      const first = await cli(["ci", "--comment", "-q"], env);
      expect(first.code).toBe(1); // image-alt is new again since the update above
      expect(first.err).toContain("comment created on pull request #5");
      const second = await cli(["ci", "--comment", "-q"], env);
      expect(second.err).toContain("comment updated on pull request #5");
      expect(gh.comments).toHaveLength(1);
      expect(gh.comments[0]?.body.startsWith(COMMENT_MARKER)).toBe(true);
      expect(gh.comments[0]?.body).toContain("1 new issue");

      // A fork's pull request: the token may not comment. The check result is unchanged.
      const refused = await cli(["ci", "--comment", "-q"], { ...env, GITHUB_TOKEN: "read-only" });
      expect(refused.code).toBe(1);
      expect(refused.err).toContain("warning: could not comment on the pull request");
      expect(refused.err).not.toContain("read-only");
    } finally {
      await gh.close();
    }
  });

  it("explains a missing baseline and an app that is not running", async () => {
    const missing = await cli(["ci", "--baseline", "nope.json", "-q"]);
    expect(missing.code).toBe(3);
    expect(missing.err).toContain('create one with "remedia11y baseline"');
    const down = await cli(["ci", "http://127.0.0.1:4392/", "-q"]);
    expect(down.code).toBe(3);
    expect(down.err).toMatch(/no page could be scanned/);
  });
});
