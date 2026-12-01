/**
 * A fake GitHub REST API for tests: pull requests, labels and issue comments for one repository,
 * kept in memory, every request recorded. Nothing leaves the machine.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const TOKEN = "test-token-do-not-log";

export interface FakePr {
  number: number;
  title: string;
  body: string;
  head: string;
  base: string;
  labels: string[];
  state: "open" | "closed";
}

export interface FakeComment {
  id: number;
  issue: number;
  body: string;
  user: { login: string; type: string };
}

export interface FakeGitHub {
  url: string;
  owner: string;
  repo: string;
  pulls: FakePr[];
  comments: FakeComment[];
  requests: { method: string; path: string; body: unknown }[];
  /** Answer the next N requests with a rate-limit 403. */
  rateLimitAfter: number | null;
  /** Who GET /user says the token belongs to; null = an Actions/app token (403). */
  login: string | null;
  /** The type of user new comments are written as. */
  commentAs: { login: string; type: string };
  close(): Promise<void>;
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  let text = "";
  for await (const chunk of request) text += chunk;
  return text === "" ? undefined : JSON.parse(text);
}

export async function fakeGitHub(owner = "acme", repo = "shop"): Promise<FakeGitHub> {
  const state: Omit<FakeGitHub, "url" | "close"> = {
    owner,
    repo,
    pulls: [],
    comments: [],
    requests: [],
    rateLimitAfter: null,
    login: "tester",
    commentAs: { login: "github-actions[bot]", type: "Bot" },
  };
  let nextId = 1000;
  const prefix = `/repos/${owner}/${repo}`;
  const server: Server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    const body = await readBody(request);
    state.requests.push({ method: request.method ?? "", path: url.pathname + url.search, body });
    const send = (status: number, data: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(data === undefined ? "" : JSON.stringify(data));
    };
    if (request.headers.authorization !== `Bearer ${TOKEN}`) {
      return send(401, { message: "Bad credentials" });
    }
    if (state.rateLimitAfter !== null) {
      if (state.rateLimitAfter <= 0) {
        return send(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0" });
      }
      state.rateLimitAfter--;
    }
    const route = `${request.method} ${url.pathname}`;
    const asPr = (pr: FakePr) => ({
      number: pr.number,
      html_url: `https://github.com/${owner}/${repo}/pull/${pr.number}`,
      body: pr.body,
      title: pr.title,
      state: pr.state,
    });
    let match: RegExpExecArray | null;

    if (route === "GET /user") {
      return state.login === null
        ? send(403, { message: "Resource not accessible by integration" })
        : send(200, { login: state.login });
    }
    if (route === `GET ${prefix}/pulls`) {
      const head = url.searchParams.get("head") ?? "";
      const branch = head.startsWith(`${owner}:`) ? head.slice(owner.length + 1) : head;
      const wanted = url.searchParams.get("state") ?? "open";
      return send(
        200,
        state.pulls
          .filter((p) => (wanted === "all" || p.state === wanted) && p.head === branch)
          .reverse()
          .map(asPr),
      );
    }
    if (route === `POST ${prefix}/pulls`) {
      const b = body as { title: string; body: string; head: string; base: string };
      if (state.pulls.some((p) => p.state === "open" && p.head === b.head)) {
        return send(422, { message: "A pull request already exists" });
      }
      const number = state.pulls.length + 1;
      const pr: FakePr = { number, ...b, labels: [], state: "open" };
      state.pulls.push(pr);
      return send(201, asPr(pr));
    }
    match = new RegExp(`^PATCH ${prefix}/pulls/(\\d+)$`).exec(route);
    if (match) {
      const pr = state.pulls.find((p) => p.number === Number(match?.[1]));
      if (pr === undefined) return send(404, { message: "Not Found" });
      Object.assign(pr, body);
      return send(200, asPr(pr));
    }
    match = new RegExp(`^POST ${prefix}/issues/(\\d+)/labels$`).exec(route);
    if (match) {
      const pr = state.pulls.find((p) => p.number === Number(match?.[1]));
      if (pr === undefined) return send(404, { message: "Not Found" });
      pr.labels = [...new Set([...pr.labels, ...(body as { labels: string[] }).labels])];
      return send(
        200,
        pr.labels.map((name) => ({ name })),
      );
    }
    match = new RegExp(`^GET ${prefix}/issues/(\\d+)/comments$`).exec(route);
    if (match) {
      const all = state.comments.filter((c) => c.issue === Number(match?.[1]));
      const per = Number(url.searchParams.get("per_page") ?? 30);
      const page = Number(url.searchParams.get("page") ?? 1);
      const slice = all.slice((page - 1) * per, page * per);
      const headers: Record<string, string> =
        page * per < all.length
          ? {
              link: `<${base()}${url.pathname}?per_page=${per}&page=${page + 1}>; rel="next"`,
            }
          : {};
      return send(200, slice, headers);
    }
    match = new RegExp(`^POST ${prefix}/issues/(\\d+)/comments$`).exec(route);
    if (match) {
      const comment: FakeComment = {
        id: nextId++,
        issue: Number(match[1]),
        body: (body as { body: string }).body,
        user: { ...state.commentAs },
      };
      state.comments.push(comment);
      return send(201, comment);
    }
    match = new RegExp(`^PATCH ${prefix}/issues/comments/(\\d+)$`).exec(route);
    if (match) {
      const comment = state.comments.find((c) => c.id === Number(match?.[1]));
      if (comment === undefined) return send(404, { message: "Not Found" });
      comment.body = (body as { body: string }).body;
      return send(200, comment);
    }
    return send(404, { message: `Not Found: ${route}` });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const fake = state as FakeGitHub;
  fake.url = base();
  fake.close = () => new Promise<void>((done) => server.close(() => done()));
  return fake;
}
