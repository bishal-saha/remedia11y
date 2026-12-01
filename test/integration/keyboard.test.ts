import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkTrap } from "../../src/checks/keyboard.ts";
import { walk } from "../../src/checks/tab-walk.ts";

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
});
beforeEach(async () => {
  page = await (await browser.newContext()).newPage();
});
afterAll(() => browser.close());

const ctx = { pageUrl: "http://fixture.test/", state: "default" };

async function trapFindings(html: string) {
  await page.setContent(html);
  return checkTrap(page, await walk(page, 50), ctx);
}

describe("checkTrap (2.1.2)", () => {
  it("reports an input that swallows Tab and Shift+Tab", async () => {
    const findings = await trapFindings(`
      <a href="#a">Before</a>
      <input id="qty" value="1">
      <a href="#b">After</a>
      <script>
        document.getElementById("qty").addEventListener("keydown", (e) => {
          if (e.key === "Tab") e.preventDefault();
        });
      </script>`);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ ruleId: "r11y-no-keyboard-trap", target: ["#qty"] });
    expect(findings[0]?.summary).toContain("stays on #qty");
  });

  it("accepts a modal that keeps focus inside but closes on Escape", async () => {
    const findings = await trapFindings(`
      <button id="opener">Open</button>
      <div role="dialog" aria-modal="true" id="dlg">
        <button id="one">One</button><button id="two">Two</button>
      </div>
      <script>
        const dlg = document.getElementById("dlg");
        const one = document.getElementById("one"), two = document.getElementById("two");
        dlg.addEventListener("keydown", (e) => {
          if (e.key === "Escape") { dlg.remove(); document.getElementById("opener").focus(); }
          if (e.key !== "Tab") return;
          e.preventDefault();
          (document.activeElement === one ? two : one).focus();
        });
        one.focus();
      </script>`);
    expect(findings).toEqual([]);
  });

  it("reports the same modal when Escape does nothing", async () => {
    const findings = await trapFindings(`
      <button>Outside</button>
      <div role="dialog" aria-modal="true" id="dlg">
        <button id="one">One</button><button id="two">Two</button>
      </div>
      <script>
        const dlg = document.getElementById("dlg");
        const one = document.getElementById("one"), two = document.getElementById("two");
        dlg.addEventListener("keydown", (e) => {
          if (e.key !== "Tab") return;
          e.preventDefault();
          (document.activeElement === one ? two : one).focus();
        });
        one.focus();
      </script>`);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.summary).toContain("goes round #two, #one");
  });

  it("finds nothing on an ordinary page", async () => {
    expect(await trapFindings(`<a href="#a">A</a><button>B</button><input>`)).toEqual([]);
  });
});
