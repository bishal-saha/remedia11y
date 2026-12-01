import { readFileSync } from "node:fs";
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { locateDeclaration } from "../../src/fix/css.ts";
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

/** The demo is served as-is: URL path = file in demo/kestrel-shop. */
const context = {
  staticFile: (url: string) =>
    url.startsWith(server.url) ? new URL(url).pathname.slice(1) || null : null,
  read: (file: string) => readFileSync(`demo/kestrel-shop/${file}`, "utf8"),
};

async function on(path: string) {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${server.url}${path}`);
  return page;
}

describe("locateDeclaration on the static demo", () => {
  it("finds the rule that gives the promo its low-contrast colour", async () => {
    const page = await on("index.html");
    expect(await locateDeclaration(page, ".promo", "color", context)).toMatchObject({
      found: { file: "style.css", name: "color", value: "#aaa", selector: { text: ".promo" } },
    });
  });

  it("finds a :focus rule when focus is forced", async () => {
    const page = await on("product.html");
    expect(
      await locateDeclaration(page, ".buy", "outline", context, ["focus", "focus-visible"]),
    ).toMatchObject({
      found: { file: "style.css", value: "none", selector: { text: ".buy:focus" } },
    });
    // Without focus forced, no rule sets outline on the button.
    expect(await locateDeclaration(page, ".buy", "outline", context)).toEqual({
      reason: "no stylesheet rule sets outline",
    });
  });

  it("refuses inline styles and elements that are gone", async () => {
    const page = await on("index.html");
    await page.evaluate(() => {
      document.querySelector(".promo")?.setAttribute("style", "color: #999");
    });
    expect(await locateDeclaration(page, ".promo", "color", context)).toEqual({
      reason: 'color is set in a style="" attribute',
    });
    expect(await locateDeclaration(page, "#nothing-here", "color", context)).toEqual({
      reason: "the element is no longer on the page",
    });
  });
});
