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
    findings.push(
      ...(await inspectFocus(page, stop, ctx, { focusVisible: true, focusNotObscured: true })),
    );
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
      findings.push(
        ...(await inspectFocus(page, stop, ctx, { focusVisible: true, focusNotObscured: true })),
      );
    });
    expect(result.analysis.kind).toBe("cycle");
    expect(findings).toHaveLength(3);
  });
});

describe("focus not obscured (2.4.11)", () => {
  it("reports a link a fixed cookie banner covers completely", async () => {
    const findings = await focusFindings(`
      <style>
        main { height: 1200px; }
        .cookies { position: fixed; left: 0; right: 0; bottom: 0; height: 90px; background: #222;
          color: #fff; }
      </style>
      <main><a href="#top">Top</a></main>
      <footer><a href="#social" id="social">Follow us</a></footer>
      <div class="cookies" id="cookies">We use cookies.</div>`);
    expect(summary(findings)).toEqual([["r11y-focus-not-obscured", "#social"]]);
    expect(findings[0]?.summary).toContain("completely covered by #cookies");
  });

  it("passes a partly covered element (that is 2.4.12, level AAA)", async () => {
    const findings = await focusFindings(`
      <a href="#x" id="half" style="position:absolute; top:100px; left:150px; width:200px;
        display:block">Half under the bar</a>
      <div style="position:fixed; top:80px; left:0; width:200px; height:60px; background:#eee">
        Fixed bar</div>`);
    expect(findings).toEqual([]);
  });

  it("passes a sticky header page and a custom switch whose real input is transparent", async () => {
    const findings = await focusFindings(`
      <style>
        header { position: sticky; top: 0; background: #fff; height: 50px; }
        main { height: 1500px; padding-top: 20px; }
        .switch { position: relative; display: inline-block; width: 40px; height: 20px; }
        .switch input { position: absolute; inset: 0; opacity: 0; margin: 0; }
        .switch span { position: absolute; inset: 0; background: #ccc; }
        .switch input:focus-visible + span { outline: 2px solid #1a5fb4; }
      </style>
      <header><a href="#home">Home</a></header>
      <main>
        <label class="switch"><input type="checkbox" aria-label="Dark mode"><span></span></label>
        <p style="margin-top: 1200px"><a href="#far">Far down</a></p>
      </main>`);
    expect(findings).toEqual([]);
  });

  it("reports only 2.4.11 when the cover also hides the ring", async () => {
    const findings = await focusFindings(`
      <a href="#x" id="under" style="position:absolute; top:100px; left:100px">Under</a>
      <div id="cover" style="position:fixed; top:50px; left:0; width:400px; height:150px;
        background:#eee">Cover</div>`);
    expect(summary(findings)).toEqual([["r11y-focus-not-obscured", "#under"]]);
  });

  describe("review fixes (p2-s10)", () => {
    it("passes an off-screen checkbox whose label shows the focus", async () => {
      const findings = await focusFindings(`
      <style>
        .agree input { position: absolute; left: -9999px; }
        .agree input:focus + label { outline: 3px solid #1a5fb4; }
      </style>
      <p class="agree"><input type="checkbox" id="agree"><label for="agree">I agree</label></p>`);
      expect(findings).toEqual([]);
    });

    it("does not call pointer-events:none elements or see-through shields covered", async () => {
      const findings = await focusFindings(`
      <style>.looks-disabled { pointer-events: none; }</style>
      <a href="#a" class="looks-disabled">Still tabbable</a>
      <a href="#b" id="under-shield">Under a clear click shield</a>
      <div style="position: fixed; inset: 0"></div>`);
      expect(findings).toEqual([]);
    });

    it("gives no 2.4.7 verdict for an element that will not let go of focus", async () => {
      const findings = await focusFindings(`
      <input id="sticky" value="x">
      <script>
        const sticky = document.getElementById("sticky");
        sticky.addEventListener("blur", () => sticky.focus());
      </script>`);
      expect(findings.filter((f) => f.ruleId === "r11y-focus-visible")).toEqual([]);
    });
  });
});
