/**
 * Measure remedia11y on the apps in benchmarks/apps.json and publish the numbers by script.
 *
 *   node tools/benchmark.ts                    # every app: scan + mapping + fix (dry run)
 *   node tools/benchmark.ts --app kestrel      # one app (repeatable)
 *   node tools/benchmark.ts --no-fix           # scan and mapping only (fast)
 *   node tools/benchmark.ts --write            # also put the table into README.md
 *   node tools/benchmark.ts grade <sheet.csv>  # false-fix rate from a graded sheet
 *
 * Writes benchmarks/out/results.json, results.md and, per app, the verified fixes' evidence
 * bundles plus grading.csv (see docs/false-fix-rubric.md). The fixture apps need their own
 * dependencies first: npm ci --prefix fixtures/next-shop (and vite-shop).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { z } from "zod";
import { startServer } from "../src/ci/server.ts";
import { loadConfig, parseConfig, type ScanConfig } from "../src/config.ts";
import { runFix } from "../src/fix/runner.ts";
import { groupFindings } from "../src/group.ts";
import { VERSION } from "../src/index.ts";
import { type LocationLabel, measureMapping } from "../src/mapper/measure.ts";
import { serveStatic } from "../test/helpers/static-server.ts";
import { gradingSheet } from "./bench/grading.ts";
import { type AppResult, fixCounts, mappingCounts, renderResults } from "./bench/metrics.ts";
import { replaceBetweenMarkers } from "./bench/readme.ts";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, "benchmarks", "out");

const App = z.strictObject({
  name: z.string().regex(/^[a-z0-9-]+$/),
  about: z.string(),
  serve: z.union([
    z.strictObject({ static: z.string() }),
    z.strictObject({ command: z.array(z.string()).min(1), cwd: z.string(), port: z.int() }),
  ]),
  config: z.string().optional(),
  /** Project root for source mapping and fixes (dev-server apps). */
  source: z.string().optional(),
  labels: z.string().optional(),
});
const Manifest = z.strictObject({ comment: z.string().optional(), apps: z.array(App).min(1) });
type App = z.infer<typeof App>;

const at = (path: string) => resolve(ROOT, path);

async function runApp(app: App, options: { fix: boolean; browser: import("playwright").Browser }) {
  const served =
    "static" in app.serve
      ? await serveStatic(at(app.serve.static))
      : await startServer({
          cwd: at(app.serve.cwd),
          command: app.serve.command,
          url: `http://localhost:${app.serve.port}/`,
        });
  const started = Date.now();
  try {
    let config: ScanConfig =
      app.config !== undefined
        ? loadConfig(at(app.config), { url: served.url })
        : parseConfig({ url: served.url });
    if (app.source !== undefined) config = { ...config, source: { ...config.source, root: at(app.source) } };
    const dir = join(OUT, app.name);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });

    let scan: import("../src/crawl/crawler.ts").ScanResult;
    let fix: AppResult["fix"] = null;
    if (options.fix) {
      // The fix run scans first; its scan is the one measured (one crawl per app).
      const run = await runFix(config, {
        apply: false,
        stateDir: join(dir, "state"),
        browser: options.browser,
      });
      scan = run.scan;
      fix = fixCounts(run.outcomes, run.llm);
      writeFileSync(join(dir, "grading.csv"), gradingSheet(app.name, run.outcomes, run.patchDir));
    } else {
      const { crawl } = await import("../src/crawl/crawler.ts");
      scan = await crawl(config, { browser: options.browser });
    }
    const labels =
      app.labels === undefined
        ? null
        : measureMapping(
            scan.findings,
            (JSON.parse(readFileSync(at(app.labels), "utf8")) as { findings: LocationLabel[] }).findings,
          );
    const result: AppResult = {
      app: app.name,
      pages: scan.pages.length,
      states: scan.pages.reduce((n, p) => n + p.states.length, 0),
      complete: scan.complete,
      seconds: Math.round((Date.now() - started) / 1000),
      findings: scan.findings.length,
      issues: groupFindings(scan.findings).length,
      ...mappingCounts(scan.findings),
      labels,
      fix,
    };
    return result;
  } finally {
    "close" in served ? await served.close() : await served.stop();
  }
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === "grade") {
    const { gradeSheet, renderGrade } = await import("./bench/grading.ts");
    const file = argv[1];
    if (file === undefined) {
      console.error("usage: node tools/benchmark.ts grade <grading.csv> [more.csv…]");
      return 2;
    }
    const grades = argv.slice(1).map((f) => gradeSheet(readFileSync(f, "utf8"), f));
    process.stdout.write(renderGrade(grades));
    return 0;
  }
  const only = argv.flatMap((a, i) => (argv[i - 1] === "--app" ? [a] : []));
  const fix = !argv.includes("--no-fix");
  const manifest = Manifest.parse(JSON.parse(readFileSync(join(ROOT, "benchmarks/apps.json"), "utf8")));
  const apps = manifest.apps.filter((a) => only.length === 0 || only.includes(a.name));
  if (apps.length === 0) {
    console.error(`no such app; the manifest has: ${manifest.apps.map((a) => a.name).join(", ")}`);
    return 2;
  }
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const results: AppResult[] = [];
  try {
    for (const app of apps) {
      console.error(`benchmark: ${app.name} (${app.about})`);
      results.push(await runApp(app, { fix, browser }));
    }
  } finally {
    await browser.close();
  }
  const meta = { version: VERSION, date: new Date().toISOString().slice(0, 10), llm: false };
  const table = renderResults(results, meta);
  writeFileSync(join(OUT, "results.json"), `${JSON.stringify({ meta, results }, null, 2)}\n`);
  writeFileSync(join(OUT, "results.md"), table);
  process.stdout.write(table);
  if (argv.includes("--write")) {
    const readme = join(ROOT, "README.md");
    writeFileSync(readme, replaceBetweenMarkers(readFileSync(readme, "utf8"), "benchmark", table));
    console.error("README.md updated between the benchmark markers.");
  }
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
