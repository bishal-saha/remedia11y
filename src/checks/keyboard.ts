/**
 * Keyboard checks built on the tab walk:
 * - 2.1.2 no keyboard trap: focus caught in a loop that Tab, Shift+Tab and Escape cannot leave.
 */
import type { Page } from "playwright";
import type { Finding } from "../model.ts";
import { type CheckContext, customFinding, type ElementInfo } from "./rules.ts";
import type { WalkResult } from "./tab-walk.ts";

async function activeKey(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const el = globalThis.__r11y?.active() ?? null;
    return el === null ? null : (globalThis.__r11y?.key(el) ?? null);
  });
}

/** Press a key up to `times` times; true as soon as focus is outside `loop` (or on <body>). */
async function leaves(page: Page, key: string, times: number, loop: Set<number>) {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    const now = await activeKey(page);
    if (now === null || !loop.has(now)) return true;
  }
  return false;
}

/**
 * The walk found a loop. A modal dialog may keep focus inside on purpose, as long as the user can
 * get out the standard way, so try Shift+Tab, then Escape (and Tab after it) before reporting.
 */
export async function checkTrap(
  page: Page,
  walked: WalkResult,
  ctx: CheckContext,
): Promise<Finding[]> {
  const { trap } = walked.analysis;
  if (walked.analysis.kind !== "trap" || trap === undefined || trap.length === 0) return [];
  const loop = new Set(trap);
  const tries = loop.size + 1;
  if (await leaves(page, "Shift+Tab", tries, loop)) return [];
  await page.keyboard.press("Escape");
  const afterEscape = await activeKey(page);
  if (afterEscape === null || !loop.has(afterEscape)) return [];
  if (await leaves(page, "Tab", tries, loop)) return [];

  const first = walked.stops.get(trap[0] as number)?.element as ElementInfo;
  const names = trap.map((key) => walked.stops.get(key)?.element.target[0] ?? "?");
  const what = trap.length === 1 ? `stays on ${names[0]}` : `goes round ${names.join(", ")}`;
  return [
    customFinding(
      "r11y-no-keyboard-trap",
      first,
      ctx,
      `Keyboard focus ${what} and never reaches the rest of the page. Tab, Shift+Tab and Escape do not move it out.`,
    ),
  ];
}
