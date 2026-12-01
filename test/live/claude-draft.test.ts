/**
 * One real call to Claude, on the demo's product photo. Skipped unless R11Y_LIVE=1 (it costs money
 * and needs credentials): R11Y_LIVE=1 npx vitest run --config vitest.integration.config.ts test/live
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { ClaudeDrafter } from "../../src/llm/claude.ts";
import { collectContext } from "../../src/llm/context.ts";
import { rejectDraft } from "../../src/llm/drafter.ts";
import type { Finding } from "../../src/model.ts";
import { serveStatic } from "../helpers/static-server.ts";

describe.skipIf(!process.env.R11Y_LIVE)("Claude drafts the product photo's alt text (live)", () => {
  it("returns a usable draft for under US$0.05", async () => {
    const server = await serveStatic("demo/kestrel-shop");
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext()).newPage();
      await page.goto(`${server.url}product.html`);
      const finding = {
        ruleId: "image-alt",
        pageUrl: `${server.url}product.html`,
        html: '<img src="boot.svg" class="product-photo" width="300" height="300">',
      } as Finding;
      const request = await collectContext(page, ".product-photo", finding, "alt", {
        host: { file: "product.html", line: 28, column: 5 },
        read: (file) => readFileSync(`demo/kestrel-shop/${file}`, "utf8"),
      });
      const result = await new ClaudeDrafter().draft(request);
      console.log(JSON.stringify(result, null, 2));
      expect(result.failed).toBeUndefined();
      expect(rejectDraft(result.draft as NonNullable<typeof result.draft>, request)).toBeNull();
      expect(result.costUsd).toBeLessThan(0.05);
    } finally {
      await browser.close();
      await server.close();
    }
  }, 120_000);
});
