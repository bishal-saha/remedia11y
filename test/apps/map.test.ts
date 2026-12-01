/** A real crawl of the Next fixture maps its findings to source lines (method A). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config.ts";
import { crawl } from "../../src/crawl/crawler.ts";
import { formatLocation } from "../../src/model.ts";
import { type DevServer, startDevServer } from "../helpers/dev-server.ts";
import { FIXTURES } from "../helpers/fixtures.ts";

let server: DevServer;
beforeAll(async () => {
  const f = FIXTURES["next-shop"];
  server = await startDevServer(f.dir, f.command, f.port);
});
afterAll(() => server?.stop());

describe("crawling the Next fixture", () => {
  it("maps host elements written in the project to their exact JSX", async () => {
    const result = await crawl(parseConfig({ url: server.url, autoStates: false }));
    const where = (rule: string) =>
      result.findings
        .filter((f) => f.ruleId === rule)
        .map(
          (f) => `${f.source?.confidence} ${f.source?.host ? formatLocation(f.source.host) : "-"}`,
        )
        .sort();
    expect(where("image-alt")).toEqual([
      "exact app/page.tsx:23:54",
      "exact app/page.tsx:23:7",
      "exact components/ProductCard.tsx:9:7",
    ]);
    expect(where("button-name")).toEqual([
      "exact components/Button.tsx:6:5",
      "exact components/Button.tsx:6:5",
    ]);
    expect(where("r11y-keyboard")).toEqual(["exact components/Wishlist.tsx:9:5"]);
    expect(where("label")).toEqual(["exact app/cart/page.tsx:6:7"]);
  });
});
