import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { inspectFocus } from "../../src/checks/focus.ts";
import { walk } from "../../src/checks/tab-walk.ts";
import type { Finding } from "../../src/model.ts";

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
});
beforeEach(async () => {
  page = await (await browser.newContext({ viewport: { width: 800, height: 400 } })).newPage();
});
afterAll(() => browser.close());

const ctx = { pageUrl: "http://fixture.test/", state: "default" };

/** Walk the fixture and run the focus checks on every stop, as the crawler will. */
async function focusFindings(html: string): Promise<Finding[]> {
  await page.setContent(html);
  const findings: Finding[] = [];
  await walk(page, 50, async (stop) => {
    findings.push(...(await inspectFocus(page, stop, ctx, { focusVisible: true })));
  });
  return findings;
}

const summary = (findings: Finding[]) => findings.map((f) => [f.ruleId, f.target[0]]);

describe("focus visible (2.4.7)", () => {
  it("passes the browser's default ring and common custom rings", async () => {
    const findings = await focusFindings(`
      <style>
        .shadow:focus-visible { outline: none; box-shadow: 0 0 0 3px #1a5fb4; }
        .under { position: relative; }
        .under:focus { outline: none; }
        .under:focus::after { content: ""; position: absolute; left: 0; right: 0; bottom: -3px;
          border-bottom: 2px solid #1a5fb4; }
        .card { padding: 24px; } .card:focus-within { outline: 3px solid #1a5fb4; }
        .card a:focus { outline: none; }
      </style>
      <a href="#a" id="default">Default ring</a>
      <button class="shadow" id="shadow">Box-shadow ring</button>
      <a href="#b" class="under" id="under">Pseudo-element underline</a>
      <div class="card"><a href="#c" id="in-card">Ring on the parent card</a></div>`);
    expect(findings).toEqual([]);
  });

  it("reports outline:none with nothing in its place", async () => {
    const findings = await focusFindings(`
      <style>.buy:focus { outline: none; }</style>
      <a href="#a">Fine</a>
      <button class="buy" id="buy">Add to cart</button>`);
    expect(summary(findings)).toEqual([["r11y-focus-visible", "#buy"]]);
    expect(findings[0]?.summary).toContain("Nothing on screen changes");
  });

  it("reports a skip link that stays off-screen when focused", async () => {
    const findings = await focusFindings(`
      <style>
        .skip { position: absolute; left: -9999px; }
        .good-skip { position: absolute; left: -9999px; }
        .good-skip:focus { left: 8px; top: 8px; }
      </style>
      <a href="#main" class="skip" id="skip">Skip to content</a>
      <a href="#main" class="good-skip" id="good-skip">Skip (appears on focus)</a>
      <main id="main"><a href="#x">Content</a></main>`);
    expect(summary(findings)).toEqual([["r11y-focus-visible", "#skip"]]);
    expect(findings[0]?.summary).toContain("outside the visible window");
  });

  it("leaves focus where it was so the walk continues normally", async () => {
    await page.setContent(`<style>button:focus{outline:none}</style>
      <button>A</button><button>B</button><button>C</button>`);
    const findings: Finding[] = [];
    const result = await walk(page, 20, async (stop) => {
      findings.push(...(await inspectFocus(page, stop, ctx, { focusVisible: true })));
    });
    expect(result.analysis.kind).toBe("cycle");
    expect(findings).toHaveLength(3);
  });
});
