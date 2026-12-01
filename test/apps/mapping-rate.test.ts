/**
 * Phase 3's headline number, measured: scan every fixture in every mode and compare each finding's
 * mapping with hand-labelled answers (expected-locations.json next to each app).
 * Prints the table and writes it to test-results/mapping-rate.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config.ts";
import { crawl } from "../../src/crawl/crawler.ts";
import {
  type LocationLabel,
  type MappingScore,
  measureMapping,
  scoreTable,
} from "../../src/mapper/measure.ts";
import { startDevServer } from "../helpers/dev-server.ts";
import { FIXTURES } from "../helpers/fixtures.ts";
import { serveStatic } from "../helpers/static-server.ts";

const labels = (path: string) =>
  (JSON.parse(readFileSync(path, "utf8")) as { findings: LocationLabel[] }).findings;

const rows: { mode: string; score: MappingScore }[] = [];

async function scanApp(
  name: keyof typeof FIXTURES,
  options: { loader: boolean; root: boolean },
): Promise<MappingScore> {
  const f = FIXTURES[name];
  const env: Record<string, string> = options.loader ? {} : { R11Y_NO_LOADER: "1" };
  const server = await startDevServer(f.dir, f.command, f.port, { env });
  try {
    const config = parseConfig({
      url: server.url,
      ...(options.root ? { source: { root: f.dir } } : {}),
    });
    const result = await crawl(config);
    expect(result.complete).toBe(true);
    return measureMapping(result.findings, labels(`${f.dir}/expected-locations.json`));
  } finally {
    await server.stop();
  }
}

afterAll(() => {
  const table = scoreTable(rows);
  console.log(`\n${table}\n`);
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/mapping-rate.md", `${table}\n`);
});

describe("mapping rate on the fixture apps", () => {
  it("Next 16, loader + project root: every host right, every edit location offered", async () => {
    const score = await scanApp("next-shop", { loader: true, root: true });
    rows.push({ mode: "next-shop: loader + root", score });
    expect(score).toMatchObject({ unexpected: [], missing: [], wrongExact: 0 });
    expect(score.hostCorrect).toBe(score.hostChecked);
    expect(score.editFound).toBe(score.findings);
  });

  it("Next 16, root only (no loader): stacks alone, and honest about what a line cannot tell", async () => {
    const score = await scanApp("next-shop", { loader: false, root: true });
    rows.push({ mode: "next-shop: stacks only", score });
    expect(score).toMatchObject({ unexpected: [], missing: [], wrongExact: 0 });
    expect(score.byMethod.attribute).toBeUndefined();
    // The two badge images share one line: a stack gives the line, not which <img>, so both are
    // heuristic (never exact). Everything else is right.
    expect(score.byConfidence.heuristic).toBe(2);
    expect(score.hostCorrect).toBe(score.hostChecked - 2);
    expect(score.editFound).toBe(score.findings - 2);
  });

  it("Next 16, loader only (no root): hosts right, but no call sites", async () => {
    const score = await scanApp("next-shop", { loader: true, root: false });
    rows.push({ mode: "next-shop: loader only", score });
    expect(score).toMatchObject({ unexpected: [], missing: [], wrongExact: 0 });
    expect(score.hostCorrect).toBe(score.hostChecked);
    // Without call sites only the findings whose fix is the element itself are covered.
    expect(score.editFound).toBe(4);
  });

  it("Vite 8, plugin + root", async () => {
    const score = await scanApp("vite-shop", { loader: true, root: true });
    rows.push({ mode: "vite-shop: plugin + root", score });
    expect(score).toMatchObject({ unexpected: [], missing: [], wrongExact: 0 });
    expect(score.hostCorrect).toBe(score.hostChecked);
    expect(score.editFound).toBe(score.findings);
  });

  it("Vite 8, root only (no plugin)", async () => {
    const score = await scanApp("vite-shop", { loader: false, root: true });
    rows.push({ mode: "vite-shop: stacks only", score });
    expect(score).toMatchObject({ unexpected: [], missing: [], wrongExact: 0 });
    expect(score.hostCorrect).toBe(score.hostChecked);
    expect(score.editFound).toBe(score.findings);
  });

  it("Kestrel static demo, HTML locations: one fix lies elsewhere (the covering banner)", async () => {
    const server = await serveStatic("demo/kestrel-shop");
    try {
      const config = parseConfig({
        ...JSON.parse(readFileSync("demo/kestrel-shop/remedia11y.config.json", "utf8")),
        url: server.url,
        source: { static: "demo/kestrel-shop" },
      });
      const result = await crawl(config);
      const score = measureMapping(
        result.findings,
        labels("demo/kestrel-shop/expected-locations.json"),
      );
      rows.push({ mode: "kestrel (static HTML)", score });
      expect(score).toMatchObject({ unexpected: [], missing: [], wrongExact: 0 });
      expect(score.hostCorrect).toBe(score.hostChecked);
      // r11y-focus-not-obscured: the covered link is found, the banner to change is not.
      expect(score.editFound).toBe(score.findings - 1);
    } finally {
      await server.close();
    }
  });
});
