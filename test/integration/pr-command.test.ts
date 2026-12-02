/**
 * remedia11y pr end to end with a hand-made bundle: a throwaway repo, a bare "origin", and the
 * fake GitHub API. Nothing leaves this machine.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PNG } from "pngjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BundleMeta } from "../../src/fix/bundle.ts";
import { unifiedDiff } from "../../src/fix/edits.ts";
import { type FakeGitHub, fakeGitHub, TOKEN } from "../helpers/fake-github.ts";

const CLI = resolve("src/cli.ts");
const CSS = ".promo { color: #999; }\n";
let top: string;
let work: string;
let bare: string;
let gh: FakeGitHub;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] })
    .toString()
    .trim();

function png(fill: number): Buffer {
  const out = new PNG({ width: 40, height: 20 });
  out.data.fill(fill);
  return PNG.sync.write(out);
}

function bundle(name: string, fingerprint: string, images: boolean): void {
  const dir = join(work, ".remedia11y", "fixes", name);
  mkdirSync(dir, { recursive: true });
  const meta: BundleMeta = {
    version: 1,
    fingerprint,
    ruleId: "color-contrast",
    help: "Elements must meet minimum color contrast ratio thresholds",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.14/color-contrast",
    impact: "serious",
    wcag: ["1.4.3"],
    level: "AA",
    bestPractice: false,
    codemod: "contrast-color",
    description: "Text colour #999 → #767676",
    root: work,
    files: ["style.css"],
    source: "style.css:1",
    pages: ["/"],
    pageCount: 1,
    occurrences: 1,
    target: ".promo",
    html: '<p class="promo">',
    shown: images ? { page: "/", state: "default" } : null,
    images,
    checked: 3,
    notes: [],
    draft: null,
  };
  writeFileSync(join(dir, "meta.json"), JSON.stringify(meta));
  writeFileSync(
    join(dir, "fix.patch"),
    unifiedDiff("style.css", CSS, CSS.replace("#999", "#767676")),
  );
  if (images) {
    writeFileSync(join(dir, "before.png"), png(0));
    writeFileSync(join(dir, "after.png"), png(255));
  }
}

function cli(args: string[], env: Record<string, string> = {}) {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: work,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        GITHUB_TOKEN: "",
        GH_TOKEN: "",
        GITHUB_REPOSITORY: "",
        GITHUB_ACTIONS: "",
        ...env,
      },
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
  GITHUB_REPOSITORY: "acme/shop",
});

beforeEach(async () => {
  top = mkdtempSync(join(tmpdir(), "r11y-pr-"));
  bare = join(top, "origin.git");
  work = join(top, "work");
  git(top, "init", "-q", "--bare", "-b", "main", bare);
  git(top, "clone", "-q", bare, work);
  git(work, "config", "user.name", "Test");
  git(work, "config", "user.email", "test@example.invalid");
  writeFileSync(join(work, "style.css"), CSS);
  writeFileSync(join(work, ".gitignore"), ".remedia11y/\n");
  git(work, "add", ".");
  git(work, "commit", "-qm", "site");
  git(work, "push", "-q", "origin", "HEAD:main");
  gh = await fakeGitHub("acme", "shop");
});
afterEach(() => gh.close());

const branches = () =>
  git(bare, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").sort();

describe("remedia11y pr", () => {
  it("dry run: checks the fix applies, pushes and sends nothing", async () => {
    bundle("01-color-contrast", "fp-one", true);
    const run = await cli(["pr", "-q"], github());
    expect(run.code, run.err).toBe(0);
    expect(run.out).toMatch(
      /would open\s+01-color-contrast\s+remedia11y\/color-contrast-[0-9a-f]{8}/,
    );
    expect(run.out).toContain("Nothing was pushed");
    expect(branches()).toEqual(["main"]);
    expect(gh.requests).toEqual([]);
  });

  it("--push: one branch and PR per fix, pictures on the evidence branch, reruns change nothing", async () => {
    bundle("01-color-contrast", "fp-one", true);
    const first = await cli(["pr", "--push", "-q"], github());
    expect(first.code, first.err + first.out).toBe(0);
    expect(first.out).toMatch(/opened\s+01-color-contrast/);
    const branch = /remedia11y\/color-contrast-[0-9a-f]{8}/.exec(first.out)?.[0] as string;
    expect(branches()).toEqual(["main", branch, "remedia11y/evidence"].sort());
    expect(git(bare, "show", `${branch}:style.css`)).toContain("#767676");
    expect(git(bare, "rev-list", "--count", `main..${branch}`)).toBe("1");

    const [pr] = gh.pulls;
    expect(pr).toMatchObject({
      head: branch,
      base: "main",
      labels: ["accessibility", "remedia11y"],
    });
    const evidence = git(bare, "rev-parse", "remedia11y/evidence");
    const id = branch.slice(-8);
    expect(pr?.body).toContain(
      `![before](https://github.com/acme/shop/blob/${evidence}/${id}/before.png?raw=true)`,
    );
    expect(git(bare, "ls-tree", "-r", "--name-only", evidence).split("\n")).toEqual([
      `${id}/after.png`,
      `${id}/before.png`,
    ]);
    // The user's checkout is untouched.
    expect(git(work, "status", "--porcelain")).toBe("");
    expect(git(work, "branch", "--format=%(refname:short)")).toBe("main");

    const again = await cli(["pr", "--push", "-q"], github());
    expect(again.code).toBe(0);
    expect(again.out).toMatch(/unchanged\s+01-color-contrast/);
    expect(gh.pulls).toHaveLength(1);
    expect(git(bare, "rev-parse", "remedia11y/evidence")).toBe(evidence);
  });

  it("does not reopen a closed PR, nor touch a branch someone else changed", async () => {
    bundle("01-color-contrast", "fp-one", false);
    await cli(["pr", "--push", "-q"], github());
    (gh.pulls[0] as { state: string }).state = "closed";
    const closed = await cli(["pr", "--push", "-q"], github());
    expect(closed.code).toBe(1);
    expect(closed.out).toMatch(/skipped[\s\S]*was closed .*not reopening/);

    // A reviewer adds a commit to the branch of an open PR.
    (gh.pulls[0] as { state: string }).state = "open";
    const branch = gh.pulls[0]?.head as string;
    git(work, "fetch", "-q", "origin", branch);
    git(work, "checkout", "-q", "FETCH_HEAD");
    writeFileSync(join(work, "style.css"), ".promo { color: #595959; }\n");
    git(work, "commit", "-qam", "reviewer: darker");
    git(work, "push", "-q", "origin", `HEAD:refs/heads/${branch}`);
    const tip = git(bare, "rev-parse", branch);
    git(work, "checkout", "-q", "main");
    const edited = await cli(["pr", "--push", "-q"], github());
    expect(edited.code).toBe(1);
    expect(edited.out).toContain("has commits remedia11y did not make; left alone");
    expect(git(bare, "rev-parse", branch)).toBe(tip);
  });

  it("a PR a person edited, or a commit a person amended, is left alone (review #6, #7)", async () => {
    bundle("01-color-contrast", "fp-one", false);
    await cli(["pr", "--push", "-q"], github());
    const pr = gh.pulls[0] as (typeof gh.pulls)[number];

    // A reviewer rewrites part of the description.
    const original = pr.body;
    pr.body = `${original}\nReviewer: the brand team approved #767676.`;
    const edited = await cli(["pr", "--push", "-q"], github());
    expect(edited.code).toBe(1);
    expect(edited.out).toContain("a person edited the pull request's title or text; left alone");
    expect(pr.body).toContain("Reviewer: the brand team approved");
    pr.body = original;

    // A reviewer amends the commit (the trailer stays) and force-pushes.
    git(work, "fetch", "-q", "origin", pr.head);
    git(work, "checkout", "-q", "FETCH_HEAD");
    writeFileSync(join(work, "style.css"), ".promo { color: #595959; }\n");
    git(work, "commit", "-q", "--amend", "-a", "--no-edit");
    git(work, "push", "-q", "--force", "origin", `HEAD:refs/heads/${pr.head}`);
    git(work, "checkout", "-q", "main");
    const amended = git(bare, "rev-parse", pr.head);
    const again = await cli(["pr", "--push", "-q"], github());
    expect(again.code).toBe(1);
    expect(again.out).toContain("has commits remedia11y did not make; left alone");
    expect(git(bare, "rev-parse", pr.head)).toBe(amended);
  });

  it("a fix that no longer applies to the base is reported, others go ahead", async () => {
    bundle("01-color-contrast", "fp-one", false);
    // The base moved on: the line the second fix edits is gone.
    writeFileSync(join(work, "style.css"), ".promo { color: #333; }\n");
    git(work, "commit", "-qam", "restyle");
    git(work, "push", "-q", "origin", "HEAD:main");
    const run = await cli(["pr", "--push", "-q"], github());
    expect(run.code).toBe(1);
    expect(run.out).toContain("does not apply to the base branch");
    expect(gh.pulls).toHaveLength(0);
  });

  it("explains what is missing", async () => {
    const none = await cli(["pr", "-q"]);
    expect(none.code).toBe(3);
    expect(none.err).toContain('run "remedia11y fix" first');
    bundle("01-color-contrast", "fp-one", false);
    const noToken = await cli(["pr", "--push", "-q"], { GITHUB_REPOSITORY: "acme/shop" });
    expect(noToken.code).toBe(3);
    expect(noToken.err).toContain("no GitHub token");
    const local = await cli(["pr", "--push", "-q"], { GITHUB_TOKEN: TOKEN });
    expect(local.code).toBe(3);
    expect(local.err).toContain("is not a GitHub repository");
    // A GitLab remote never gets the GitHub token (review #1).
    git(work, "remote", "set-url", "origin", "https://gitlab.com/acme/shop.git");
    const gitlab = await cli(["pr", "--push", "-q"], { GH_TOKEN: TOKEN });
    expect(gitlab.code).toBe(3);
    expect(gitlab.err).toContain(
      "not a GitHub repository (gitlab.com; for GitHub Enterprise set R11Y_GITHUB_HOST)",
    );
    git(work, "remote", "set-url", "origin", bare);
  });
});
