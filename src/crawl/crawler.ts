/**
 * Breadth-first, same-origin crawl. One page at a time; every page load is a fresh tab, so a
 * page cannot leave state behind for the next one. Errors are recorded, never thrown.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { type Browser, type BrowserContext, chromium } from "playwright";
import type { ScanConfig } from "../config.ts";
import { runAxe } from "../engine/axe.ts";
import type { Finding } from "../model.ts";
import { normaliseUrl, resolveLinks, sameOrigin } from "./urls.ts";

export interface PageRecord {
  url: string;
  depth: number;
  status: "scanned" | "error";
  error?: string;
  /** Every state scanned on this page, "default" first. */
  states: string[];
}

export interface ScanResult {
  startUrl: string;
  startedAt: string;
  finishedAt: string;
  pages: PageRecord[];
  findings: Finding[];
  /** maxPages stopped the crawl while links were still waiting. */
  limitHit: boolean;
  /** No page errors and no limit hit: only then may the register mark issues as gone. */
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
      const { record, links, pageFindings } = await scanPage(
        context,
        next.url,
        next.depth,
        config,
        startUrl,
      );
      pages.push(record);
      findings.push(...pageFindings);
      if (next.depth >= config.maxDepth) continue;
      for (const link of links) {
        if (seen.has(link)) continue;
        seen.add(link);
        queue.push({ url: link, depth: next.depth + 1 });
      }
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
    complete: !limitHit && pages.every((p) => p.status === "scanned"),
  };
}

interface PageScan {
  record: PageRecord;
  links: string[];
  pageFindings: Finding[];
}

async function scanPage(
  context: BrowserContext,
  url: string,
  depth: number,
  config: ScanConfig,
  startUrl: string,
): Promise<PageScan> {
  const page = await context.newPage();
  const record: PageRecord = { url, depth, status: "scanned", states: [] };
  try {
    const response = await page.goto(url, { waitUntil: "load", timeout: config.timeoutMs });
    if (response !== null && response.status() >= 400) {
      return failed(record, `HTTP ${response.status()}`);
    }
    if (!sameOrigin(page.url(), startUrl)) {
      return failed(record, `redirected off the site to ${page.url()}`);
    }
    const pageFindings = await runAxe(page, { pageUrl: url, state: "default" });
    record.states.push("default");
    const hrefs = await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href") ?? ""));
    return {
      record,
      links: resolveLinks(hrefs, page.url(), startUrl, config.exclude),
      pageFindings,
    };
  } catch (error) {
    return failed(
      record,
      error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error),
    );
  } finally {
    await page.close();
  }
}

function failed(record: PageRecord, error: string): PageScan {
  record.status = "error";
  record.error = error;
  return { record, links: [], pageFindings: [] };
}
