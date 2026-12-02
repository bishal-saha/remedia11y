/**
 * Phase 6 acceptance on the Kestrel demo, in a throwaway git repo with a bare "origin" and the
 * fake GitHub API (nothing leaves this machine):
 *   baseline → ci passes → fix → pr (dry run) → pr --push: one PR per verified fix with its
 *   evidence → merging a PR makes its baseline entry stale (ci fails) → --update-baseline → pass.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseBaseline } from "../../src/ci/baseline.ts";
import { readBundles } from "../../src/fix/bundle.ts";
import { type FakeGitHub, fakeGitHub, TOKEN } from "../helpers/fake-github.ts";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

const CLI = resolve("src/cli.ts");
let top: string;
let work: string;
let bare: string;
let server: StaticServer;
let gh: FakeGitHub;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] })
    .toString()
    .trim();

function cli(args: string[], env: Record<string, string> = {}) {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: work,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GITHUB_STEP_SUMMARY: "", GITHUB_ACTIONS: "", ...env },
    });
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

const github = () => ({
  GITHUB_TOKEN: TOKEN,
  GITHUB_API_URL: gh.url,
  GITHUB_REPOSITORY: "kestrel/shop",
});

beforeAll(async () => {
  top = mkdtempSync(join(tmpdir(), "r11y-accept-"));
  bare = join(top, "origin.git");
  work = join(top, "shop");
  git(top, "init", "-q", "--bare", "-b", "main", bare);
  git(top, "clone", "-q", bare, work);
  cpSync("demo/kestrel-shop", work, { recursive: true });
  git(work, "config", "user.name", "Kestrel Dev");
  git(work, "config", "user.email", "dev@kestrel.invalid");
  writeFileSync(join(work, ".gitignore"), ".remedia11y/\n");
  server = await serveStatic(work);
  gh = await fakeGitHub("kestrel", "shop");
  git(work, "add", ".");
  git(work, "commit", "-qm", "Kestrel shop");
  git(work, "push", "-q", "origin", "HEAD:main");
}, 60_000);
afterAll(async () => {
  await server.close();
  await gh.close();
});

describe("phase 6 acceptance: CI baseline and pull requests on Kestrel", () => {
  it("1. a committed baseline makes CI pass while nothing changes", async () => {
    const made = await cli(["baseline", server.url, "-q"]);
    expect(made.code, made.err).toBe(0);
    git(work, "add", "remedia11y.baseline.json");
    git(work, "commit", "-qm", "accessibility baseline");
    git(work, "push", "-q", "origin", "HEAD:main");
    const ci = await cli(["ci", server.url, "-q"]);
    expect(ci.code, ci.out).toBe(0);
    expect(ci.out).toMatch(/No new accessibility issues \(\d+ known in the baseline\)/);
  }, 180_000);

  it("2. fix writes evidence bundles; pr checks them without pushing", async () => {
    const fix = await cli(["fix", server.url, "--rule", "color-contrast", "html-has-lang", "-q"]);
    expect(fix.code, fix.err).toBe(0);
    const bundles = readBundles(join(work, ".remedia11y", "fixes"));
    expect(bundles.map((b) => b.meta.ruleId)).toEqual([
      "color-contrast",
      "color-contrast",
      "html-has-lang",
    ]);
    const dry = await cli(["pr", "-q"]);
    expect(dry.code, dry.err).toBe(0);
    expect(dry.out.match(/would open/g)).toHaveLength(3);
    expect(git(bare, "for-each-ref", "--format=%(refname:short)", "refs/heads")).toBe("main");
  }, 600_000);

  it("3. pr --push opens one PR per fix, with pictures and what to check", async () => {
    const run = await cli(["pr", "--push", "-q"], github());
    expect(run.code, run.err + run.out).toBe(0);
    expect(gh.pulls).toHaveLength(3);
    const contrast = gh.pulls.filter((p) => p.title.includes("color contrast"));
    expect(contrast).toHaveLength(2);
    for (const pr of contrast) {
      expect(pr.body).toMatch(
        /!\[before\]\(https:\/\/github\.com\/kestrel\/shop\/blob\/[0-9a-f]{40}\//,
      );
      expect(pr.body).toContain("The new colour still fits the design");
      expect(pr.labels).toEqual(["accessibility", "remedia11y"]);
    }
    const lang = gh.pulls.find((p) => p.title.includes("lang")) as (typeof gh.pulls)[number];
    expect(lang.body).toContain("No before/after pictures: the change does not show");
    expect(lang.body).toContain("The language is right");
    // Each branch is one commit on main that changes only what its fix changes.
    for (const pr of gh.pulls) {
      expect(git(bare, "rev-list", "--count", `main..${pr.head}`)).toBe("1");
      const files = git(bare, "diff", "--name-only", `main...${pr.head}`).split("\n");
      expect(files.length).toBe(1);
    }
    expect(git(bare, "diff", `main...${lang.head}`)).toContain('+<html lang="en">');
    // The user's checkout did not move.
    expect(git(work, "status", "--porcelain")).toBe("");
  }, 120_000);

  it("4. merging a PR makes its baseline entry stale until the baseline is updated", async () => {
    const lang = gh.pulls.find((p) => p.title.includes("lang")) as (typeof gh.pulls)[number];
    git(work, "fetch", "-q", "origin", lang.head);
    git(work, "merge", "-q", "--ff-only", "FETCH_HEAD");
    const before = parseBaseline(readFileSync(join(work, "remedia11y.baseline.json"), "utf8"));
    expect(before.entries.some((e) => e.ruleId === "html-has-lang")).toBe(true);

    const stale = await cli(["ci", server.url, "-q"]);
    expect(stale.code).toBe(1);
    expect(stale.out).toContain("Failed: 1 stale baseline entry.");
    expect(stale.out).toMatch(/Stale baseline entries[^\n]*\n\s+html-has-lang/);

    const update = await cli(["ci", server.url, "--update-baseline", "-q"]);
    expect(update.code).toBe(0);
    const after = parseBaseline(readFileSync(join(work, "remedia11y.baseline.json"), "utf8"));
    expect(after.entries.some((e) => e.ruleId === "html-has-lang")).toBe(false);
    expect(after.entries).toHaveLength(before.entries.length - 1);
    expect((await cli(["ci", server.url, "-q"])).code).toBe(0);
  }, 240_000);
});
