import { readFileSync } from "node:fs";
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collectContext, excerpt } from "../../src/llm/context.ts";
import type { Finding } from "../../src/model.ts";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

let browser: Browser;
let server: StaticServer;
beforeAll(async () => {
  browser = await chromium.launch();
  server = await serveStatic("demo/kestrel-shop");
});
afterAll(async () => {
  await browser.close();
  await server.close();
});

describe("collectContext", () => {
  it("gathers the crop, nearby text, title and the source lines around the element", async () => {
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
    expect(request.pageTitle).toBe("Ridge Trail Boot · Kestrel Outfitters");
    expect(request.nearbyText).toContain("Ridge Trail Boot");
    expect(
      Buffer.from(request.image ?? "", "base64")
        .subarray(1, 4)
        .toString(),
    ).toBe("PNG");
    expect(request.source?.startLine).toBe(16);
    expect(request.source?.text).toContain('class="product-photo"');
    expect(request.callSite).toBeUndefined();
  });
});

describe("excerpt", () => {
  it("takes up to 12 lines either side, clamped to the file", () => {
    const text = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
    expect(excerpt(text, 3)).toMatchObject({ startLine: 1 });
    expect(excerpt(text, 20).text.split("\n")).toHaveLength(23); // lines 8–30
  });
});
