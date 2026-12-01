import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkReflow, REFLOW_VIEWPORT } from "../../src/checks/reflow.ts";

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
});
beforeEach(async () => {
  page = await (await browser.newContext({ viewport: REFLOW_VIEWPORT })).newPage();
});
afterAll(() => browser.close());

const ctx = { pageUrl: "http://fixture.test/", state: "viewport: 320px" };

async function reflowFindings(body: string) {
  await page.setContent(
    `<!doctype html><meta name="viewport" content="width=device-width"><body>${body}</body>`,
  );
  return checkReflow(page, ctx);
}

describe("reflow at 320 CSS px (1.4.10)", () => {
  it("passes a fluid page", async () => {
    expect(
      await reflowFindings(`<main><h1>Fluid</h1><p>Text that wraps as it should.</p>
        <img src="data:," style="max-width:100%; width:600px; height:10px"></main>`),
    ).toEqual([]);
  });

  it("reports a fixed-width banner, once, not its children", async () => {
    const findings = await reflowFindings(`<main>
      <div class="promo" id="promo" style="width:600px"><p>Free delivery</p><a href="#">Shop</a></div>
    </main>`);
    expect(findings.map((f) => [f.ruleId, f.target[0]])).toEqual([["r11y-reflow", "#promo"]]);
    expect(findings[0]?.summary).toContain("600 px wide");
    expect(findings[0]?.state).toBe("viewport: 320px");
  });

  it("reports a long word that does not wrap", async () => {
    const findings = await reflowFindings(
      `<main><p id="url">See https://kestrel.example/a_very_long_unbroken_address_that_never_wraps_anywhere</p></main>`,
    );
    expect(findings.map((f) => f.target[0])).toEqual(["#url"]);
    expect(findings[0]?.summary).toContain("text that does not wrap");
  });

  it("allows a wide data table, code in a scrolling box and fixed-position content", async () => {
    const findings = await reflowFindings(`<main>
      <table><tr>${"<td>column value</td>".repeat(8)}</tr></table>
      <div style="overflow-x:auto"><pre>${"x".repeat(120)}</pre></div>
      <div style="overflow-x:auto"><div style="width:900px">Carousel track</div></div>
      <div style="position:fixed; top:0; left:0; width:500px">Fixed toast</div>
    </main>`);
    expect(findings).toEqual([]);
  });

  describe("review fixes (p2-s10)", () => {
    it("does not blame the wrapper of a wide table", async () => {
      const findings = await reflowFindings(
        `<main><div><table><tr>${"<td>column value</td>".repeat(8)}</tr></table></div></main>`,
      );
      expect(findings).toEqual([]);
    });

    it("finds a wide banner on a right-to-left page", async () => {
      await page.setContent(`<!doctype html><html dir="rtl"><meta name="viewport"
      content="width=device-width"><body><main><div id="wide" style="width:600px">عرض</div></main>
      </body></html>`);
      const findings = await checkReflow(page, ctx);
      expect(findings.map((f) => f.target[0])).toEqual(["#wide"]);
      expect(findings[0]?.summary).toContain("starts at");
    });
  });
});
