import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config.ts";
import { crawl } from "../../src/crawl/crawler.ts";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

let server: StaticServer;
let browser: Browser;
beforeAll(async () => {
  server = await serveStatic("demo/kestrel-shop");
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
  await server.close();
});

const paths = (urls: string[]) => urls.map((u) => new URL(u).pathname).sort();

describe("crawl", () => {
  it("visits every page of the demo shop once and stays on the site", async () => {
    const result = await crawl(parseConfig({ url: server.url, autoStates: false }), { browser });
    expect(paths(result.pages.map((p) => p.url))).toEqual([
      "/",
      "/cart.html",
      "/category.html",
      "/contact.html",
      "/product.html",
    ]);
    expect(result.pages.every((p) => p.status === "scanned")).toBe(true);
    expect(result).toMatchObject({ limitHit: false, complete: true });
    // The footer's off-site link is never followed, but its missing name is reported on every page.
    expect(result.findings.filter((f) => f.ruleId === "link-name")).toHaveLength(5);
  });

  it("stops at maxPages and says the scan is incomplete", async () => {
    const result = await crawl(parseConfig({ url: server.url, maxPages: 2 }), { browser });
    expect(result.pages).toHaveLength(2);
    expect(result).toMatchObject({ limitHit: true, complete: false });
  });

  it("respects maxDepth", async () => {
    const result = await crawl(parseConfig({ url: server.url, maxDepth: 0 }), { browser });
    expect(paths(result.pages.map((p) => p.url))).toEqual(["/"]);
    expect(result.complete).toBe(true);
  });

  it("records a broken page and keeps going", async () => {
    const result = await crawl(parseConfig({ url: `${server.url}missing.html` }), { browser });
    expect(result.pages).toEqual([
      {
        url: `${server.url}missing.html`,
        depth: 0,
        status: "error",
        error: "HTTP 404",
        states: [],
      },
    ]);
    expect(result.complete).toBe(false);
  });
});
