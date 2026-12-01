import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mapByAttribute, parseSourceAttribute } from "../../src/mapper/map.ts";
import type { Finding, SourceMapping } from "../../src/model.ts";

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
  page = await (await browser.newContext()).newPage();
});
afterAll(() => browser.close());

const finding = (target: string[]): Finding => ({
  ruleId: "image-alt",
  impact: "critical",
  wcag: { criteria: ["1.1.1"], level: "A", version: "2.0", en301549: [], bestPractice: false },
  help: "",
  helpUrl: "",
  pageUrl: "http://fixture.test/",
  state: "default",
  target,
  ancestry: target,
  html: "<img>",
  summary: "",
});

describe("mapByAttribute", () => {
  it("reads the element's own attribute as exact, an ancestor's as heuristic", async () => {
    await page.setContent(`
      <main data-r11y-src="app/page.tsx:5:5">
        <img id="own" data-r11y-src="components/Card.tsx:8:7" src="data:,">
        <div class="lib"><img id="inside-library" src="data:,"></div>
      </main>
      <img id="unmapped" src="data:,">
      <div id="host"></div>
      <script>
        document.getElementById("host").attachShadow({ mode: "open" }).innerHTML =
          '<img id="in-shadow" data-r11y-src="components/Widget.tsx:3:5" src="data:,">';
      </script>`);
    const mapped = await mapByAttribute(page, [
      finding(["#own"]),
      finding(["#inside-library"]),
      finding(["#unmapped"]),
      finding(["#host >>> #in-shadow"]),
      finding(["#gone"]),
      finding(["iframe", "#in-a-frame"]),
    ]);
    expect(mapped.map((f) => f.source)).toEqual([
      {
        confidence: "exact",
        method: "attribute",
        host: { file: "components/Card.tsx", line: 8, column: 7 },
        owners: [],
      },
      {
        confidence: "heuristic",
        method: "ancestor",
        host: { file: "app/page.tsx", line: 5, column: 5 },
        owners: [],
      },
      undefined,
      {
        confidence: "exact",
        method: "attribute",
        host: { file: "components/Widget.tsx", line: 3, column: 5 },
        owners: [],
      },
      undefined,
      undefined,
    ]);
  });

  it("keeps findings that are already mapped as they are", async () => {
    await page.setContent(`<img id="x" data-r11y-src="a.tsx:1:1" src="data:,">`);
    const source: SourceMapping = {
      confidence: "exact",
      method: "html",
      host: { file: "index.html", line: 3, column: 1 },
      owners: [],
    };
    const [out] = await mapByAttribute(page, [{ ...finding(["#x"]), source }]);
    expect(out?.source).toBe(source);
  });
});

describe("parseSourceAttribute", () => {
  it("accepts project-relative file:line:col only (the value comes from the page)", () => {
    expect(parseSourceAttribute("src/App.tsx:24:7")).toEqual({
      file: "src/App.tsx",
      line: 24,
      column: 7,
    });
    for (const bad of [
      null,
      "",
      "App.tsx:24",
      "/etc/passwd:1:1",
      "../secret.ts:1:1",
      "a/../../b:1:1",
    ]) {
      expect(parseSourceAttribute(bad)).toBeNull();
    }
  });
});
