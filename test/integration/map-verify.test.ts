/** With a project root, the loader's attribute is checked against the code (review p3-s10). */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mappingContext, mapSources } from "../../src/mapper/index.ts";
import type { Finding } from "../../src/model.ts";

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
  page = await (await browser.newContext()).newPage();
});
afterAll(() => browser.close());

const root = mkdtempSync(join(tmpdir(), "r11y-verify-"));
mkdirSync(join(root, "components"));
writeFileSync(
  join(root, "components/Card.tsx"),
  'export const Card = () => (\n  <article>\n    <img src="/x.svg" />\n  </article>\n);\n',
);

const finding = (id: string): Finding => ({
  ruleId: "image-alt",
  impact: "critical",
  wcag: { criteria: ["1.1.1"], level: "A", version: "2.0", en301549: [], bestPractice: false },
  help: "",
  helpUrl: "",
  pageUrl: "http://localhost:4999/",
  state: "default",
  target: [`#${id}`],
  ancestry: ["html > body > img"],
  html: `<img id="${id}" src="/x.svg">`,
  summary: "",
});

describe("attribute verification", () => {
  it("keeps exact when the file has that <img> at that line and column, downgrades otherwise", async () => {
    await page.setContent(`
      <img id="right" data-r11y-src="components/Card.tsx:3:5" src="data:,">
      <img id="wrong-column" data-r11y-src="components/Card.tsx:3:9" src="data:,">
      <img id="other-base" data-r11y-src="apps/web/components/Card.tsx:3:5" src="data:,">`);
    const context = mappingContext({ root }, "http://localhost:4999/");
    const mapped = await mapSources(
      page,
      [finding("right"), finding("wrong-column"), finding("other-base")],
      context,
    );
    expect(mapped.map((f) => `${f.source?.confidence} ${f.source?.method}`)).toEqual([
      "exact attribute",
      "heuristic attribute",
      "heuristic attribute",
    ]);
  });
});
