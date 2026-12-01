/**
 * Reopen one page state exactly as the scan saw it, and record what the verifier compares:
 * - a full-page screenshot and the accessibility tree, taken first (before any check moves focus);
 * - the boxes of the elements a fix may change (page coordinates);
 * - every finding in that state (axe and remedia11y's own checks, or the reflow check for the
 *   320 px state).
 * States are named as in scan results: "default", "toggle: Menu", "journey: <name>",
 * "viewport: 320px".
 */
import type { Browser, Page } from "playwright";
import { checkReflow, REFLOW_VIEWPORT, runCustomChecks } from "../checks/index.ts";
import type { ScanConfig } from "../config.ts";
import { REFLOW_STATE, stateLabels } from "../crawl/crawler.ts";
import { inDevOverlay } from "../crawl/dev-overlays.ts";
import { discoverToggles, openToggle, runJourney } from "../crawl/states.ts";
import { runAxe } from "../engine/axe.ts";
import type { Finding } from "../model.ts";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StateCapture {
  findings: Finding[];
  aria: string;
  shot: Buffer;
  /** Boxes of the elements matching the region selectors, in page coordinates. */
  boxes: Box[];
}

export class ReplayError extends Error {
  override name = "ReplayError";
}

/** Open `state` on `pageUrl` in a fresh context and capture it. */
export async function captureState(
  browser: Browser,
  config: ScanConfig,
  pageUrl: string,
  state: string,
  regionSelectors: readonly string[] = [],
): Promise<StateCapture> {
  const viewport = state === REFLOW_STATE ? REFLOW_VIEWPORT : config.viewport;
  const context = await browser.newContext({ viewport });
  const budgetMs = config.timeoutMs * 4;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ReplayError(`gave up after ${budgetMs} ms`)), budgetMs);
  });
  try {
    return await Promise.race([
      context.newPage().then((page) => capture(page, config, pageUrl, state, regionSelectors)),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
    await context.close();
  }
}

async function capture(
  page: Page,
  config: ScanConfig,
  pageUrl: string,
  state: string,
  regionSelectors: readonly string[],
): Promise<StateCapture> {
  await page.goto(pageUrl, { waitUntil: "load", timeout: config.timeoutMs });
  await openState(page, config, state);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForLoadState("networkidle", { timeout: 2_000 }).catch(() => {});

  const shot = await page.screenshot({ fullPage: true, animations: "disabled", caret: "hide" });
  const aria = await page.locator("body").ariaSnapshot();
  const boxes = await page.evaluate((selectors) => {
    const out: { x: number; y: number; width: number; height: number }[] = [];
    for (const selector of selectors) {
      let elements: Element[] = [];
      try {
        elements = [...document.querySelectorAll(selector)];
      } catch {
        continue;
      }
      for (const el of elements) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          out.push({ x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height });
        }
      }
    }
    return out;
  }, regionSelectors);

  const ctx = { pageUrl, state };
  let findings: Finding[];
  if (state === REFLOW_STATE) findings = await checkReflow(page, ctx);
  else {
    const custom = await runCustomChecks(page, ctx, {
      ...config,
      deadline: Date.now() + config.timeoutMs * 2,
    });
    findings = [...(await runAxe(page, ctx)), ...custom.findings];
  }
  return { findings: findings.filter((f) => !inDevOverlay(f)), aria, shot, boxes };
}

/** Bring a freshly loaded page into a named state. */
export async function openState(page: Page, config: ScanConfig, state: string): Promise<void> {
  if (state === "default" || state === REFLOW_STATE) return;
  if (state.startsWith("toggle: ")) {
    const toggles = await discoverToggles(page, config.maxStatesPerPage);
    const index = stateLabels(toggles.map((t) => t.name)).indexOf(state);
    const toggle = toggles[index];
    if (toggle === undefined) throw new ReplayError(`cannot find the control for "${state}"`);
    await openToggle(page, toggle, config.timeoutMs);
    return;
  }
  if (state.startsWith("journey: ")) {
    const name = state.slice("journey: ".length);
    const journey = config.journeys.find((j) => j.name === name);
    if (journey === undefined) throw new ReplayError(`no journey named "${name}" in the config`);
    await runJourney(page, journey, config.timeoutMs);
    return;
  }
  throw new ReplayError(`unknown state "${state}"`);
}

/** Open `state` on `pageUrl` in a fresh context and run `body` on the live page. */
export async function withState<T>(
  browser: Browser,
  config: ScanConfig,
  pageUrl: string,
  state: string,
  body: (page: Page) => Promise<T>,
): Promise<T> {
  const viewport = state === REFLOW_STATE ? REFLOW_VIEWPORT : config.viewport;
  const context = await browser.newContext({ viewport });
  try {
    const page = await context.newPage();
    await page.goto(pageUrl, { waitUntil: "load", timeout: config.timeoutMs });
    await openState(page, config, state);
    return await body(page);
  } finally {
    await context.close();
  }
}
