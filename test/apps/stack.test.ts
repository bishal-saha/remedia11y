/**
 * Method B on real dev servers: React's creation stacks, source-mapped, give every finding its
 * owner chain (call sites), Server Components included, and find the element's own line even
 * when the loader is not installed.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config.ts";
import { crawl, type ScanResult } from "../../src/crawl/crawler.ts";
import { type Finding, formatLocation } from "../../src/model.ts";
import { type DevServer, startDevServer } from "../helpers/dev-server.ts";
import { FIXTURES } from "../helpers/fixtures.ts";

/** "exact stack components/X.tsx:9:7 ← ProductCard@app/page.tsx:9:7" */
function describeSource(f: Finding): string {
  const s = f.source;
  if (s === undefined) return "unmapped";
  const host = s.host === null ? "-" : formatLocation(s.host);
  const owners = s.owners.map((o) => `${o.component}@${formatLocation(o.at)}`).join(" ← ");
  return `${s.confidence} ${s.method} ${host}${owners ? ` ← ${owners}` : ""}`;
}

const sourcesOf = (result: ScanResult, rule: string) =>
  result.findings
    .filter((f) => f.ruleId === rule && f.state === "default")
    .map(describeSource)
    .sort();

async function scanFixture(name: keyof typeof FIXTURES, env: Record<string, string> = {}) {
  const f = FIXTURES[name];
  const server: DevServer = await startDevServer(f.dir, f.command, f.port, { env });
  try {
    const config = parseConfig({ url: server.url, autoStates: false, source: { root: f.dir } });
    return await crawl(config);
  } finally {
    await server.stop();
  }
}

describe("Next 16 with the loader: attribute host + stack owners", () => {
  let result: ScanResult;
  beforeAll(async () => {
    result = await scanFixture("next-shop");
  });

  it("adds Server Component call sites to the exact host", () => {
    expect(sourcesOf(result, "image-alt")).toEqual([
      "exact attribute app/page.tsx:23:54 ← Badges@app/page.tsx:13:7",
      "exact attribute app/page.tsx:23:7 ← Badges@app/page.tsx:13:7",
      "exact attribute components/ProductCard.tsx:9:7 ← ProductCard@app/page.tsx:9:7",
    ]);
  });

  it("follows a shared Button to each place it is used", () => {
    expect(sourcesOf(result, "button-name")).toEqual([
      "exact attribute components/Button.tsx:6:5 ← Button@components/ProductCard.tsx:11:7 ← ProductCard@app/page.tsx:10:7",
      "exact attribute components/Button.tsx:6:5 ← Button@components/ProductCard.tsx:11:7 ← ProductCard@app/page.tsx:9:7",
    ]);
  });

  it("maps an element a library renders (next/link) to its call site", () => {
    // The layout is on both routes. Components Next itself renders (Home, RootLayout) have no
    // project frame, so the chain ends at the last call site in the project.
    expect(sourcesOf(result, "link-name")).toEqual([
      "call-site stack - ← LinkComponent@app/layout.tsx:17:13",
      "call-site stack - ← LinkComponent@app/layout.tsx:17:13",
    ]);
  });
});

describe("Next 16 without the loader: stacks alone", () => {
  let result: ScanResult;
  beforeAll(async () => {
    result = await scanFixture("next-shop", { R11Y_NO_LOADER: "1" });
  });

  it("still finds the exact host line, with the column from the JSX", () => {
    expect(sourcesOf(result, "image-alt")[0]).toMatch(
      /^exact stack components\/ProductCard\.tsx:9:7 ← ProductCard@app\/page\.tsx:9:7/,
    );
    expect(sourcesOf(result, "r11y-keyboard")[0]).toMatch(
      /^exact stack components\/Wishlist\.tsx:9:5 ← Wishlist@app\/page\.tsx:11:7/,
    );
  });
});

describe("Next 16 without the loader: two elements of one kind on one line", () => {
  let result: ScanResult;
  beforeAll(async () => {
    result = await scanFixture("next-shop", { R11Y_NO_LOADER: "1" });
  });

  it("gives the line as a guess, never as exact (review p3-s10)", () => {
    expect(sourcesOf(result, "image-alt").slice(1)).toEqual([
      "heuristic stack app/page.tsx:23 ← Badges@app/page.tsx:13:7",
      "heuristic stack app/page.tsx:23 ← Badges@app/page.tsx:13:7",
    ]);
  });
});

describe("Vite 8 without the plugin: stacks alone", () => {
  let result: ScanResult;
  beforeAll(async () => {
    result = await scanFixture("vite-shop", { R11Y_NO_LOADER: "1" });
  });

  it("maps client-only components through Vite's inline source maps", () => {
    expect(sourcesOf(result, "image-alt")).toEqual([
      "exact stack src/App.tsx:8:7 ← ProductCard@src/App.tsx:21:7 ← App@src/main.tsx:4:67",
    ]);
  });
});
