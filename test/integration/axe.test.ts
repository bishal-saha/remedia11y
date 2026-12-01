import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAxe } from "../../src/engine/axe.ts";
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

async function scan(path: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(server.url + path);
  const findings = await runAxe(page, { pageUrl: page.url(), state: "default" });
  await context.close();
  return findings;
}

describe("runAxe on the demo shop", () => {
  it("finds the seeded issues on the category page, including WCAG 2.2 target size", async () => {
    const rules = new Set((await scan("category.html")).map((f) => f.ruleId));
    expect(rules).toEqual(new Set(["button-name", "link-name", "target-size"]));
  });

  it("does not report content that is hidden until a state opens it", async () => {
    // product.html hides a size-chart image (in <details>) and a dialog input; both are invisible now.
    const findings = await scan("product.html");
    expect(findings.map((f) => f.ruleId).sort()).toEqual(["image-alt", "link-name"]);
  });
});
