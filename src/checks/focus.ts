/**
 * Focus checks, run on every element the tab walk reaches, while it has focus.
 *
 * 2.4.7 focus visible: take a screenshot with the element focused, blur it, take another, focus it
 * again. If the two pictures look the same (pixels.ts), a keyboard user cannot see where they are.
 * The whole viewport is compared, so a ring drawn on a parent, a pseudo-element or anywhere else
 * counts.
 * Anything that moves on its own (a carousel, a video) makes every pair differ, so the check can
 * miss failures on such pages; it does not invent them.
 */
import type { Page } from "playwright";
import type { Finding } from "../model.ts";
import { changedPixels } from "./pixels.ts";
import { type CheckContext, customFinding } from "./rules.ts";
import type { Stop } from "./tab-walk.ts";

export interface FocusOptions {
  focusVisible: boolean;
}

interface Placement {
  /** Some part of the element's box is inside the viewport. */
  onScreen: boolean;
}

async function placement(page: Page, key: number): Promise<Placement | null> {
  return page.evaluate((key) => {
    const el = globalThis.__r11y?.element(key);
    if (el === undefined) return null;
    const box = el.getBoundingClientRect();
    const left = Math.max(box.left, 0);
    const right = Math.min(box.right, innerWidth);
    const top = Math.max(box.top, 0);
    const bottom = Math.min(box.bottom, innerHeight);
    return { onScreen: right > left && bottom > top };
  }, key);
}

const shot = (page: Page) => page.screenshot({ animations: "disabled", caret: "hide" });

async function setFocus(page: Page, key: number, focused: boolean): Promise<void> {
  await page.evaluate(
    ({ key, focused }) => {
      const el = globalThis.__r11y?.element(key);
      if (!(el instanceof HTMLElement || el instanceof SVGElement)) return;
      if (focused) el.focus({ preventScroll: true });
      else el.blur();
    },
    { key, focused },
  );
}

export async function inspectFocus(
  page: Page,
  stop: Stop,
  ctx: CheckContext,
  options: FocusOptions,
): Promise<Finding[]> {
  // Focus is somewhere inside an iframe: the walk cannot see which element, so it cannot judge.
  if (stop.frame || !options.focusVisible) return [];
  const where = await placement(page, stop.key);
  if (where === null) return [];

  if (!where.onScreen) {
    return [
      customFinding(
        "r11y-focus-visible",
        stop.element,
        ctx,
        "The element is outside the visible window while it has keyboard focus, so nobody can see where focus is.",
      ),
    ];
  }

  const focused = await shot(page);
  await setFocus(page, stop.key, false);
  const blurred = await shot(page);
  await setFocus(page, stop.key, true);
  if (changedPixels(focused, blurred) > 0) return [];
  return [
    customFinding(
      "r11y-focus-visible",
      stop.element,
      ctx,
      "Nothing on screen changes when the element receives keyboard focus. Give it a visible focus style (for example :focus-visible { outline: 2px solid; }).",
    ),
  ];
}
