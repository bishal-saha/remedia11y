/**
 * Breadth-first, same-origin crawl. One page at a time; every page load and every state is a
 * fresh tab, so nothing a page or a click leaves behind leaks into the next scan.
 * Errors are recorded on the page, never thrown.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import type { Journey, ScanConfig } from "../config.ts";
import { runAxe } from "../engine/axe.ts";
import type { Finding } from "../model.ts";
import { discoverToggles, openToggle, runJourney, type Toggle } from "./states.ts";
import { normaliseUrl, resolveLinks, sameOrigin } from "./urls.ts";

export interface PageRecord {
  url: string;
  /** Link distance from the start URL; -1 = reached only by a scripted journey. */
  depth: number;
  status: "scanned" | "error";
  error?: string;
  /** Every state scanned on this page, "default" first. */
  states: string[];
  /** States that could not be opened or scanned ("toggle: Menu: <reason>"). */
  stateErrors: string[];
}

export interface ScanResult {
  startUrl: string;
  startedAt: string;
  finishedAt: string;
  pages: PageRecord[];
  findings: Finding[];
  /** maxPages stopped the crawl while links were still waiting. */
  limitHit: boolean;
  /** No page or state errors and no limit hit: only then may the register mark issues as gone. */
  complete: boolean;
}

export interface CrawlOptions {
  /** Reuse a browser (tests); otherwise Chromium is launched and closed here. */
  browser?: Browser;
  log?: (message: string) => void;
}

export async function crawl(config: ScanConfig, options: CrawlOptions = {}): Promise<ScanResult> {
  const startUrl = normaliseUrl(config.url);
  if (startUrl === null) throw new Error(`not an http(s) URL: ${config.url}`);
  const log = options.log ?? (() => {});
  const browser = options.browser ?? (await chromium.launch());
  const context = await browser.newContext({ viewport: config.viewport });
  const startedAt = new Date().toISOString();

  const pages: PageRecord[] = [];
  const findings: Finding[] = [];
  const queue: { url: string; depth: number }[] = [{ url: startUrl, depth: 0 }];
  const seen = new Set([startUrl]);

  try {
    while (queue.length > 0 && pages.length < config.maxPages) {
      const next = queue.shift() as { url: string; depth: number };
      if (pages.length > 0 && config.delayMs > 0) await sleep(config.delayMs);
      log(`scan ${next.url}`);
      const scan = await scanPage(context, next.url, next.depth, config, startUrl);
      pages.push(scan.record);
      findings.push(...scan.findings);
      if (scan.toggles.length > 0) {
        log(`  ${scan.toggles.length} interactive state(s)`);
        findings.push(...(await scanToggles(context, scan, config, startUrl)));
      }
      if (next.depth >= config.maxDepth) continue;
      for (const link of scan.links) {
        if (seen.has(link)) continue;
        seen.add(link);
        queue.push({ url: link, depth: next.depth + 1 });
      }
    }
    for (const journey of config.journeys) {
      log(`journey ${journey.name}`);
      findings.push(...(await scanJourney(context, journey, config, startUrl, pages, findings)));
    }
  } finally {
    await context.close();
    if (options.browser === undefined) await browser.close();
  }

  const limitHit = queue.length > 0;
  return {
    startUrl,
    startedAt,
    finishedAt: new Date().toISOString(),
    pages,
    findings,
    limitHit,
    complete: !limitHit && pages.every((p) => p.status === "scanned" && p.stateErrors.length === 0),
  };
}

interface PageScan {
  record: PageRecord;
  links: string[];
  toggles: Toggle[];
  findings: Finding[];
}

/** Default state: load, scan, collect links and the toggles worth opening. */
async function scanPage(
  context: BrowserContext,
  url: string,
  depth: number,
  config: ScanConfig,
  startUrl: string,
): Promise<PageScan> {
  const record: PageRecord = { url, depth, status: "scanned", states: [], stateErrors: [] };
  const page = await context.newPage();
  try {
    const response = await page.goto(url, { waitUntil: "load", timeout: config.timeoutMs });
    if (response !== null && response.status() >= 400) {
      return failed(record, `HTTP ${response.status()}`);
    }
    if (!sameOrigin(page.url(), startUrl)) {
      return failed(record, `redirected off the site to ${page.url()}`);
    }
    const findings = await runAxe(page, { pageUrl: url, state: "default" });
    record.states.push("default");
    const hrefs = await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href") ?? ""));
    const links = resolveLinks(hrefs, page.url(), startUrl, config.exclude);
    const toggles = config.autoStates ? await discoverToggles(page, config.maxStatesPerPage) : [];
    return { record, links, toggles, findings };
  } catch (error) {
    return failed(record, firstLine(error));
  } finally {
    await page.close();
  }
}

function failed(record: PageRecord, error: string): PageScan {
  record.status = "error";
  record.error = error;
  return { record, links: [], toggles: [], findings: [] };
}

function firstLine(error: unknown): string {
  return error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error);
}

/** ruleId + element path: the same problem on the same element, whatever state it was seen in. */
const elementKey = (f: Finding) => `${f.ruleId}|${f.ancestry.join(" | ")}`;

/** Keep only what a state adds: problems already present in the default state belong to it. */
function onlyNew(stateFindings: Finding[], known: readonly Finding[]): Finding[] {
  const seen = new Set(known.map(elementKey));
  return stateFindings.filter((f) => !seen.has(elementKey(f)));
}

/** Each toggle: fresh load, click, scan. A click that navigates away is not a state. */
async function scanToggles(
  context: BrowserContext,
  scan: PageScan,
  config: ScanConfig,
  startUrl: string,
): Promise<Finding[]> {
  const { record } = scan;
  const added: Finding[] = [];
  for (const toggle of scan.toggles) {
    const state = `toggle: ${toggle.name}`;
    await inState(context, record, state, config, async (page) => {
      await page.goto(record.url, { waitUntil: "load", timeout: config.timeoutMs });
      await openToggle(page, toggle, config.timeoutMs);
      if (normaliseUrl(page.url()) !== record.url || !sameOrigin(page.url(), startUrl)) {
        throw new Error(`the click navigated to ${page.url()}`);
      }
      const found = await runAxe(page, { pageUrl: record.url, state });
      added.push(...onlyNew(found, [...scan.findings, ...added]));
    });
  }
  return added;
}

/** A scripted journey attaches to the crawled page with the same URL, or adds a page record. */
async function scanJourney(
  context: BrowserContext,
  journey: Journey,
  config: ScanConfig,
  startUrl: string,
  pages: PageRecord[],
  known: readonly Finding[],
): Promise<Finding[]> {
  const url = normaliseUrl(journey.path, startUrl) as string;
  let record = pages.find((p) => p.url === url);
  if (record === undefined) {
    record = { url, depth: -1, status: "scanned", states: [], stateErrors: [] };
    pages.push(record);
  }
  const state = `journey: ${journey.name}`;
  let added: Finding[] = [];
  await inState(context, record, state, config, async (page) => {
    await page.goto(url, { waitUntil: "load", timeout: config.timeoutMs });
    await runJourney(page, journey, config.timeoutMs);
    const found = await runAxe(page, { pageUrl: url, state });
    added = onlyNew(
      found,
      known.filter((f) => f.pageUrl === url),
    );
  });
  return added;
}

/** Run one state in its own tab; a failure is recorded on the page, never thrown. */
async function inState(
  context: BrowserContext,
  record: PageRecord,
  state: string,
  config: ScanConfig,
  body: (page: Page) => Promise<void>,
): Promise<void> {
  if (config.delayMs > 0) await sleep(config.delayMs);
  const page = await context.newPage();
  try {
    await body(page);
    record.states.push(state);
  } catch (error) {
    record.stateErrors.push(`${state}: ${firstLine(error)}`);
  } finally {
    await page.close();
  }
}
