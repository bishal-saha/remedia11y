import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkReachable, checkTrap } from "../../src/checks/keyboard.ts";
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

async function reachFindings(html: string) {
  await page.setContent(html);
  return checkReachable(page, await walk(page, 50), ctx);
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

describe("checkReachable (2.1.1)", () => {
  it("reports a div with role=button and no tabindex", async () => {
    const findings = await reachFindings(`
      <button>Real button</button>
      <div role="button" id="wish" onclick="void 0"><span>♡</span> Save</div>`);
    expect(findings.map((f) => [f.ruleId, f.target[0]])).toEqual([["r11y-keyboard", "#wish"]]);
    expect(findings[0]?.summary).toContain("role=button");
  });

  it("reports a span with a pointer cursor and a click listener", async () => {
    const findings = await reachFindings(`
      <span id="remove" style="cursor:pointer">Remove</span>
      <script>document.getElementById("remove").addEventListener("click", () => {});</script>`);
    expect(findings.map((f) => f.target[0])).toEqual(["#remove"]);
    expect(findings[0]?.summary).toContain("pointer cursor and a click handler");
  });

  it("reports an onclick attribute", async () => {
    const findings = await reachFindings(`<p><span id="more" onclick="void 0">More</span></p>`);
    expect(findings.map((f) => f.target[0])).toEqual(["#more"]);
  });

  it("leaves alone what is reachable, decorative or managed by a roving tabindex", async () => {
    const findings = await reachFindings(`
      <div role="button" tabindex="0">Focusable div</div>
      <span style="cursor:pointer">Pointer but no handler</span>
      <label style="cursor:pointer"><input type="checkbox"> Label</label>
      <a href="#x"><span onclick="void 0">Inside a link</span></a>
      <div role="button" tabindex="0"><span role="button">Nested in a reachable one</span></div>
      <div role="tablist">
        <button role="tab" tabindex="0" aria-selected="true">One</button>
        <button role="tab" tabindex="-1">Two</button>
        <span role="tab" tabindex="-1">Three</span>
      </div>
      <div role="button" hidden>Hidden</div>
      <div role="button" aria-disabled="true">Disabled</div>
      <div inert><div role="button">Inert</div></div>`);
    expect(findings).toEqual([]);
  });

  it("says nothing when the walk could not finish", async () => {
    await page.setContent(`<button>A</button><button>B</button><div role="button">C</div>`);
    expect(await checkReachable(page, await walk(page, 1), ctx)).toEqual([]);
  });

  describe("review fixes (p2-s10)", () => {
    it("2.1.1 ignores the page behind an open modal <dialog>", async () => {
      const findings = await reachFindings(`
      <div role="button" style="cursor:pointer">Behind the dialog</div>
      <dialog id="dlg"><button>OK</button></dialog>
      <script>document.getElementById("dlg").showModal();</script>`);
      expect(findings).toEqual([]);
    });

    it("2.1.1 sees a focusable button inside a shadow host as reaching the host", async () => {
      const findings = await reachFindings(`
      <my-button role="button" id="host"></my-button>
      <script>
        document.getElementById("host").attachShadow({ mode: "open" }).innerHTML =
          "<button>Inside</button>";
      </script>`);
      expect(findings).toEqual([]);
    });
  });
});
