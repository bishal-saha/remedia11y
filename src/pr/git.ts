/**
 * The git side of `remedia11y pr`. Never touches the user's checkout: each fix is committed in a
 * temporary worktree on top of the remote's base branch, then pushed as its own branch.
 *
 * Safety rules:
 * - git runs without a shell (execFile); data never becomes an option (branch names are checked,
 *   paths go after "--" or in files);
 * - only branches under `remedia11y/` are ever pushed, always with --force-with-lease against the
 *   tip we just read, so a push can never overwrite something we have not seen;
 * - a remedia11y branch that someone else has added commits to is left alone (a reviewer may be
 *   editing the words).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BRANCH_PREFIX = "remedia11y/";
export const EVIDENCE_BRANCH = "remedia11y/evidence";
export const TRAILER = "Remedia11y-Fingerprint";

export class GitError extends Error {
  override name = "GitError";
}

export interface GitOptions {
  cwd: string;
  input?: string | Buffer;
  env?: Record<string, string>;
}

export function git(args: readonly string[], options: GitOptions): string {
  try {
    return execFileSync("git", [...args], {
      cwd: options.cwd,
      input: options.input,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...options.env },
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    }).toString("utf8");
  } catch (error) {
    const stderr = (error as { stderr?: Buffer }).stderr?.toString("utf8").trim() ?? "";
    throw new GitError(`git ${args[0]} failed: ${stderr || String(error)}`);
  }
}

/** A branch name we are allowed to push: our prefix, plain characters, no "..". */
export function assertOurBranch(branch: string): void {
  if (
    !branch.startsWith(BRANCH_PREFIX) ||
    !/^[a-z0-9/_-]+$/.test(branch) ||
    branch.includes("//") ||
    branch.endsWith("/")
  ) {
    throw new GitError(`refusing to push a branch remedia11y does not own: ${branch}`);
  }
}

export function repoRoot(dir: string): string {
  return git(["rev-parse", "--show-toplevel"], { cwd: dir }).trim();
}

export function remoteUrl(root: string, remote: string): string {
  return git(["remote", "get-url", "--", remote], { cwd: root }).trim();
}

export interface RepoRef {
  host: string;
  owner: string;
  repo: string;
}

/** github.com (or a GitHub Enterprise host) owner/repo from an https or ssh remote URL. */
export function parseRemote(url: string): RepoRef | null {
  const patterns = [
    /^https?:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/,
    /^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/,
    /^(?:[^@/]+@)?([^/:]+):([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(url);
    if (match)
      return { host: match[1] as string, owner: match[2] as string, repo: match[3] as string };
  }
  return null;
}

/** The remote's default branch ("main"), from its HEAD symref. */
export function defaultBranch(root: string, remote: string): string {
  const out = git(["ls-remote", "--symref", "--", remote, "HEAD"], { cwd: root });
  const match = /^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(out);
  if (!match) throw new GitError(`could not read the default branch of ${remote}`);
  return match[1] as string;
}

/** Tip of a remote branch, or null when it does not exist. Fetches it into the object store. */
export function fetchBranch(root: string, remote: string, branch: string): string | null {
  const listed = git(["ls-remote", "--heads", "--", remote, `refs/heads/${branch}`], {
    cwd: root,
  }).trim();
  if (listed === "") return null;
  git(["fetch", "--quiet", "--no-tags", "--", remote, `refs/heads/${branch}`], { cwd: root });
  return git(["rev-parse", "FETCH_HEAD^{commit}"], { cwd: root }).trim();
}

/** Commit identity: the user's, or GitHub's Actions bot inside an Action. */
function identity(root: string): string[] {
  const has = (key: string) => {
    try {
      return git(["config", "--get", key], { cwd: root }).trim() !== "";
    } catch {
      return false;
    }
  };
  if (has("user.name") && has("user.email")) return [];
  if (process.env.GITHUB_ACTIONS === "true") {
    return [
      "-c",
      "user.name=github-actions[bot]",
      "-c",
      "user.email=41898282+github-actions[bot]@users.noreply.github.com",
    ];
  }
  throw new GitError('set your git identity first: git config user.name "…" and user.email "…"');
}

export type Prepared = { ok: true; sha: string } | { ok: false; reason: string };

/**
 * Commit `patch` on top of `baseSha` in a throwaway worktree. `directory` is the project root
 * relative to the repository root ("" when they are the same). The user's checkout, index and
 * branches are untouched; only the new commit object is left in the repository.
 */
export function commitPatch(options: {
  root: string;
  baseSha: string;
  patch: string;
  directory: string;
  message: string;
  fingerprint: string;
  /** false: only check that the patch applies (dry run), make no commit. */
  commit?: boolean;
}): Prepared {
  const { root } = options;
  const commit = options.commit ?? true;
  const who = commit ? identity(root) : [];
  const scratch = mkdtempSync(join(tmpdir(), "r11y-pr-"));
  const tree = join(scratch, "tree");
  const patchFile = join(scratch, "fix.patch");
  writeFileSync(patchFile, options.patch);
  git(["worktree", "add", "--quiet", "--detach", tree, options.baseSha], { cwd: root });
  try {
    const dir = options.directory === "" ? [] : [`--directory=${options.directory}`];
    try {
      git(["apply", "--check", ...dir, patchFile], { cwd: tree });
    } catch (error) {
      return {
        ok: false,
        reason: `the fix does not apply to the base branch (was the scanned code committed and pushed?): ${(error as Error).message}`,
      };
    }
    if (!commit) return { ok: true, sha: "" };
    git(["apply", "--index", ...dir, patchFile], { cwd: tree });
    const message = `${options.message.trimEnd()}\n\n${TRAILER}: ${options.fingerprint}\n`;
    const messageFile = join(scratch, "message");
    writeFileSync(messageFile, message);
    // --no-verify: the temporary worktree has no installed dependencies for hooks; the PR's own
    // checks run on the pushed branch.
    git([...who, "commit", "--quiet", "--no-verify", "--file", messageFile], { cwd: tree });
    return { ok: true, sha: git(["rev-parse", "HEAD"], { cwd: tree }).trim() };
  } finally {
    try {
      git(["worktree", "remove", "--force", tree], { cwd: root });
    } catch {
      // fall through to the plain delete; prune below tidies git's bookkeeping
    }
    rmSync(scratch, { recursive: true, force: true });
    try {
      git(["worktree", "prune"], { cwd: root });
    } catch {
      // nothing to prune
    }
  }
}

/**
 * Is `tip` a branch remedia11y made and nobody changed since: one commit on top of the base's
 * history, carrying our fingerprint trailer?
 */
export function isOurs(root: string, tip: string, baseSha: string, fingerprint: string): boolean {
  let message: string;
  try {
    message = git(["log", "-1", "--format=%B", tip], { cwd: root });
    const parent = git(["rev-parse", `${tip}^`], { cwd: root }).trim();
    // The parent must be part of the base's history (the branch was made from base, maybe older).
    git(["merge-base", "--is-ancestor", parent, baseSha], { cwd: root });
  } catch {
    return false;
  }
  return message.includes(`${TRAILER}: ${fingerprint}`);
}

/** Two commits with the same content (tree) and the same parent: nothing to push. */
export function sameCommit(root: string, a: string, b: string): boolean {
  const show = (sha: string) => git(["rev-parse", `${sha}^{tree}`, `${sha}^`], { cwd: root });
  try {
    return show(a) === show(b);
  } catch {
    return false;
  }
}

/** Push `sha` to `branch`, only if the remote branch is still at `expected` (null: must not exist). */
export function pushBranch(
  root: string,
  remote: string,
  branch: string,
  sha: string,
  expected: string | null,
): void {
  assertOurBranch(branch);
  if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new GitError(`not a commit id: ${sha}`);
  const lease = `--force-with-lease=refs/heads/${branch}:${expected ?? ""}`;
  git(["push", "--quiet", "--no-verify", lease, "--", remote, `${sha}:refs/heads/${branch}`], {
    cwd: root,
  });
}

/**
 * Add files to the evidence branch (an orphan branch only holding pictures) as one new commit on
 * top of its current tip, so pictures already linked from older PRs stay where they are.
 * Returns the new commit id (links pin to it).
 */
export function commitEvidence(
  root: string,
  parent: string | null,
  files: ReadonlyMap<string, Buffer>,
  message: string,
): string {
  const scratch = mkdtempSync(join(tmpdir(), "r11y-ev-"));
  const env = { GIT_INDEX_FILE: join(scratch, "index") };
  try {
    if (parent !== null) git(["read-tree", parent], { cwd: root, env });
    for (const [path, data] of files) {
      if (!/^[\w-]+\/[\w-]+\.png$/.test(path)) throw new GitError(`bad evidence path: ${path}`);
      const blob = git(["hash-object", "-w", "--stdin"], { cwd: root, input: data }).trim();
      git(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], { cwd: root, env });
    }
    const tree = git(["write-tree"], { cwd: root, env }).trim();
    // Same pictures as last time: keep the commit, so the links (and the PR texts) stay the same.
    if (parent !== null && git(["rev-parse", `${parent}^{tree}`], { cwd: root }).trim() === tree) {
      return parent;
    }
    const who = identity(root);
    const args = [...who, "commit-tree", tree, ...(parent === null ? [] : ["-p", parent])];
    return git([...args, "-m", message], { cwd: root }).trim();
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
