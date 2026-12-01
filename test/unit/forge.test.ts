import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apiBase, ForgeError, GitHubForge, tokenFromEnv } from "../../src/pr/forge.ts";
import { type FakeGitHub, fakeGitHub, TOKEN } from "../helpers/fake-github.ts";

let gh: FakeGitHub;
let forge: GitHubForge;
const repo = { host: "github.com", owner: "acme", repo: "shop" };

beforeEach(async () => {
  gh = await fakeGitHub();
  forge = new GitHubForge({ repo, token: TOKEN, apiUrl: gh.url });
});
afterEach(() => gh.close());

describe("settings from the environment", () => {
  it("token from GITHUB_TOKEN or GH_TOKEN, API from GITHUB_API_URL or the host", () => {
    expect(tokenFromEnv({ GITHUB_TOKEN: " t1 " })).toBe("t1");
    expect(tokenFromEnv({ GH_TOKEN: "t2" })).toBe("t2");
    expect(tokenFromEnv({})).toBeNull();
    expect(apiBase(repo, {})).toBe("https://api.github.com");
    expect(apiBase({ ...repo, host: "ghe.corp" }, {})).toBe("https://ghe.corp/api/v3");
    expect(apiBase(repo, { GITHUB_API_URL: "http://127.0.0.1:9/" })).toBe("http://127.0.0.1:9");
  });
});

describe("GitHubForge against a fake GitHub", () => {
  it("creates, finds and updates a pull request, and labels it", async () => {
    expect(await forge.findPr("remedia11y/x")).toBeNull();
    const pr = await forge.createPr({ title: "t", body: "b", head: "remedia11y/x", base: "main" });
    expect(pr).toEqual({
      number: 1,
      url: "https://github.com/acme/shop/pull/1",
      title: "t",
      body: "b",
      state: "open",
    });
    expect((await forge.findPr("remedia11y/x"))?.number).toBe(1);
    (gh.pulls[0] as { state: string }).state = "closed";
    expect((await forge.findPr("remedia11y/x"))?.state).toBe("closed");
    (gh.pulls[0] as { state: string }).state = "open";
    await forge.updatePr(1, { title: "t2", body: "b2" });
    await forge.addLabels(1, ["accessibility", "remedia11y"]);
    expect(gh.pulls[0]).toMatchObject({
      title: "t2",
      body: "b2",
      labels: ["accessibility", "remedia11y"],
    });
    const create = gh.requests.find((r) => r.method === "POST" && r.path.endsWith("/pulls"));
    expect(create?.body).toMatchObject({ maintainer_can_modify: true });
  });

  it("keeps one sticky comment per PR, across pages", async () => {
    await forge.createPr({ title: "t", body: "b", head: "h", base: "main" });
    for (let i = 0; i < 120; i++) {
      gh.comments.push({
        id: i,
        issue: 1,
        body: `chatter ${i}`,
        user: { login: "dev", type: "User" },
      });
    }
    expect(await forge.upsertComment(1, "<!-- m -->", "<!-- m -->\none")).toBe("created");
    expect(await forge.upsertComment(1, "<!-- m -->", "<!-- m -->\ntwo")).toBe("updated");
    const mine = gh.comments.filter((c) => c.body.startsWith("<!-- m -->"));
    expect(mine.map((c) => c.body)).toEqual(["<!-- m -->\ntwo"]);
  });

  it("never edits a person's comment that starts with the marker", async () => {
    await forge.createPr({ title: "t", body: "b", head: "h", base: "main" });
    gh.comments.push({
      id: 1,
      issue: 1,
      body: "<!-- m --> hi",
      user: { login: "dev", type: "User" },
    });
    gh.login = null; // an Actions token cannot ask who it is
    expect(await forge.upsertComment(1, "<!-- m -->", "<!-- m -->\nreport")).toBe("created");
    expect(gh.comments.find((c) => c.id === 1)?.body).toBe("<!-- m --> hi");
    // With a personal token, comments by the token's own user are ours.
    gh.login = "dev";
    gh.comments.length = 0;
    gh.comments.push({
      id: 2,
      issue: 1,
      body: "<!-- m --> old",
      user: { login: "dev", type: "User" },
    });
    expect(await forge.upsertComment(1, "<!-- m -->", "<!-- m -->\nnew")).toBe("updated");
  });

  it("says what went wrong without the token, and marks rate limits", async () => {
    const bad = new GitHubForge({ repo, token: "wrong", apiUrl: gh.url });
    const refused = await bad.findPr("x").catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ForgeError);
    expect((refused as ForgeError).status).toBe(401);
    expect((refused as Error).message).toContain("the token was refused");
    expect((refused as Error).message).not.toContain("wrong");

    gh.rateLimitAfter = 0;
    const limited = await forge.findPr("x").catch((e: unknown) => e);
    expect((limited as ForgeError).rateLimited).toBe(true);
    expect((limited as Error).message).not.toContain(TOKEN);
  });

  it("never follows a link to another server with the token", async () => {
    const evil = new GitHubForge({
      repo,
      token: TOKEN,
      apiUrl: gh.url,
      fetch: async () =>
        new Response("[]", {
          status: 200,
          headers: { link: '<https://evil.example/x>; rel="next"' },
        }),
    });
    await expect(evil.upsertComment(1, "m", "m")).rejects.toThrow(/unexpected API URL/);
  });

  it("links images to a file at a commit", () => {
    expect(forge.imageUrl("abc123", "a1b2c3d4/before.png")).toBe(
      "https://github.com/acme/shop/blob/abc123/a1b2c3d4/before.png?raw=true",
    );
  });
});
