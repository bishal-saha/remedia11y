/**
 * The git side of remedia11y pr against a local bare repository: nothing leaves this machine.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { unifiedDiff } from "../../src/fix/edits.ts";
import {
  assertOurBranch,
  commitEvidence,
  commitPatch,
  defaultBranch,
  fetchBranch,
  GitError,
  isOurs,
  parseRemote,
  pushBranch,
  repoRoot,
  sameCommit,
} from "../../src/pr/git.ts";

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] })
    .toString()
    .trim();

let top: string;
let bare: string;
let work: string;
let base: string;

const CSS = ".promo { color: #999; }\n.buy { color: red; }\n";
const patch = (dir = "") =>
  unifiedDiff(`${dir}style.css`.replace(/^web\//, ""), CSS, CSS.replace("#999", "#767676"));

beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), "r11y-git-"));
  bare = join(top, "remote.git");
  work = join(top, "work");
  run(top, "init", "-q", "--bare", "-b", "main", bare);
  run(top, "clone", "-q", bare, work);
  run(work, "config", "user.name", "Test");
  run(work, "config", "user.email", "test@example.invalid");
  writeFileSync(join(work, "style.css"), CSS);
  mkdirSync(join(work, "web"));
  writeFileSync(join(work, "web", "style.css"), CSS);
  run(work, "add", ".");
  run(work, "commit", "-qm", "site");
  run(work, "push", "-q", "origin", "HEAD:main");
  base = run(work, "rev-parse", "HEAD");
});

describe("remote facts", () => {
  it("reads the default branch and tips of remote branches", () => {
    expect(repoRoot(join(work, "web"))).toBe(work);
    expect(defaultBranch(work, "origin")).toBe("main");
    expect(fetchBranch(work, "origin", "main")).toBe(base);
    expect(fetchBranch(work, "origin", "remedia11y/none")).toBeNull();
  });

  it("parses GitHub remotes in every usual form", () => {
    const ref = { host: "github.com", owner: "acme", repo: "shop.web" };
    expect(parseRemote("https://github.com/acme/shop.web.git")).toEqual(ref);
    expect(parseRemote("https://x-access-token:abc@github.com/acme/shop.web")).toEqual(ref);
    expect(parseRemote("git@github.com:acme/shop.web.git")).toEqual(ref);
    expect(parseRemote("ssh://git@github.com/acme/shop.web.git")).toEqual(ref);
    expect(parseRemote("https://ghe.corp.example/acme/shop.web.git")?.host).toBe(
      "ghe.corp.example",
    );
    expect(parseRemote("/srv/git/shop.git")).toBeNull();
  });

  it("only ever pushes remedia11y's own branches", () => {
    expect(() => assertOurBranch("main")).toThrow(GitError);
    expect(() => assertOurBranch("remedia11y/../main")).toThrow(GitError);
    expect(() => assertOurBranch("remedia11y/-x --force")).toThrow(GitError);
    expect(() => assertOurBranch("remedia11y/color-contrast-0a1b2c3d")).not.toThrow();
  });
});

describe("commitPatch + pushBranch", () => {
  it("commits a fix on the base in a throwaway worktree and pushes it as its own branch", () => {
    // The user's checkout has unrelated, uncommitted work: it must survive untouched.
    writeFileSync(join(work, "notes.txt"), "mine");
    const status = run(work, "status", "--porcelain");
    const made = commitPatch({
      root: work,
      baseSha: base,
      patch: patch(),
      directory: "",
      message: "a11y: contrast",
      fingerprint: "fp1",
    });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(run(work, "status", "--porcelain")).toBe(status);
    expect(run(work, "worktree", "list").split("\n")).toHaveLength(1);
    expect(run(work, "rev-parse", "HEAD")).toBe(base);

    pushBranch(work, "origin", "remedia11y/color-contrast-1", made.sha, null);
    expect(run(bare, "rev-parse", "remedia11y/color-contrast-1")).toBe(made.sha);
    expect(run(bare, "show", `${made.sha}:style.css`)).toContain("#767676");
    expect(run(bare, "log", "-1", "--format=%B", made.sha)).toContain(
      "Remedia11y-Fingerprint: fp1",
    );
    expect(isOurs(work, made.sha, base, "fp1")).toBe(true);
    expect(isOurs(work, made.sha, base, "other")).toBe(false);
  });

  it("applies a patch of a project in a subfolder", () => {
    const made = commitPatch({
      root: work,
      baseSha: base,
      patch: patch(),
      directory: "web",
      message: "a11y",
      fingerprint: "fp2",
    });
    expect(made.ok && run(work, "show", `${made.sha}:web/style.css`)).toContain("#767676");
    expect(made.ok && run(work, "show", `${made.sha}:style.css`)).toContain("#999");
  });

  it("reports a fix that does not apply to the base, and leaves nothing behind", () => {
    const made = commitPatch({
      root: work,
      baseSha: base,
      patch: unifiedDiff("style.css", "other text\n", "changed\n"),
      directory: "",
      message: "a11y",
      fingerprint: "fp3",
    });
    expect(made.ok).toBe(false);
    expect(!made.ok && made.reason).toMatch(/does not apply to the base branch/);
    expect(run(work, "worktree", "list").split("\n")).toHaveLength(1);
  });

  it("the lease stops a push over a branch that moved meanwhile", () => {
    const one = commitPatch({
      root: work,
      baseSha: base,
      patch: patch(),
      directory: "",
      message: "a",
      fingerprint: "fp",
    });
    const two = commitPatch({
      root: work,
      baseSha: base,
      patch: patch(),
      directory: "",
      message: "b",
      fingerprint: "fp",
    });
    if (!one.ok || !two.ok) throw new Error("not made");
    pushBranch(work, "origin", "remedia11y/x", one.sha, null);
    // Expecting the branch not to exist: refused.
    expect(() => pushBranch(work, "origin", "remedia11y/x", two.sha, null)).toThrow(GitError);
    // Expecting the tip we saw: allowed.
    pushBranch(work, "origin", "remedia11y/x", two.sha, one.sha);
    expect(run(bare, "rev-parse", "remedia11y/x")).toBe(two.sha);
    expect(sameCommit(work, one.sha, two.sha)).toBe(true);
  });

  it("a branch someone added a commit to is not ours any more", () => {
    const made = commitPatch({
      root: work,
      baseSha: base,
      patch: patch(),
      directory: "",
      message: "a",
      fingerprint: "fp",
    });
    if (!made.ok) throw new Error("not made");
    run(work, "checkout", "-q", made.sha);
    writeFileSync(
      join(work, "style.css"),
      `${readFileSync(join(work, "style.css"), "utf8")}/* reviewer */\n`,
    );
    run(work, "commit", "-qam", "reviewer tweak");
    const tip = run(work, "rev-parse", "HEAD");
    expect(isOurs(work, tip, base, "fp")).toBe(false);
  });
});

describe("commitEvidence", () => {
  it("adds pictures on an orphan branch, keeping the earlier ones", () => {
    const first = commitEvidence(
      work,
      null,
      new Map([["aaaa1111/before.png", Buffer.from("png1")]]),
      "evidence",
    );
    const second = commitEvidence(
      work,
      first,
      new Map([["bbbb2222/after.png", Buffer.from("png2")]]),
      "evidence",
    );
    expect(run(work, "ls-tree", "-r", "--name-only", second).split("\n")).toEqual([
      "aaaa1111/before.png",
      "bbbb2222/after.png",
    ]);
    expect(run(work, "rev-list", "--count", second)).toBe("2");
    // The same pictures again: no new commit.
    expect(
      commitEvidence(work, second, new Map([["bbbb2222/after.png", Buffer.from("png2")]]), "e"),
    ).toBe(second);
    expect(() => commitEvidence(work, null, new Map([["../x.png", Buffer.from("")]]), "e")).toThrow(
      /bad evidence path/,
    );
    // The user's index is untouched.
    expect(run(work, "status", "--porcelain")).toBe("");
  });
});
