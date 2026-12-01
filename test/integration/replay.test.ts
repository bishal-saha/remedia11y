import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { changedPixels } from "../../src/checks/pixels.ts";
import { loadConfig } from "../../src/config.ts";
import { captureState } from "../../src/fix/replay.ts";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

let browser: Browser;
let server: StaticServer;
beforeAll(async () => {
  browser = await chromium.launch();
  server = await serveStatic("demo/kestrel-shop");
});
afterAll(async () => {
  await browser.close();
  await server.close();
});

const config = () => loadConfig("demo/kestrel-shop/remedia11y.config.json", { url: server.url });
const rules = (findings: { ruleId: string }[]) =>
  [...new Set(findings.map((f) => f.ruleId))].sort();

describe("captureState", () => {
  it("reopens a toggle state and finds what only exists there", async () => {
    const menu = await captureState(
      browser,
      config(),
      `${server.url}product.html`,
      "toggle: Size guide",
    );
    expect(rules(menu.findings)).toContain("image-alt");
    expect(menu.aria).toContain("img"); // the size chart is in the tree while open
  });

  it("replays a journey and the 320 px state", async () => {
    const journey = await captureState(
      browser,
      config(),
      `${server.url}contact.html`,
      "journey: contact form errors",
    );
    expect(rules(journey.findings)).toContain("color-contrast");
    const narrow = await captureState(
      browser,
      config(),
      `${server.url}category.html`,
      "viewport: 320px",
    );
    expect(rules(narrow.findings)).toEqual(["r11y-reflow"]);
  });

  it("is repeatable: two captures of one state look identical", async () => {
    const a = await captureState(browser, config(), `${server.url}index.html`, "default", [
      ".promo",
    ]);
    const b = await captureState(browser, config(), `${server.url}index.html`, "default", [
      ".promo",
    ]);
    expect(changedPixels(a.shot, b.shot)).toBe(0);
    expect(a.aria).toBe(b.aria);
    expect(a.boxes).toHaveLength(1);
    expect(a.boxes).toEqual(b.boxes);
  });

  it("says so when a state cannot be reopened", async () => {
    await expect(
      captureState(browser, config(), `${server.url}index.html`, "toggle: Nothing like this"),
    ).rejects.toThrow(/cannot find the control/);
  });
});
