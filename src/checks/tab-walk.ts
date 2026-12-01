/**
 * Walk the page with the Tab key, the way a keyboard user does, and record every element that
 * receives focus. The walk ends when focus has gone all the way round (through <body> and back to
 * an element already seen), when focus is caught in a loop it never leaves (a possible keyboard
 * trap), or when the stop limit is hit.
 */
import type { Page } from "playwright";
import { installHelpers } from "./describe.ts";
import type { ElementInfo } from "./rules.ts";

/**
 * One entry per Tab press: the focused element's key, or null when focus is on <body> (in
 * Chromium that is where focus goes after the last element, before it wraps to the first again).
 */
export type WalkKeys = readonly (number | null)[];

export interface WalkAnalysis {
  /** cycle: went all the way round. trap: stuck in a loop. unfinished: not done yet / limit hit. */
  kind: "cycle" | "trap" | "unfinished";
  /** Every element that received focus, in first-seen order. */
  stops: number[];
  /** For a trap: the loop focus never leaves, in order. */
  trap?: number[];
}

/**
 * Decide what a sequence of Tab presses means.
 *
 * - An element seen again *after* focus passed through <body>: the walk has gone round. Done.
 * - An element seen again *without* passing through <body>: focus is going round a loop that never
 *   reaches the end of the page. That loop (from the first repeat onwards) is a possible trap.
 * - Two <body>s in a row before any element: nothing on the page can take focus. Done, no stops.
 *   (After elements were seen, focus can drop to <body> for a moment when a page re-renders, so
 *   the walk goes on.)
 * - Anything else: keep pressing Tab.
 */
export function analyseWalk(keys: WalkKeys): WalkAnalysis {
  const stops: number[] = [];
  let sinceBody: number[] = [];
  let sawBody = false;
  let previous: number | null | undefined;

  for (const key of keys) {
    if (key === null) {
      if (previous === null && stops.length === 0) return { kind: "cycle", stops };
      sawBody = true;
      sinceBody = [];
    } else {
      const loopStart = sinceBody.indexOf(key);
      if (loopStart !== -1) return { kind: "trap", stops, trap: sinceBody.slice(loopStart) };
      if (sawBody && stops.includes(key)) return { kind: "cycle", stops };
      sinceBody.push(key);
      if (!stops.includes(key)) stops.push(key);
    }
    previous = key;
  }
  return { kind: "unfinished", stops };
}

export interface Stop {
  key: number;
  element: ElementInfo;
  /** Focus is inside an iframe: the walk sees only the frame, not what is focused inside it. */
  frame: boolean;
}

export interface WalkResult {
  analysis: WalkAnalysis;
  /** Details for every key in analysis.stops. */
  stops: Map<number, Stop>;
  presses: number;
}

/**
 * Press Tab until analyseWalk says the walk is over, or maxPresses is reached. onStop runs the
 * first time each element receives focus, while it still has focus (focus checks plug in here);
 * it must leave focus where it found it.
 */
export async function walk(
  page: Page,
  maxPresses: number,
  onStop: (stop: Stop) => Promise<void> = async () => {},
  /** Date.now() value after which no more keys are pressed (the walk is then unfinished). */
  deadline = Number.POSITIVE_INFINITY,
): Promise<WalkResult> {
  await installHelpers(page);
  const keys: (number | null)[] = [];
  const stops = new Map<number, Stop>();
  let presses = 0;
  let analysis: WalkAnalysis = { kind: "unfinished", stops: [] };

  while (presses < maxPresses && Date.now() < deadline) {
    await page.keyboard.press("Tab");
    presses++;
    const focused = await page.evaluate(() => {
      const helpers = globalThis.__r11y;
      const el = helpers?.active() ?? null;
      if (helpers === undefined || el === null) return null;
      return {
        key: helpers.key(el),
        element: helpers.describe(el),
        frame: el.tagName === "IFRAME",
      };
    });
    const key = focused?.key ?? null;
    // Tabbing through an iframe's contents keeps the iframe as the active element: one stop.
    if (focused?.frame && keys.at(-1) === key) continue;
    keys.push(key);
    analysis = analyseWalk(keys);
    if (analysis.kind !== "unfinished") break;
    if (focused !== null && !stops.has(focused.key)) {
      stops.set(focused.key, focused);
      await onStop(focused);
    }
  }
  return { analysis, stops, presses };
}
