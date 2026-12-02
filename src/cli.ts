#!/usr/bin/env node
/**
 * remedia11y command line.
 *
 * Exit codes: 0 no issues · 1 issues found (ci: new issues or stale baseline entries) · 2 scan
 * incomplete (pages or states failed, or a limit was hit) · 3 bad arguments, bad config or an
 * unexpected error.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Command, InvalidArgumentError } from "commander";
import { ConfigError, loadConfig } from "./config.ts";
import { groupFindings } from "./group.ts";
import { VERSION } from "./index.ts";
import { type IssueStatus, Register } from "./register.ts";
import { plural, printable, renderSummary, toJson } from "./report.ts";

export const EXIT = { clean: 0, issues: 1, incomplete: 2, error: 3 } as const;
const DEFAULT_CONFIG = "remedia11y.config.json";
const DEFAULT_DB = ".remedia11y/register.db";
const DEFAULT_BASELINE = "remedia11y.baseline.json";

function positiveInt(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new InvalidArgumentError("expected a whole number");
  return n;
}

interface ScanOptions {
  config?: string;
  db: string;
  store: boolean;
  json?: string;
  maxPages?: number;
  maxDepth?: number;
  autoStates: boolean;
  quiet?: boolean;
  source?: string;
}

async function scanCommand(url: string | undefined, options: ScanOptions): Promise<number> {
  const configPath = options.config ?? (existsSync(DEFAULT_CONFIG) ? DEFAULT_CONFIG : undefined);
  const config = loadConfig(configPath, {
    url,
    maxPages: options.maxPages,
    maxDepth: options.maxDepth,
    // Commander sets autoStates=true unless --no-auto-states; only pass it when switched off.
    autoStates: options.autoStates ? undefined : false,
  });
  // --source replaces the config file's source root (relative to where the command runs).
  if (options.source !== undefined) config.source.root = resolve(options.source);
  const log = options.quiet ? undefined : (message: string) => console.error(message);
  // Loaded only when scanning: Playwright and axe take seconds to import, --help should not.
  const { crawl } = await import("./crawl/crawler.ts");
  const result = await crawl(config, log === undefined ? {} : { log });
  const issues = groupFindings(result.findings);

  // A failure to store or to write JSON must not throw away a finished crawl: report it, carry on.
  let failed = false;
  let summary: ReturnType<Register["recordScan"]> | undefined;
  if (options.store) {
    try {
      mkdirSync(dirname(options.db), { recursive: true });
      const register = new Register(options.db);
      try {
        summary = register.recordScan(result, issues);
      } finally {
        register.close();
      }
    } catch (error) {
      console.error(`could not update the register ${options.db}: ${String(error)}`);
      failed = true;
    }
  }
  const report = { version: VERSION, result, issues, ...(summary ? { summary } : {}) };
  process.stdout.write(renderSummary(report));
  if (options.json !== undefined) {
    try {
      writeFileSync(options.json, `${JSON.stringify(toJson(report), null, 2)}\n`);
    } catch (error) {
      console.error(`could not write ${options.json}: ${String(error)}`);
      failed = true;
    }
  }
  if (failed) return EXIT.error;
  if (!result.complete) return EXIT.incomplete;
  return issues.length > 0 ? EXIT.issues : EXIT.clean;
}

function issuesCommand(options: { db: string; status?: IssueStatus; csv?: boolean }): number {
  if (!existsSync(options.db)) {
    console.error(`no register at ${options.db}; run "remedia11y scan" first`);
    return EXIT.error;
  }
  const register = new Register(options.db);
  try {
    const filter = options.status ? { status: options.status } : {};
    if (options.csv) {
      process.stdout.write(register.exportCsv(filter));
      return EXIT.clean;
    }
    const rows = register.listIssues(filter);
    for (const row of rows) {
      const columns = [
        row.status.padEnd(9),
        (row.impact ?? "-").padEnd(9),
        row.ruleId.padEnd(18),
        plural(row.pages, "page").padEnd(9),
        row.fingerprint,
        row.examplePage,
        ...(row.prUrl === null ? [] : [row.prUrl]),
      ];
      process.stdout.write(`${printable(columns.join(" "))}\n`);
    }
    process.stdout.write(`${plural(rows.length, "issue")}\n`);
    return EXIT.clean;
  } finally {
    register.close();
  }
}

/** --max-cost: a number of US$ from 0 to 100 (NaN would switch the budget off). */
function costLimit(value: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new InvalidArgumentError("expected a number of US$ from 0 to 100");
  }
  return n;
}

interface FixCliOptions {
  config?: string;
  source?: string;
  apply?: boolean;
  allowDirty?: boolean;
  rule?: string[];
  lang?: string;
  llm?: boolean;
  llmModel?: string;
  maxCost?: number;
  maxPages?: number;
  quiet?: boolean;
}

async function fixCommand(url: string | undefined, options: FixCliOptions): Promise<number> {
  const configPath = options.config ?? (existsSync(DEFAULT_CONFIG) ? DEFAULT_CONFIG : undefined);
  const config = loadConfig(configPath, { url, maxPages: options.maxPages });
  if (options.source !== undefined) config.source.root = resolve(options.source);
  if (options.lang !== undefined) config.fix.lang = options.lang;
  const log = options.quiet ? undefined : (message: string) => console.error(message);
  const { runFix } = await import("./fix/runner.ts");
  const { renderFixReport } = await import("./fix/report.ts");
  let drafter: import("./llm/drafter.ts").TextDrafter | undefined;
  if (options.llm) {
    const { ClaudeDrafter } = await import("./llm/claude.ts");
    const model = options.llmModel ?? config.llm.model;
    drafter = new ClaudeDrafter(model === undefined ? {} : { model });
  }
  const run = await runFix(config, {
    ...(drafter === undefined
      ? {}
      : { drafter, maxCostUsd: options.maxCost ?? config.llm.maxCostUsd }),
    apply: options.apply ?? false,
    allowDirty: options.allowDirty ?? false,
    stateDir: dirname(DEFAULT_DB),
    ...(options.rule === undefined ? {} : { rules: options.rule }),
    ...(log === undefined ? {} : { log }),
  });
  process.stdout.write(renderFixReport(run, options.apply ?? false));
  return run.scan.complete ? EXIT.clean : EXIT.incomplete;
}

interface CiCliOptions {
  config?: string;
  baseline: string;
  source?: string;
  start?: string;
  startTimeout?: number;
  updateBaseline?: boolean;
  force?: boolean;
  comment?: boolean;
  pr?: number;
  allowIncomplete?: boolean;
  maxPages?: number;
  quiet?: boolean;
}

function ciConfig(url: string | undefined, options: CiCliOptions) {
  const configPath = options.config ?? (existsSync(DEFAULT_CONFIG) ? DEFAULT_CONFIG : undefined);
  const config = loadConfig(configPath, { url, maxPages: options.maxPages });
  if (options.source !== undefined) config.source.root = resolve(options.source);
  return config;
}

function ciOptions(options: CiCliOptions) {
  const log = options.quiet ? undefined : (message: string) => console.error(message);
  return {
    baselineFile: options.baseline,
    ...(options.start === undefined ? {} : { start: options.start }),
    ...(options.startTimeout === undefined ? {} : { startTimeoutMs: options.startTimeout * 1000 }),
    ...(log === undefined ? {} : { log }),
  };
}

async function baselineCommand(url: string | undefined, options: CiCliOptions): Promise<number> {
  const config = ciConfig(url, options);
  const { writeBaseline } = await import("./ci/run.ts");
  const result = await writeBaseline(config, {
    ...ciOptions(options),
    force: options.force ?? false,
  });
  console.log(`Wrote ${options.baseline}: ${plural(result.entries, "known issue")}. Commit it.`);
  if (!result.complete) {
    console.error(
      "warning: the scan was incomplete (some pages or states failed or a limit was hit)",
    );
    return EXIT.incomplete;
  }
  return EXIT.clean;
}

async function ciCommand(url: string | undefined, options: CiCliOptions): Promise<number> {
  const config = ciConfig(url, options);
  const { runCi, writeStepSummary } = await import("./ci/run.ts");
  const run = await runCi(config, {
    ...ciOptions(options),
    update: options.updateBaseline ?? false,
    allowIncomplete: options.allowIncomplete ?? false,
  });
  process.stdout.write(run.text);
  try {
    writeStepSummary(run.markdown);
  } catch (error) {
    console.error(`warning: could not write the job summary: ${String(error)}`);
  }
  if (options.comment) await postComment(run.markdown, options.pr);
  return { pass: EXIT.clean, fail: EXIT.issues, incomplete: EXIT.incomplete }[run.status];
}

/**
 * The CI report as the PR's one remedia11y comment. A comment that cannot be posted (a fork's
 * read-only token, no token) is a warning: the check's own result stands.
 */
async function postComment(markdown: string, pr: number | undefined): Promise<void> {
  const { findRepo, makeForge, prNumberFromEvent } = await import("./pr/github.ts");
  const { COMMENT_MARKER } = await import("./ci/report.ts");
  try {
    const number = pr ?? prNumberFromEvent();
    if (number === null) {
      console.error("warning: --comment: not a pull request run and no --pr given; no comment");
      return;
    }
    const forge = makeForge(findRepo(process.cwd(), "origin"));
    const done = await forge.upsertComment(number, COMMENT_MARKER, markdown);
    console.error(`comment ${done} on pull request #${number}`);
  } catch (error) {
    console.error(`warning: could not comment on the pull request: ${(error as Error).message}`);
  }
}

interface PrCliOptions {
  push?: boolean;
  base?: string;
  remote: string;
  images: boolean;
  only?: string[];
  db: string;
  quiet?: boolean;
}

async function prCommand(options: PrCliOptions): Promise<number> {
  const { runPr, renderPrReport } = await import("./pr/run.ts");
  // The fixes sit next to the register (both in the .remedia11y working folder).
  const fixesDir = resolve(dirname(options.db), "fixes");
  let forge: import("./pr/forge.ts").Forge | undefined;
  if (options.push) {
    const { findRepo, makeForge } = await import("./pr/github.ts");
    forge = makeForge(findRepo(process.cwd(), options.remote));
  }
  const log = options.quiet ? undefined : (message: string) => console.error(message);
  const run = await runPr({
    fixesDir,
    remote: options.remote,
    push: options.push ?? false,
    images: options.images,
    ...(options.base === undefined ? {} : { base: options.base }),
    ...(options.only === undefined ? {} : { only: options.only }),
    ...(forge === undefined ? {} : { forge }),
    ...(log === undefined ? {} : { log }),
  });
  process.stdout.write(renderPrReport(run, options.push ?? false));
  // Remember each PR on its issue in the register (when the issue is there).
  const withUrl = run.results.filter((r) => r.url !== undefined && r.status !== "skipped");
  if (withUrl.length > 0 && existsSync(options.db)) {
    try {
      const register = new Register(options.db);
      try {
        for (const r of withUrl) register.setPrUrl(r.fingerprint, r.url as string);
      } finally {
        register.close();
      }
    } catch (error) {
      console.error(`warning: could not update the register: ${String(error)}`);
    }
  }
  if (run.stopped !== undefined) return EXIT.incomplete;
  return run.results.some((r) => r.status === "skipped") ? EXIT.issues : EXIT.clean;
}

interface ReportCliOptions {
  db: string;
  site?: string;
  standard?: string[];
  format?: string[];
  out: string;
  config?: string;
}

async function reportCommand(options: ReportCliOptions): Promise<number> {
  const { writeReports, FORMATS, ALL_STANDARDS } = await import("./compliance/write.ts");
  const { isStandardId, STANDARDS } = await import("./compliance/standards.ts");
  if (!existsSync(options.db)) {
    console.error(`no register at ${options.db}; run "remedia11y scan" first`);
    return EXIT.error;
  }
  const standards = options.standard ?? [...ALL_STANDARDS];
  const bad = standards.filter((s) => !isStandardId(s));
  if (bad.length > 0) {
    console.error(`unknown standard ${bad.join(", ")}; use: ${Object.keys(STANDARDS).join(", ")}`);
    return EXIT.error;
  }
  const formats = options.format ?? [...FORMATS];
  const badFormat = formats.filter((f) => !(FORMATS as readonly string[]).includes(f));
  if (badFormat.length > 0) {
    console.error(`unknown format ${badFormat.join(", ")}; use: ${FORMATS.join(", ")}`);
    return EXIT.error;
  }
  // The config only tells which of remedia11y's own checks were switched off.
  const configPath = options.config ?? (existsSync(DEFAULT_CONFIG) ? DEFAULT_CONFIG : undefined);
  const checks = configPath === undefined ? undefined : loadConfig(configPath, {}).checks;
  const register = new Register(options.db);
  try {
    const written = writeReports(register, {
      outDir: options.out,
      ...(options.site === undefined ? {} : { site: options.site }),
      standards: standards as import("./compliance/standards.ts").StandardId[],
      formats: formats as import("./compliance/write.ts").Format[],
      ...(checks === undefined ? {} : { checks }),
    });
    const lines = [
      `Reports for ${written.site} in ${options.out}/: ${written.files.join(", ")}`,
      `${plural(written.openIssues, "open issue")}.`,
      ...written.summary.map(
        (s) =>
          `${STANDARDS[s.standard].short}: ${s.fails} failing, ${s.noFailures} tested without failures, ${s.notTested} not tested; every criterion needs manual review.`,
      ),
      ...(written.complete
        ? []
        : ["warning: the latest scan was incomplete (stated in every document)."]),
    ];
    process.stdout.write(`${lines.map(printable).join("\n")}\n`);
    return EXIT.clean;
  } finally {
    register.close();
  }
}

export function buildProgram(setExit: (code: number) => void): Command {
  const program = new Command()
    .name("remedia11y")
    .description("Find WCAG 2.2 issues in a running web app and track them in an issue register.")
    .version(VERSION)
    .exitOverride()
    .configureOutput({ writeErr: (text) => process.stderr.write(text) });

  program
    .command("scan")
    .description("crawl a site, open its interactive states and run accessibility checks")
    .argument("[url]", "start URL (or set url in the config file)")
    .option("-c, --config <file>", `config file (default: ${DEFAULT_CONFIG} if present)`)
    .option("--db <file>", "issue register file", DEFAULT_DB)
    .option("--no-store", "do not write to the issue register")
    .option("--json <file>", "also write the full result as JSON")
    .option("--max-pages <n>", "stop after this many pages", positiveInt)
    .option("--max-depth <n>", "follow links this many clicks deep", positiveInt)
    .option("--no-auto-states", "do not open menus, disclosures and dialogs automatically")
    .option("--source <dir>", "the site's source folder: map findings through React dev stacks")
    .option("-q, --quiet", "no progress lines on stderr")
    .action(async (url: string | undefined, options: ScanOptions) => {
      setExit(await scanCommand(url, options));
    });

  program
    .command("fix")
    .description("fix what a codemod can, verify every fix in the browser, keep only verified ones")
    .argument("[url]", "start URL (or set url in the config file)")
    .option("-c, --config <file>", `config file (default: ${DEFAULT_CONFIG} if present)`)
    .option("--source <dir>", "the site's source folder (or source.static in the config)")
    .option("--apply", "write the verified fixes to your files (default: patches only)")
    .option("--allow-dirty", "also edit files with uncommitted changes")
    .option("--rule <ids...>", "only these rules (e.g. color-contrast r11y-keyboard)")
    .option("--lang <tag>", "language for html-has-lang (default: what most pages use)")
    .option("--llm", "draft alt text, names and labels with Claude (needs an API key; costs money)")
    .option("--llm-model <id>", "model for --llm (default: claude-opus-5-5)")
    .option("--max-cost <usd>", "stop drafting after this many US$, 0-100 (default: 1)", costLimit)
    .option("--max-pages <n>", "stop after this many pages", positiveInt)
    .option("-q, --quiet", "no progress lines on stderr")
    .action(async (url: string | undefined, options: FixCliOptions) => {
      setExit(await fixCommand(url, options));
    });

  program
    .command("baseline")
    .description("scan and write the baseline of known issues for remedia11y ci (commit the file)")
    .argument("[url]", "start URL (or set url in the config file)")
    .option("-c, --config <file>", `config file (default: ${DEFAULT_CONFIG} if present)`)
    .option("--baseline <file>", "baseline file", DEFAULT_BASELINE)
    .option("--source <dir>", "the site's source folder (adds source lines to the entries)")
    .option("--start <command>", "start the app with this shell command first, stop it after")
    .option(
      "--start-timeout <s>",
      "seconds to wait for the app to answer (default: 120)",
      positiveInt,
    )
    .option("--force", "replace an existing baseline")
    .option("--max-pages <n>", "stop after this many pages", positiveInt)
    .option("-q, --quiet", "no progress lines on stderr")
    .action(async (url: string | undefined, options: CiCliOptions) => {
      setExit(await baselineCommand(url, options));
    });

  program
    .command("ci")
    .description("scan and compare with the baseline: fail on new issues and on stale entries")
    .argument("[url]", "start URL (or set url in the config file)")
    .option("-c, --config <file>", `config file (default: ${DEFAULT_CONFIG} if present)`)
    .option("--baseline <file>", "baseline file", DEFAULT_BASELINE)
    .option("--source <dir>", "the site's source folder (adds source lines to the report)")
    .option("--start <command>", "start the app with this shell command first, stop it after")
    .option(
      "--start-timeout <s>",
      "seconds to wait for the app to answer (default: 120)",
      positiveInt,
    )
    .option("--update-baseline", "accept this scan: remove stale entries, add new issues")
    .option("--allow-incomplete", "pass even when some pages or states could not be scanned")
    .option("--comment", "post the report as one comment on the pull request (GITHUB_TOKEN)")
    .option(
      "--pr <number>",
      "the pull request to comment on (default: from the Actions event)",
      positiveInt,
    )
    .option("--max-pages <n>", "stop after this many pages", positiveInt)
    .option("-q, --quiet", "no progress lines on stderr")
    .action(async (url: string | undefined, options: CiCliOptions) => {
      setExit(await ciCommand(url, options));
    });

  program
    .command("pr")
    .description(
      "one pull request per verified fix from the last remedia11y fix (dry run unless --push)",
    )
    .option("--push", "push the branches and open or update the pull requests (GITHUB_TOKEN)")
    .option(
      "--base <branch>",
      "branch to open the pull requests against (default: the remote's default)",
    )
    .option("--remote <name>", "git remote to push to", "origin")
    .option(
      "--no-images",
      "do not publish before/after pictures (they go on the remedia11y/evidence branch)",
    )
    .option("--only <fixes...>", "only these fixes (folder names like 01-color-contrast)")
    .option("--db <file>", "issue register file (records each PR's URL)", DEFAULT_DB)
    .option("-q, --quiet", "no progress lines on stderr")
    .action(async (options: PrCliOptions) => {
      setExit(await prCommand(options));
    });

  program
    .command("report")
    .description(
      "issue register report and conformance report skeletons (WCAG 2.2, EN 301 549) from the register",
    )
    .option("--db <file>", "issue register file", DEFAULT_DB)
    .option("--site <url>", "the site to report on (needed when the register has several)")
    .option("--standard <ids...>", "wcag22, en301549-v4, en301549-v3 (default: all three)")
    .option("--format <formats...>", "md, html, json (default: all three)")
    .option("--out <dir>", "folder to write the documents to", "remedia11y-report")
    .option(
      "-c, --config <file>",
      `config file, for the checks switched off (default: ${DEFAULT_CONFIG} if present)`,
    )
    .action(async (options: ReportCliOptions) => {
      setExit(await reportCommand(options));
    });

  program
    .command("init")
    .description("show how to set up source mapping for a project (changes nothing)")
    .argument("[dir]", "the project folder", ".")
    .action(async (dir: string) => {
      const { initInstructions } = await import("./init.ts");
      console.log(initInstructions(dir));
      setExit(EXIT.clean);
    });

  program
    .command("issues")
    .description("list the issues in the register")
    .option("--db <file>", "issue register file", DEFAULT_DB)
    .option("--status <status>", "open, reopened or gone")
    .option("--csv", "print the register as CSV")
    .action((options: { db: string; status?: IssueStatus; csv?: boolean }) => {
      setExit(issuesCommand(options));
    });

  return program;
}

/** Parse argv, run the command, return the exit code. Never calls process.exit itself. */
export async function main(argv: readonly string[]): Promise<number> {
  let code: number = EXIT.clean;
  try {
    await buildProgram((c) => {
      code = c;
    }).parseAsync([...argv], { from: "user" });
  } catch (error) {
    const commanderCode = (error as { code?: string }).code;
    if (commanderCode === "commander.helpDisplayed" || commanderCode === "commander.version") {
      return EXIT.clean;
    }
    if (commanderCode?.startsWith("commander.")) return EXIT.error;
    const known =
      error instanceof ConfigError ||
      [
        "BaselineError",
        "PrError",
        "GitError",
        "GitHubSetupError",
        "BundleError",
        "ForgeError",
        "ReportError",
      ].includes((error as Error)?.name);
    console.error(known ? (error as Error).message : `error: ${String(error)}`);
    return EXIT.error;
  }
  return code;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
