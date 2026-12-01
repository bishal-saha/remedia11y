/**
 * Focus checks, run on every element the tab walk reaches, while it has focus.
 *
 * 2.4.7 focus visible: take a screenshot with the element focused, blur it, take another, focus it
 * again. If the two pictures look the same (pixels.ts), a keyboard user cannot see where they are.
 * The whole viewport is compared, so a ring drawn on a parent, a pseudo-element or anywhere else
 * counts. Anything that moves on its own (a carousel, a video) makes every pair differ, so the
 * check can miss failures on such pages; it does not invent them.
 *
 * 2.4.11 focus not obscured (minimum): look at nine points spread over the visible part of the
 * focused element. If something else (a sticky header, a cookie banner, a chat button) is on top
 * at all nine, the element is completely hidden. Partly hidden passes: that is 2.4.12, level AAA.
 */
import type { Page } from "playwright";
import type { Finding } from "../model.ts";
import { changedPixels } from "./pixels.ts";
import { type CheckContext, customFinding, type ElementInfo } from "./rules.ts";
import type { Stop } from "./tab-walk.ts";

export interface FocusOptions {
  focusVisible: boolean;
  focusNotObscured: boolean;
}

interface Placement {
  /** Some part of the element's box is inside the viewport. */
  onScreen: boolean;
  /** Visually hidden on purpose (tiny or transparent, e.g. a custom checkbox's real input). */
  hiddenByDesign: boolean;
  /** How many of the nine sample points show the element itself (or its label). */
  pointsShown: number;
  /** What is on top at the first point that does not show the element. */
  cover: ElementInfo | null;
}

async function placement(page: Page, key: number): Promise<Placement | null> {
  return page.evaluate((key) => {
    const helpers = globalThis.__r11y;
    const el = helpers?.element(key);
    if (helpers === undefined || el === undefined) return null;
    const box = el.getBoundingClientRect();
    const left = Math.max(box.left, 0);
    const right = Math.min(box.right, innerWidth);
    const top = Math.max(box.top, 0);
    const bottom = Math.min(box.bottom, innerHeight);
    const onScreen = right > left && bottom > top;
    const hiddenByDesign =
      box.width < 4 || box.height < 4 || Number(getComputedStyle(el).opacity) === 0;

    /** The top element at a point, looking into open shadow roots. */
    const topAt = (x: number, y: number): Element | null => {
      let hit = document.elementFromPoint(x, y);
      while (hit?.shadowRoot) {
        const inner: Element | null = hit.shadowRoot.elementFromPoint(x, y);
        if (inner === null || inner === hit) break;
        hit = inner;
      }
      return hit;
    };
    const labels = "labels" in el ? [...((el as HTMLInputElement).labels ?? [])] : [];
    const shows = (hit: Element) =>
      hit === el || el.contains(hit) || labels.some((label) => label.contains(hit));

    let pointsShown = 0;
    let cover: Element | null = null;
    if (onScreen) {
      for (const fx of [1 / 6, 1 / 2, 5 / 6]) {
        for (const fy of [1 / 6, 1 / 2, 5 / 6]) {
          const hit = topAt(left + (right - left) * fx, top + (bottom - top) * fy);
          if (hit !== null && shows(hit)) pointsShown++;
          else if (hit !== null && cover === null) cover = hit;
        }
      }
    }
    return {
      onScreen,
      hiddenByDesign,
      pointsShown,
      cover: cover === null ? null : helpers.describe(cover),
    };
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
  if (stop.frame || !(options.focusVisible || options.focusNotObscured)) return [];
  const where = await placement(page, stop.key);
  if (where === null) return [];

  if (!where.onScreen) {
    if (!options.focusVisible) return [];
    return [
      customFinding(
        "r11y-focus-visible",
        stop.element,
        ctx,
        "The element is outside the visible window while it has keyboard focus, so nobody can see where focus is.",
      ),
    ];
  }

  const findings: Finding[] = [];
  if (options.focusNotObscured && !where.hiddenByDesign && where.pointsShown === 0) {
    const by = where.cover?.target[0] ?? "another element";
    findings.push(
      customFinding(
        "r11y-focus-not-obscured",
        stop.element,
        ctx,
        `While it has keyboard focus the element is completely covered by ${by}. Keep sticky or fixed content from covering focused elements (for example scroll-padding, or move the banner).`,
      ),
    );
  }

  // A covered element's ring is covered too: one root cause, reported once (as 2.4.11).
  if (options.focusVisible && findings.length === 0) {
    const focused = await shot(page);
    await setFocus(page, stop.key, false);
    const blurred = await shot(page);
    await setFocus(page, stop.key, true);
    if (changedPixels(focused, blurred) === 0) {
      findings.push(
        customFinding(
          "r11y-focus-visible",
          stop.element,
          ctx,
          "Nothing on screen changes when the element receives keyboard focus. Give it a visible focus style (for example :focus-visible { outline: 2px solid; }).",
        ),
      );
    }
  }
  return findings;
}
