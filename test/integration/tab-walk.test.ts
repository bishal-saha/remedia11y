import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

const targets = (result: Awaited<ReturnType<typeof walk>>) =>
  result.analysis.stops.map((key) => result.stops.get(key)?.element.target[0]);

describe("walk", () => {
  it("visits every focusable element once, in Tab order, and stops after wrapping", async () => {
    await page.setContent(`
      <a href="#x" id="first">First</a>
      <button>Second</button>
      <span tabindex="0" id="third">Third</span>
      <button tabindex="-1">Not in the Tab order</button>
      <input id="fourth">`);
    const result = await walk(page, 50);
    expect(result.analysis.kind).toBe("cycle");
    expect(targets(result)).toEqual([
      "#first",
      "html > body > button:nth-child(2)",
      "#third",
      "#fourth",
    ]);
    expect(result.presses).toBe(6); // four stops, <body>, first again
  });

  it("ends straight away on a page with nothing to focus", async () => {
    await page.setContent("<p>Only text.</p>");
    const result = await walk(page, 50);
    expect(result.analysis).toEqual({ kind: "cycle", stops: [] });
    expect(result.presses).toBe(2);
  });

  it("describes elements inside an open shadow root with a >>> hop", async () => {
    await page.setContent(`<div id="host"></div><script>
      document.getElementById("host").attachShadow({ mode: "open" }).innerHTML =
        '<button id="inner">In the shadow</button>';
    </script>`);
    const result = await walk(page, 10);
    const stop = result.stops.get(result.analysis.stops[0] as number);
    expect(stop?.element.target).toEqual(["#host >>> #inner"]);
    expect(stop?.element.ancestry).toEqual(["html > body > div:nth-child(1) >>> button"]);
  });

  it("stops at the limit and says the walk is unfinished", async () => {
    await page.setContent(Array.from({ length: 10 }, (_, i) => `<button>B${i}</button>`).join(""));
    const result = await walk(page, 4);
    expect(result.analysis.kind).toBe("unfinished");
    expect(result.analysis.stops).toHaveLength(4);
  });

  it("calls onStop once per element, while it has focus", async () => {
    await page.setContent("<button>A</button><button>B</button>");
    const focused: string[] = [];
    await walk(page, 10, async () => {
      focused.push(await page.evaluate(() => document.activeElement?.textContent ?? ""));
    });
    expect(focused).toEqual(["A", "B"]);
  });
});
