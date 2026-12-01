/**
 * Where pull requests live. One implementation, GitHub (github.com or Enterprise) over its REST
 * API with plain fetch; the interface keeps GitLab and others possible later (v1.1).
 *
 * The token comes from the environment and is only ever put in the Authorization header: never
 * in a URL, a log line or an error message.
 */
import type { RepoRef } from "./git.ts";

export interface PullRequest {
  number: number;
  url: string;
  title: string;
  body: string;
  state: "open" | "closed";
}

export interface Forge {
  readonly name: string;
  /** The newest pull request from this branch, open or closed. */
  findPr(branch: string): Promise<PullRequest | null>;
  createPr(pr: { title: string; body: string; head: string; base: string }): Promise<PullRequest>;
  updatePr(number: number, pr: { title: string; body: string }): Promise<void>;
  addLabels(number: number, labels: readonly string[]): Promise<void>;
  /** Create or update the one comment of ours that starts with `marker`. */
  upsertComment(number: number, marker: string, body: string): Promise<"created" | "updated">;
  /** A link to a file at a commit that renders as an image in Markdown. */
  imageUrl(sha: string, path: string): string;
}

export class ForgeError extends Error {
  override name = "ForgeError";
  readonly status: number;
  /** GitHub said to stop for now: the caller reports progress and stops, never loops. */
  readonly rateLimited: boolean;
  constructor(message: string, status: number, rateLimited = false) {
    super(message);
    this.status = status;
    this.rateLimited = rateLimited;
  }
}

/**
 * REST API version. Checked 2026-12-02: 2026-03-10 is the newest, and none of its breaking
 * changes touch the fields used here.
 */
export const API_VERSION = "2026-03-10";
const TIMEOUT_MS = 30_000;
const MAX_PAGES = 10;

/** The token from the environment: GITHUB_TOKEN (Actions) or GH_TOKEN (gh CLI). */
export function tokenFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const token = (env.GITHUB_TOKEN || env.GH_TOKEN || "").trim();
  return token === "" ? null : token;
}

/** REST base URL: GITHUB_API_URL when set (Actions, tests), else from the host. */
export function apiBase(repo: RepoRef, env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env.GITHUB_API_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  return repo.host === "github.com" ? "https://api.github.com" : `https://${repo.host}/api/v3`;
}

interface RawPr {
  number: number;
  html_url: string;
  title: string;
  body: string | null;
  state: string;
}

interface RawComment {
  id: number;
  body?: string;
  user?: { login?: string; type?: string } | null;
}

const toPr = (pr: RawPr): PullRequest => ({
  number: pr.number,
  url: pr.html_url,
  title: pr.title,
  body: pr.body ?? "",
  state: pr.state === "open" ? "open" : "closed",
});

export class GitHubForge implements Forge {
  readonly name = "GitHub";
  readonly #repo: RepoRef;
  readonly #token: string;
  readonly #base: string;
  readonly #fetch: typeof fetch;

  constructor(options: { repo: RepoRef; token: string; apiUrl: string; fetch?: typeof fetch }) {
    this.#repo = options.repo;
    this.#token = options.token;
    this.#base = options.apiUrl.replace(/\/+$/, "");
    this.#fetch = options.fetch ?? fetch;
  }

  get #path(): string {
    return `/repos/${encodeURIComponent(this.#repo.owner)}/${encodeURIComponent(this.#repo.repo)}`;
  }

  async #call<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ data: T; next: string | null }> {
    const url = /^https?:\/\//.test(path) ? path : this.#base + path;
    // Never send the token anywhere but the API we were configured with (a Link header could
    // point elsewhere).
    if (!url.startsWith(`${this.#base}/`)) throw new ForgeError(`unexpected API URL: ${url}`, 0);
    let response: Response;
    try {
      response = await this.#fetch(url, {
        method,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${this.#token}`,
          "X-GitHub-Api-Version": API_VERSION,
          "User-Agent": "remedia11y",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new ForgeError(`${method} ${path}: ${(error as Error).name}`, 0);
    }
    if (!response.ok) {
      const remaining = response.headers.get("x-ratelimit-remaining");
      const limited =
        response.status === 429 ||
        (response.status === 403 && (remaining === "0" || response.headers.has("retry-after")));
      let message = "";
      try {
        message = ((await response.json()) as { message?: string }).message ?? "";
      } catch {
        // no JSON body
      }
      const hint = limited
        ? " (rate limited: try again later)"
        : response.status === 401
          ? " (the token was refused)"
          : response.status === 403 || response.status === 404
            ? " (does the token have contents and pull-requests write access to this repository?)"
            : "";
      throw new ForgeError(
        `${method} ${path.replace(/^https?:\/\/[^/]+/, "")} → ${response.status} ${message.slice(0, 200)}${hint}`,
        response.status,
        limited,
      );
    }
    const text = await response.text();
    const next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get("link") ?? "")?.[1] ?? null;
    return { data: (text === "" ? null : JSON.parse(text)) as T, next };
  }

  async findPr(branch: string): Promise<PullRequest | null> {
    const head = encodeURIComponent(`${this.#repo.owner}:${branch}`);
    const { data } = await this.#call<RawPr[]>(
      "GET",
      `${this.#path}/pulls?state=all&head=${head}&sort=created&direction=desc&per_page=10`,
    );
    // An open one first: a reviewer may have reopened an older PR.
    const pr = data.find((p) => p.state === "open") ?? data[0];
    return pr === undefined ? null : toPr(pr);
  }

  async createPr(pr: {
    title: string;
    body: string;
    head: string;
    base: string;
  }): Promise<PullRequest> {
    const { data } = await this.#call<RawPr>("POST", `${this.#path}/pulls`, {
      ...pr,
      maintainer_can_modify: true,
    });
    return toPr(data);
  }

  async updatePr(number: number, pr: { title: string; body: string }): Promise<void> {
    await this.#call("PATCH", `${this.#path}/pulls/${number}`, pr);
  }

  async addLabels(number: number, labels: readonly string[]): Promise<void> {
    await this.#call("POST", `${this.#path}/issues/${number}/labels`, { labels });
  }

  async upsertComment(
    number: number,
    marker: string,
    body: string,
  ): Promise<"created" | "updated"> {
    const me = await this.#login();
    let page: string | null = `${this.#path}/issues/${number}/comments?per_page=100`;
    for (let i = 0; page !== null && i < MAX_PAGES; i++) {
      const result: { data: RawComment[]; next: string | null } = await this.#call<RawComment[]>(
        "GET",
        page,
      );
      // Ours: starts with the marker AND was written by a bot (the Actions token) or by the
      // token's own user. A person's comment that happens to start with the marker is never
      // edited.
      const mine = result.data.find(
        (c) =>
          c.body?.startsWith(marker) &&
          (c.user?.type === "Bot" || (me !== null && c.user?.login === me)),
      );
      if (mine !== undefined) {
        await this.#call("PATCH", `${this.#path}/issues/comments/${mine.id}`, { body });
        return "updated";
      }
      page = result.next;
    }
    await this.#call("POST", `${this.#path}/issues/${number}/comments`, { body });
    return "created";
  }

  /** The token's user (personal tokens); null for app/Actions tokens, which cannot ask. */
  async #login(): Promise<string | null> {
    try {
      const { data } = await this.#call<{ login?: string }>("GET", "/user");
      return data?.login ?? null;
    } catch {
      return null;
    }
  }

  imageUrl(sha: string, path: string): string {
    const owner = encodeURIComponent(this.#repo.owner);
    const repo = encodeURIComponent(this.#repo.repo);
    const file = path.split("/").map(encodeURIComponent).join("/");
    return `https://${this.#repo.host}/${owner}/${repo}/blob/${sha}/${file}?raw=true`;
  }
}
