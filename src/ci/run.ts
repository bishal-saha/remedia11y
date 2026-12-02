/**
 * `remedia11y baseline` and `remedia11y ci`: scan, then write or compare the baseline.
 *
 * ci never records anything in the issue register (a CI machine's register is thrown away) and
 * never changes a file except the baseline, and that only with --update-baseline.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Browser } from "playwright";
import type { ScanConfig } from "../config.ts";
import type { ScanResult } from "../crawl/crawler.ts";
import { groupFindings } from "../group.ts";
import { VERSION } from "../index.ts";
import {
  BaselineError,
  compareBaseline,
  createBaseline,
  parseBaseline,
  serialiseBaseline,
  updateBaseline,
} from "./baseline.ts";
import {
  type CiReport,
  type CiStatus,
  ciStatus,
  renderCiMarkdown,
  renderCiText,
} from "./report.ts";
import { type AppServer, startServer } from "./server.ts";

export const TOOL = `remedia11y ${VERSION}`;

export interface CiOptions {
  baselineFile: string;
  /** Shell command that starts the app; stopped again when the scan is done. */
  start?: string;
  startTimeoutMs?: number;
  /** Folder to run `start` in. */
  cwd?: string;
  update?: boolean;
  allowIncomplete?: boolean;
  log?: (message: string) => void;
  browser?: Browser;
}

export interface CiRun {
  report: CiReport;
  text: string;
  markdown: string;
  ok: boolean;
  status: CiStatus;
}

/** Scan with the app started first when asked, and stopped whatever happens. */
async function scanWith(config: ScanConfig, options: CiOptions): Promise<ScanResult> {
  let server: AppServer | undefined;
  if (options.start !== undefined) {
    options.log?.(`starting the app: ${options.start}`);
    server = await startServer({
      cwd: options.cwd ?? process.cwd(),
      command: options.start,
      url: config.url,
      ...(options.startTimeoutMs === undefined ? {} : { timeoutMs: options.startTimeoutMs }),
    });
  }
  try {
    const { crawl } = await import("../crawl/crawler.ts");
    return await crawl(config, {
      ...(options.browser === undefined ? {} : { browser: options.browser }),
      ...(options.log === undefined ? {} : { log: options.log }),
    });
  } finally {
    await server?.stop();
  }
}

function requireScanned(scan: ScanResult): void {
  if (!scan.pages.some((p) => p.status === "scanned")) {
    const first = scan.pages[0]?.error ?? "no page answered";
    throw new BaselineError(`no page could be scanned (${first}); is the app running?`);
  }
}

export async function writeBaseline(
  config: ScanConfig,
  options: CiOptions & { force?: boolean },
): Promise<{ entries: number; complete: boolean }> {
  if (existsSync(options.baselineFile) && !options.force) {
    throw new BaselineError(
      `${options.baselineFile} exists; use "remedia11y ci --update-baseline" to change it (or --force to start over)`,
    );
  }
  const scan = await scanWith(config, options);
  requireScanned(scan);
  const baseline = createBaseline(groupFindings(scan.findings), config.url, TOOL);
  writeFileSync(options.baselineFile, serialiseBaseline(baseline));
  return { entries: baseline.entries.length, complete: scan.complete };
}

export async function runCi(config: ScanConfig, options: CiOptions): Promise<CiRun> {
  if (!existsSync(options.baselineFile)) {
    throw new BaselineError(
      `no baseline at ${options.baselineFile}; create one with "remedia11y baseline" and commit it`,
    );
  }
  const baseline = parseBaseline(readFileSync(options.baselineFile, "utf8"), options.baselineFile);
  const scan = await scanWith(config, options);
  requireScanned(scan);
  const comparison = compareBaseline(baseline, groupFindings(scan.findings), scan);
  const update = options.update === true;
  if (update) {
    writeFileSync(
      options.baselineFile,
      serialiseBaseline(updateBaseline(baseline, comparison, config.url, TOOL)),
    );
  }
  const report: CiReport = {
    comparison,
    pages: scan.pages,
    complete: scan.complete,
    baselineFile: options.baselineFile,
    updated: update,
    allowIncomplete: options.allowIncomplete === true,
  };
  return {
    report,
    text: renderCiText(report),
    markdown: renderCiMarkdown(report),
    ok: ciStatus(report) === "pass",
    status: ciStatus(report),
  };
}

/** GitHub Actions: add the Markdown report to the job's summary page, when there is one. */
export function writeStepSummary(markdown: string, env = process.env): boolean {
  const file = env.GITHUB_STEP_SUMMARY;
  if (file === undefined || file === "") return false;
  appendFileSync(file, `${markdown}\n`);
  return true;
}
