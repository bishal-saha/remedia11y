/** The coverage list equals the rules axe really runs with remedia11y's settings. */
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { axeRules } from "../../src/compliance/coverage.ts";
import { axeOptions } from "../../src/engine/axe.ts";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

let server: StaticServer;
beforeAll(async () => {
  server = await serveStatic("demo/kestrel-shop");
});
afterAll(() => server.close());

it("axeRules() is exactly the set of rules axe runs with remedia11y's options, and no best-practice rule runs", async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(server.url);
    const results = await new AxeBuilder({ page }).options(axeOptions()).analyze();
    const ran = new Set(
      [
        ...results.violations,
        ...results.passes,
        ...results.incomplete,
        ...results.inapplicable,
      ].map((r) => r.id),
    );
    expect(new Set(axeRules().map((r) => r.id))).toEqual(ran);
    expect(ran.has("region")).toBe(false);
    expect(ran.has("target-size")).toBe(true);
  } finally {
    await browser.close();
  }
});
