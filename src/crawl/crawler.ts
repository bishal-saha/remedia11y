/**
 * Breadth-first, same-origin crawl. One page at a time. Every page load and every state gets its
 * own browser context (cookies, storage, popups), so nothing a page or a click leaves behind can
 * change the next scan. Every tab has a time budget. Errors are recorded on the page, never thrown.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { type Browser, chromium, type Page } from "playwright";
import { checkReflow, REFLOW_VIEWPORT, runCustomChecks } from "../checks/index.ts";
import { AXE_VERSION, axeRules } from "../compliance/coverage.ts";
import type { Journey, ScanConfig } from "../config.ts";
import { type AxeLog, type PageContext, runAxe } from "../engine/axe.ts";
import { normaliseSelector } from "../group.ts";
import { type MappingContext, mappingContext, mapSources } from "../mapper/index.ts";
import type { Finding } from "../model.ts";
import { inDevOverlay } from "./dev-overlays.ts";
import { discoverToggles, openToggle, runJourney, type Toggle } from "./states.ts";
import { isExcluded, normaliseUrl, resolveLinks, sameOrigin } from "./urls.ts";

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
  /** Which checks really ran: what reports may say was tested (absent in results from before 0.1 phase 7). */
  coverage?: ScanCoverage;
}

export interface ScanCoverage {
  /** axe-core version used. */
  axe: string;
  /** axe rules asked to run (when any page was scanned) and remedia11y checks that finished at least once. */
  ran: string[];
  /** Rules that examined at least one element: passed, failed or could not decide. */
  applicable: string[];
  /** axe rule → elements it could not decide ("needs review"). */
  needsReview: Record<string, number>;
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
  const mapping = mappingContext(config.source, startUrl);
  const tabs: Tabs = {
    browser,
    config,
    axeLog: { applicable: new Set(), needsReview: new Map() },
    customRan: new Set(),
    ...(mapping === undefined ? {} : { mapping }),
  };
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
      const scan = await scanPage(tabs, next.url, next.depth, startUrl);
      pages.push(scan.record);
      findings.push(...scan.findings);
      if (scan.toggles.length > 0) {
        log(`  ${scan.toggles.length} interactive state(s)`);
        findings.push(...(await scanToggles(tabs, scan, startUrl)));
      }
      if (config.checks.reflow && scan.record.status === "scanned") {
        findings.push(...(await scanReflow(tabs, scan.record, startUrl)));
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
      findings.push(...(await scanJourney(tabs, journey, startUrl, pages, findings)));
    }
  } finally {
    if (options.browser === undefined) await browser.close();
  }

  const limitHit = queue.length > 0;
  const scanned = pages.some((p) => p.status === "scanned");
  const custom = [...tabs.customRan];
  const coverage: ScanCoverage = {
    axe: AXE_VERSION,
    ran: [...(scanned ? axeRules().map((r) => r.id) : []), ...custom].sort(),
    applicable: [...tabs.axeLog.applicable, ...custom].sort(),
    needsReview: Object.fromEntries([...tabs.axeLog.needsReview].sort()),
  };
  return {
    coverage,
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

interface Tabs {
  browser: Browser;
  config: ScanConfig;
  /** Filled while scanning: what really ran. */
  axeLog: AxeLog;
  customRan: Set<string>;
  /** Source mapping beyond the loader's attribute (config.source.root / .static). */
  mapping?: MappingContext;
}

/**
 * Run body in a new tab in its own browser context, within a time budget (load + checks + clicks).
 * Closing the context ends anything still running in it, including a hung page script.
 */
async function inTab<T>(
  tabs: Tabs,
  body: (page: Page) => Promise<T>,
  viewport = tabs.config.viewport,
): Promise<T> {
  const { browser, config } = tabs;
  const context = await browser.newContext({ viewport });
  const budgetMs = config.timeoutMs * 4;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`gave up after ${budgetMs} ms`)), budgetMs);
  });
  try {
    return await Promise.race([context.newPage().then(body), timeout]);
  } finally {
    clearTimeout(timer);
    await context.close();
  }
}

/** Default state: load, scan, collect links and the toggles worth opening. */
async function scanPage(
  tabs: Tabs,
  url: string,
  depth: number,
  startUrl: string,
): Promise<PageScan> {
  const { config } = tabs;
  const record: PageRecord = { url, depth, status: "scanned", states: [], stateErrors: [] };
  try {
    return await inTab(tabs, async (page) => {
      const response = await page.goto(url, { waitUntil: "load", timeout: config.timeoutMs });
      if (response !== null && response.status() >= 400) {
        return failed(record, `HTTP ${response.status()}`);
      }
      if (!sameOrigin(page.url(), startUrl)) {
        return failed(record, `redirected off the site to ${page.url()}`);
      }
      const findings = await axe(page, { pageUrl: url, state: "default" }, tabs);
      record.states.push("default");
      const hrefs = await page.$$eval("a[href]", (as) =>
        as.map((a) => a.getAttribute("href") ?? ""),
      );
      const links = resolveLinks(hrefs, page.url(), startUrl, config.exclude);
      const toggles = config.autoStates ? await discoverToggles(page, config.maxStatesPerPage) : [];
      // Last: the keyboard walk presses keys and moves focus.
      findings.push(
        ...(await customChecks(page, { pageUrl: url, state: "default" }, tabs, record)),
      );
      return { record, links, toggles, findings };
    });
  } catch (error) {
    record.states = [];
    return failed(record, firstLine(error));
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

/**
 * The same problem on the same element, whatever state it was seen in. Positions are ignored
 * (opening a menu can shift nth-child indexes); the element's own markup keeps siblings apart.
 */
const elementKey = (f: Finding) =>
  `${f.ruleId}|${f.ancestry.map(normaliseSelector).join(" | ")}|${f.html}`;

/** Keep only what a state adds: problems already present in the default state belong to it. */
function onlyNew(stateFindings: Finding[], known: readonly Finding[]): Finding[] {
  const seen = new Set(known.map(elementKey));
  return stateFindings.filter((f) => !seen.has(elementKey(f)));
}

/** "toggle: More", then "toggle: More (2)": two controls with one name stay two states. */
export function stateLabels(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? `toggle: ${name}` : `toggle: ${name} (${n})`;
  });
}

/** Each toggle: fresh load, click, scan. A click that navigates away is not a state. */
async function scanToggles(tabs: Tabs, scan: PageScan, startUrl: string): Promise<Finding[]> {
  const { config } = tabs;
  const { record } = scan;
  const added: Finding[] = [];
  const labels = stateLabels(scan.toggles.map((t) => t.name));
  for (const [i, toggle] of scan.toggles.entries()) {
    const state = labels[i] as string;
    await inState(tabs, record, state, async (page) => {
      await page.goto(record.url, { waitUntil: "load", timeout: config.timeoutMs });
      await openToggle(page, toggle, config.timeoutMs);
      if (normaliseUrl(page.url()) !== record.url || !sameOrigin(page.url(), startUrl)) {
        throw new Error(`the click navigated to ${page.url()}`);
      }
      const ctx = { pageUrl: record.url, state };
      const found = [
        ...(await axe(page, ctx, tabs)),
        ...(await customChecks(page, ctx, tabs, record)),
      ];
      added.push(...onlyNew(found, [...scan.findings, ...added]));
    });
  }
  return added;
}

/** A scripted journey attaches to the crawled page with the same URL, or adds a page record. */
async function scanJourney(
  tabs: Tabs,
  journey: Journey,
  startUrl: string,
  pages: PageRecord[],
  known: readonly Finding[],
): Promise<Finding[]> {
  const { config } = tabs;
  const url = normaliseUrl(journey.path, startUrl);
  const state = `journey: ${journey.name}`;
  // Config validation already refuses paths such as "//other.site"; this is the second lock.
  if (url === null || !sameOrigin(url, startUrl) || isExcluded(url, config.exclude)) {
    const record = pages.find((p) => p.url === startUrl) ?? pages[0];
    record?.stateErrors.push(
      `${state}: path ${journey.path} is outside the scanned site or excluded`,
    );
    return [];
  }
  let record = pages.find((p) => p.url === url);
  if (record === undefined) {
    record = { url, depth: -1, status: "scanned", states: [], stateErrors: [] };
    pages.push(record);
  }
  let added: Finding[] = [];
  await inState(tabs, record, state, async (page) => {
    await page.goto(url, { waitUntil: "load", timeout: config.timeoutMs });
    if (!sameOrigin(page.url(), startUrl))
      throw new Error(`redirected off the site to ${page.url()}`);
    await runJourney(page, journey, config.timeoutMs);
    if (!sameOrigin(page.url(), startUrl))
      throw new Error(`the journey left the site: ${page.url()}`);
    const ctx = { pageUrl: url, state };
    const found = [
      ...(await axe(page, ctx, tabs)),
      ...(await customChecks(page, ctx, tabs, record as PageRecord)),
    ];
    added = onlyNew(
      found,
      known.filter((f) => f.pageUrl === url),
    );
  });
  return added;
}

/** Run one state in its own tab; a failure is recorded on the page, never thrown. */
async function inState(
  tabs: Tabs,
  record: PageRecord,
  state: string,
  body: (page: Page) => Promise<void>,
  viewport = tabs.config.viewport,
): Promise<void> {
  if (tabs.config.delayMs > 0) await sleep(tabs.config.delayMs);
  try {
    await inTab(tabs, body, viewport);
    record.states.push(state);
  } catch (error) {
    record.stateErrors.push(`${state}: ${firstLine(error)}`);
  }
}

export const REFLOW_STATE = `viewport: ${REFLOW_VIEWPORT.width}px`;

/** 1.4.10: the page again, in a 320 CSS px wide window, in its own tab. */
async function scanReflow(tabs: Tabs, record: PageRecord, startUrl: string): Promise<Finding[]> {
  const { config } = tabs;
  let found: Finding[] = [];
  await inState(
    tabs,
    record,
    REFLOW_STATE,
    async (page) => {
      await page.goto(record.url, { waitUntil: "load", timeout: config.timeoutMs });
      if (!sameOrigin(page.url(), startUrl)) {
        throw new Error(`redirected off the site to ${page.url()}`);
      }
      found = await mapSources(
        page,
        await checkReflow(page, { pageUrl: record.url, state: REFLOW_STATE }),
        tabs.mapping,
      );
      tabs.customRan.add("r11y-reflow");
    },
    REFLOW_VIEWPORT,
  );
  return found;
}

/**
 * The keyboard and focus checks, inside a state that axe has already scanned. They get half of the
 * tab's time budget, and anything that goes wrong is recorded on the page instead of thrown, so
 * it can never take axe's findings for the page down with it. An unfinished walk is recorded too:
 * the scan is then incomplete, so the register will not mark issues past that point as gone.
 */
async function customChecks(
  page: Page,
  ctx: { pageUrl: string; state: string },
  tabs: Tabs,
  record: PageRecord,
): Promise<Finding[]> {
  const { config } = tabs;
  try {
    const result = await runCustomChecks(page, ctx, {
      ...config,
      deadline: Date.now() + config.timeoutMs * 2,
    });
    if (result.unfinished !== undefined)
      record.stateErrors.push(`${ctx.state}: ${result.unfinished}`);
    else {
      // A finished walk tested the state with every check that is switched on.
      if (config.checks.keyboard) tabs.customRan.add("r11y-keyboard").add("r11y-no-keyboard-trap");
      if (config.checks.focusVisible) tabs.customRan.add("r11y-focus-visible");
      if (config.checks.focusNotObscured) tabs.customRan.add("r11y-focus-not-obscured");
    }
    return await mapSources(
      page,
      result.findings.filter((f) => !inDevOverlay(f)),
      tabs.mapping,
    );
  } catch (error) {
    record.stateErrors.push(`${ctx.state}: keyboard and focus checks failed: ${firstLine(error)}`);
    return [];
  }
}

/** axe on the page as it is now, each finding mapped to source while its element still exists. */
async function axe(page: Page, ctx: PageContext, tabs: Tabs): Promise<Finding[]> {
  const found = (await runAxe(page, ctx, tabs.axeLog)).filter((f) => !inDevOverlay(f));
  return mapSources(page, found, tabs.mapping);
}
