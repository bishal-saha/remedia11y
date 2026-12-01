/**
 * The loader (Next 16, Turbopack) and the plugin (Vite 8) really put data-r11y-src on the rendered
 * elements: Server and Client Components alike, nothing on elements a library renders.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type DevServer, startDevServer } from "../helpers/dev-server.ts";
import { FIXTURES } from "../helpers/fixtures.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser.close());

async function sourcesOn(url: string, selectors: string[]) {
  const page = await (await browser.newContext()).newPage();
  await page.goto(url, { waitUntil: "networkidle" });
  const out: Record<string, string | null> = {};
  for (const selector of selectors) {
    out[selector] = await page.locator(selector).first().getAttribute("data-r11y-src");
  }
  await page.context().close();
  return out;
}

describe("Next 16 (Turbopack) with withRemedia11y()", () => {
  let server: DevServer;
  beforeAll(async () => {
    const f = FIXTURES["next-shop"];
    server = await startDevServer(f.dir, f.command, f.port);
  });
  afterAll(() => server?.stop());

  it("tags Server Component, Client Component and layout elements; not next/link's <a>", async () => {
    expect(
      await sourcesOn(server.url, [
        "article img",
        "article button",
        ".wishlist",
        "header nav",
        "a.cart-icon",
        "a.cart-icon svg",
      ]),
    ).toEqual({
      "article img": "components/ProductCard.tsx:9:7",
      "article button": "components/Button.tsx:6:5",
      ".wishlist": "components/Wishlist.tsx:9:5",
      "header nav": "app/layout.tsx:14:11",
      "a.cart-icon": null,
      "a.cart-icon svg": "components/CartIcon.tsx:4:5",
    });
  });

  it("tags the second route too", async () => {
    expect(await sourcesOn(`${server.url}cart`, ["main input"])).toEqual({
      "main input": "app/cart/page.tsx:6:7",
    });
  });
});

describe("Vite 8 with the remedia11y() plugin", () => {
  let server: DevServer;
  beforeAll(async () => {
    const f = FIXTURES["vite-shop"];
    server = await startDevServer(f.dir, f.command, f.port);
  });
  afterAll(() => server?.stop());

  it("tags elements rendered on the client", async () => {
    expect(await sourcesOn(server.url, ["article img", "article button", ".wishlist"])).toEqual({
      "article img": "src/App.tsx:8:7",
      "article button": "src/Button.tsx:5:5",
      ".wishlist": "src/App.tsx:24:7",
    });
  });
});
