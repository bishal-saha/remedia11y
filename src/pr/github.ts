/**
 * Finding the GitHub repository, the token and the pull request a command should talk to, from
 * the environment GitHub Actions sets (GITHUB_REPOSITORY, GITHUB_EVENT_PATH, GITHUB_API_URL,
 * GITHUB_TOKEN) or, locally, from the git remote and GH_TOKEN.
 */
import { readFileSync } from "node:fs";
import { apiBase, GitHubForge, tokenFromEnv } from "./forge.ts";
import { parseRemote, type RepoRef, remoteUrl, repoRoot } from "./git.ts";

export class GitHubSetupError extends Error {
  override name = "GitHubSetupError";
}

/**
 * Hosts we may send a GitHub token to: github.com, the Actions server (GITHUB_SERVER_URL), and a
 * GitHub Enterprise host named in R11Y_GITHUB_HOST. Never a host just because a git remote names
 * it: a GitLab or Bitbucket remote must not receive your GitHub token.
 */
export function githubHosts(env = process.env): Set<string> {
  const hosts = new Set(["github.com"]);
  for (const value of [env.GITHUB_SERVER_URL, env.R11Y_GITHUB_HOST]) {
    const raw = value?.trim();
    if (!raw) continue;
    try {
      hosts.add(new URL(raw.includes("://") ? raw : `https://${raw}`).host.toLowerCase());
    } catch {
      // ignore a malformed value
    }
  }
  return hosts;
}

/**
 * owner/repo from GITHUB_REPOSITORY (Actions, for the default remote) or the git remote. An
 * explicit other remote (--remote fork) always wins.
 */
export function findRepo(cwd: string, remote: string, env = process.env): RepoRef {
  const fromEnv = env.GITHUB_REPOSITORY?.trim();
  if (remote === "origin" && fromEnv && /^[\w.-]+\/[\w.-]+$/.test(fromEnv)) {
    const [owner, repo] = fromEnv.split("/") as [string, string];
    const host = env.GITHUB_SERVER_URL ? new URL(env.GITHUB_SERVER_URL).host : "github.com";
    return { host, owner, repo };
  }
  let url: string;
  try {
    url = remoteUrl(repoRoot(cwd), remote);
  } catch (error) {
    throw new GitHubSetupError(`no git remote "${remote}": ${(error as Error).message}`);
  }
  const ref = parseRemote(url);
  if (ref === null || !githubHosts(env).has(ref.host.toLowerCase())) {
    throw new GitHubSetupError(
      `the remote "${remote}" is not a GitHub repository${ref === null ? "" : ` (${ref.host}; for GitHub Enterprise set R11Y_GITHUB_HOST)`}`,
    );
  }
  return ref;
}

export function makeForge(repo: RepoRef, env = process.env): GitHubForge {
  const token = tokenFromEnv(env);
  if (token === null) {
    throw new GitHubSetupError(
      "no GitHub token: set GITHUB_TOKEN (in Actions, from secrets.GITHUB_TOKEN) or GH_TOKEN",
    );
  }
  return new GitHubForge({ repo, token, apiUrl: apiBase(repo, env) });
}

/** The pull request this workflow run is for, from the event payload; null outside a PR. */
export function prNumberFromEvent(env = process.env): number | null {
  const path = env.GITHUB_EVENT_PATH;
  if (path === undefined || path === "") return null;
  try {
    const event = JSON.parse(readFileSync(path, "utf8")) as {
      pull_request?: { number?: unknown };
      number?: unknown;
    };
    const n = event.pull_request?.number ?? null;
    return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}
