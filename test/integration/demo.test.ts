/**
 * Acceptance (phases 1 and 2): a full scan of the Kestrel demo shop finds exactly the seeded issues,
 * axe's and remedia11y's own, in exactly the states they live in, grouped into exactly the expected
 * number of issues.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";
import { crawl, type ScanResult } from "../../src/crawl/crawler.ts";
import { groupFindings } from "../../src/group.ts";
import { type StaticServer, serveStatic } from "../helpers/static-server.ts";

interface Expected {
  issues: number;
  occurrences: { rule: string; page: string; state: string; count: number }[];
}
const expected = JSON.parse(
  readFileSync(new URL("../../demo/kestrel-shop/expected-issues.json", import.meta.url), "utf8"),
) as Expected;

let server: StaticServer;
let result: ScanResult;
beforeAll(async () => {
  server = await serveStatic("demo/kestrel-shop");
  // The demo's own config, pointed at this test's port.
  result = await crawl(loadConfig("demo/kestrel-shop/remedia11y.config.json", { url: server.url }));
});
afterAll(() => server.close());

const key = (rule: string, page: string, state: string) => `${rule} ${page} [${state}]`;

describe("full scan of the Kestrel demo shop", () => {
  it("is complete", () => {
    expect(result.pages.map((p) => [new URL(p.url).pathname, p.status, p.stateErrors])).toEqual([
      ["/", "scanned", []],
      ["/category.html", "scanned", []],
      ["/product.html", "scanned", []],
      ["/cart.html", "scanned", []],
      ["/contact.html", "scanned", []],
    ]);
    expect(result.complete).toBe(true);
    // Every page is also checked for reflow in a 320 px window.
    expect(result.pages.every((p) => p.states.includes("viewport: 320px"))).toBe(true);
  });

  it("finds exactly the seeded occurrences", () => {
    const actual: Record<string, number> = {};
    for (const f of result.findings) {
      const k = key(f.ruleId, new URL(f.pageUrl).pathname, f.state);
      actual[k] = (actual[k] ?? 0) + 1;
    }
    const wanted = Object.fromEntries(
      expected.occurrences.map((o) => [key(o.rule, o.page, o.state), o.count]),
    );
    expect(actual).toEqual(wanted);
  });

  it("groups them into the expected issues", () => {
    const issues = groupFindings(result.findings);
    expect(issues).toHaveLength(expected.issues);
    const pagesOf = (rule: string) =>
      issues
        .filter((i) => i.ruleId === rule)
        .map((i) => i.pages)
        .sort();
    // Each HTML file is edited separately: the footer link and the menu link, copied into five
    // files, are ten issues on one page each.
    expect(pagesOf("link-name")).toEqual(Array(10).fill(1));
    expect(pagesOf("image-alt")).toEqual([1, 1, 1]);
  });

  it("maps every finding to its line in the HTML file (exact)", () => {
    const unmapped = result.findings.filter(
      (f) => f.source?.confidence !== "exact" || f.source.method !== "html",
    );
    expect(unmapped).toEqual([]);
    const photo = result.findings.find(
      (f) =>
        f.ruleId === "image-alt" && f.pageUrl.endsWith("/product.html") && f.state === "default",
    );
    expect(photo?.source?.host).toEqual({ file: "product.html", line: 28, column: 5 });
  });
});
