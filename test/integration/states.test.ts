import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { discoverToggles } from "../../src/crawl/states.ts";

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
  page = await (await browser.newContext()).newPage();
});
afterAll(() => browser.close());

const FIXTURE = `
  <button aria-expanded="false" id="menu-btn">Menu</button>
  <button aria-expanded="true">Already open</button>
  <details><summary>Size guide</summary><p>…</p></details>
  <details open><summary>Open already</summary></details>
  <button aria-haspopup="dialog">Join the newsletter</button>
  <button aria-haspopup="false">Not a popup</button>
  <a href="/account" aria-haspopup="menu">Account</a>
  <button aria-expanded="false" disabled>Disabled</button>
  <button aria-expanded="false" style="display:none">Hidden</button>
  <form>
    <button aria-expanded="false">Inside a form</button>
    <button type="submit" aria-haspopup="dialog">Pay now</button>
    <button type="button" data-r11y-state aria-label="Show password"></button>
  </form>
  <form id="newsletter"></form>
  <button form="newsletter" aria-haspopup="dialog">Subscribe (submits from outside)</button>
  <input type="image" aria-haspopup="dialog" alt="Image submit">
  <button aria-expanded="false" aria-label="Escape\u001b[31m code"></button>
  <div class="row"><button aria-expanded="false">More</button></div>
  <div class="row"><button aria-expanded="false">More</button></div>`;

describe("discoverToggles", () => {
  it("returns only safe disclosure controls, with selectors that find them again", async () => {
    await page.setContent(FIXTURE);
    const toggles = await discoverToggles(page, 10);
    expect(toggles.map((t) => t.name)).toEqual([
      "Menu",
      "Size guide",
      "Join the newsletter",
      "Show password",
      "Escape [31m code",
      "More",
      "More",
    ]);
    expect(toggles[0]?.selector).toBe("#menu-btn");
    for (const toggle of toggles) expect(await page.locator(toggle.selector).count()).toBe(1);
  });

  it("stops at the limit", async () => {
    await page.setContent(FIXTURE);
    expect(await discoverToggles(page, 2)).toHaveLength(2);
    expect(await discoverToggles(page, 0)).toEqual([]);
  });
});

describe("dev-server overlays", () => {
  it("never offers a dev server's own UI (Next's dev tools button) as a state", async () => {
    await page.setContent(`
      <button aria-expanded="false">Menu</button>
      <nextjs-portal></nextjs-portal>
      <script>
        document.querySelector("nextjs-portal").attachShadow({ mode: "open" }).innerHTML =
          '<button aria-haspopup="menu">Open Next.js Dev Tools</button>';
      </script>`);
    expect((await discoverToggles(page, 10)).map((t) => t.name)).toEqual(["Menu"]);
  });
});
