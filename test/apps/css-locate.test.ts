/** CSS mapping through a compiled stylesheet's source map (Next 16 / Turbopack). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { locateDeclaration } from "../../src/fix/css.ts";
import { Symbolicator } from "../../src/mapper/stack.ts";
import { type DevServer, startDevServer } from "../helpers/dev-server.ts";
import { FIXTURES } from "../helpers/fixtures.ts";

let server: DevServer;
const f = FIXTURES["next-shop"];
beforeAll(async () => {
  server = await startDevServer(f.dir, f.command, f.port);
});
afterAll(() => server?.stop());

describe("locateDeclaration on Next 16", () => {
  it("follows the compiled CSS chunk's source map back to app/style.css", async () => {
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext()).newPage();
      await page.goto(server.url, { waitUntil: "networkidle" });
      const found = await locateDeclaration(page, "header.site-header", "display", {
        staticFile: () => null,
        read: (file) => readFileSync(join(f.dir, file), "utf8"),
        symbolicator: new Symbolicator({ root: f.dir, origin: server.url }),
      });
      expect(found).toMatchObject({
        found: {
          file: "app/style.css",
          name: "display",
          value: "flex",
          selector: { text: ".site-header" },
        },
      });
    } finally {
      await browser.close();
    }
  });
});
