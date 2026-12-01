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
        stateErrors: [],
      },
    ]);
    expect(result.complete).toBe(false);
  });

  it("keeps axe's findings when the keyboard walk cannot finish, and says the scan is incomplete", async () => {
    const config = parseConfig({ url: server.url, maxDepth: 0, autoStates: false, maxTabStops: 2 });
    const result = await crawl(config, { browser });
    expect(result.pages[0]?.status).toBe("scanned");
    expect(result.pages[0]?.stateErrors).toEqual([
      "default: keyboard walk stopped at the limit of 2 Tab presses (maxTabStops) after 2 stops",
    ]);
    expect(result.findings.map((f) => f.ruleId)).toContain("image-alt");
    expect(result.complete).toBe(false);
  });
});

describe("crawl with interactive states", () => {
  it("finds issues that exist only while a control is open or after a journey", async () => {
    const config = parseConfig({
      url: server.url,
      journeys: [
        {
          name: "contact form errors",
          path: "/contact.html",
          steps: [
            { fill: { selector: "#email", value: "not-an-email" } },
            { click: "#send" },
            { waitFor: "#email-error:not([hidden])" },
          ],
        },
      ],
    });
    const result = await crawl(config, { browser });
    const product = result.pages.find((p) => p.url.endsWith("/product.html"));
    expect(product?.states).toEqual([
      "default",
      "toggle: Menu",
      "toggle: Size guide",
      "toggle: Join the newsletter",
      "viewport: 320px",
    ]);
    const contact = result.pages.find((p) => p.url.endsWith("/contact.html"));
    expect(contact?.states).toEqual([
      "default",
      "toggle: Menu",
      "viewport: 320px",
      "journey: contact form errors",
    ]);
    expect(result.complete).toBe(true);

    const inState = (state: string) =>
      result.findings
        .filter((f) => f.state === state && f.pageUrl.endsWith("/product.html"))
        .map((f) => f.ruleId);
    expect(inState("toggle: Menu")).toEqual(["link-name"]);
    expect(inState("toggle: Size guide")).toEqual(["image-alt"]);
    expect(inState("toggle: Join the newsletter")).toEqual(["label"]);
    expect(
      result.findings
        .filter((f) => f.state === "journey: contact form errors")
        .map((f) => f.ruleId),
    ).toEqual(["color-contrast"]);
  });

  it("records a journey that fails instead of crashing, and marks the scan incomplete", async () => {
    const config = parseConfig({
      url: server.url,
      maxDepth: 0,
      timeoutMs: 1_000,
      journeys: [{ name: "broken", path: "/contact.html", steps: [{ click: "#no-such-button" }] }],
    });
    const result = await crawl(config, { browser });
    const contact = result.pages.find((p) => p.url.endsWith("/contact.html"));
    expect(contact).toMatchObject({ depth: -1, states: [] });
    expect(contact?.stateErrors[0]).toMatch(/^journey: broken: /);
    expect(result.complete).toBe(false);
  });
});
