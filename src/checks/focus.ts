/**
 * Focus checks, run on every element the tab walk reaches, while it has focus.
 *
 * 2.4.7 focus visible: take a screenshot with the element focused, blur it, take another, focus it
 * again. If the two pictures look the same (pixels.ts), a keyboard user cannot see where they are.
 * The whole viewport is compared, so a ring drawn on a parent, a label, a pseudo-element or
 * anywhere else counts. Anything that moves on its own (a carousel, a video) makes every pair
 * differ, so the check can miss failures on such pages; it does not invent them.
 *
 * 2.4.11 focus not obscured (minimum): look at nine points spread over the visible part of the
 * focused element. If something that visibly paints (a sticky header, a cookie banner, a chat
 * button) is on top at all nine, the element is completely hidden. Partly hidden passes: that is
 * 2.4.12, level AAA.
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
  /**
   * The nine-point test cannot judge it: visually hidden on purpose (tiny or transparent, like a
   * custom checkbox's real input) or pointer-events: none (invisible to elementsFromPoint).
   */
  unknown: boolean;
  /** How many of the nine sample points show the element itself (or its label). */
  pointsShown: number;
  /** What paints on top at the first point that does not show the element. */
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
    const style = getComputedStyle(el);
    const unknown =
      box.width < 4 ||
      box.height < 4 ||
      Number(style.opacity) === 0 ||
      style.pointerEvents === "none";

    /** Elements at a point, top first, looking into open shadow roots. */
    const stackAt = (x: number, y: number): Element[] => {
      const out: Element[] = [];
      for (const hit of document.elementsFromPoint(x, y)) {
        if (hit.shadowRoot) {
          for (const inner of hit.shadowRoot.elementsFromPoint(x, y)) {
            if (inner !== hit && !out.includes(inner)) out.push(inner);
          }
        }
        if (!out.includes(hit)) out.push(hit);
      }
      return out;
    };
    /** Does this element put anything visible on screen by itself? */
    const paints = (node: Element): boolean => {
      let opacity = 1;
      for (let a: Element | null = node; a; a = a.parentElement) {
        opacity *= Number(getComputedStyle(a).opacity);
      }
      if (opacity === 0) return false;
      const s = getComputedStyle(node);
      if (s.visibility === "hidden") return false;
      const transparent = /^(transparent|rgba\(.*,\s*0\))$/.test(s.backgroundColor);
      if (!transparent || s.backgroundImage !== "none") return true;
      if (
        ["top", "right", "bottom", "left"].some(
          (side) => parseFloat(s.getPropertyValue(`border-${side}-width`)) > 0,
        )
      ) {
        return true;
      }
      if (node.matches("img, svg, video, canvas, iframe, input, textarea, select, button"))
        return true;
      return [...node.childNodes].some(
        (c) => c.nodeType === Node.TEXT_NODE && c.textContent?.trim(),
      );
    };
    const labels = "labels" in el ? [...((el as HTMLInputElement).labels ?? [])] : [];
    const shows = (hit: Element) =>
      hit === el || el.contains(hit) || labels.some((label) => label.contains(hit));

    let pointsShown = 0;
    let cover: Element | null = null;
    if (onScreen && !unknown) {
      for (const fx of [1 / 6, 1 / 2, 5 / 6]) {
        for (const fy of [1 / 6, 1 / 2, 5 / 6]) {
          // Walk down the stack: see-through layers (empty click shields) do not hide anything.
          for (const hit of stackAt(left + (right - left) * fx, top + (bottom - top) * fy)) {
            if (shows(hit)) {
              pointsShown++;
              break;
            }
            if (paints(hit)) {
              cover ??= hit;
              break;
            }
          }
        }
      }
    }
    return {
      onScreen,
      unknown,
      pointsShown,
      cover: cover === null ? null : helpers.describe(cover),
    };
  }, key);
}

const shot = (page: Page) => page.screenshot({ animations: "disabled", caret: "hide" });

/** Blur or focus the element; returns whether it has focus afterwards. */
async function setFocus(page: Page, key: number, focused: boolean): Promise<boolean> {
  return page.evaluate(
    ({ key, focused }) => {
      const helpers = globalThis.__r11y;
      const el = helpers?.element(key);
      if (helpers === undefined || !(el instanceof HTMLElement || el instanceof SVGElement)) {
        return false;
      }
      if (focused) el.focus({ preventScroll: true });
      else el.blur();
      return helpers.active() === el;
    },
    { key, focused },
  );
}

/**
 * Screenshots with and without focus. null = no verdict: the element would not let go of focus
 * (or took it back straight away), so there is no unfocused picture to compare with.
 */
async function focusChangesScreen(page: Page, key: number): Promise<boolean | null> {
  const focused = await shot(page);
  const stillFocused = await setFocus(page, key, false);
  const blurred = await shot(page);
  const tookItBack = await page.evaluate((key) => {
    const helpers = globalThis.__r11y;
    return helpers !== undefined && helpers.active() === helpers.element(key);
  }, key);
  await setFocus(page, key, true);
  if (stillFocused || tookItBack) return null;
  return changedPixels(focused, blurred) > 0;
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

  const findings: Finding[] = [];
  if (
    options.focusNotObscured &&
    where.onScreen &&
    !where.unknown &&
    where.pointsShown === 0 &&
    where.cover !== null
  ) {
    findings.push(
      customFinding(
        "r11y-focus-not-obscured",
        stop.element,
        ctx,
        `While it has keyboard focus the element is completely covered by ${where.cover.target[0]}. Keep sticky or fixed content from covering focused elements (for example scroll-padding, or move the banner).`,
      ),
    );
  }

  // A covered element's ring is covered too: one root cause, reported once (as 2.4.11).
  if (options.focusVisible && findings.length === 0) {
    // Off-screen elements are compared too: a hidden input whose label lights up is fine.
    if ((await focusChangesScreen(page, stop.key)) === false) {
      findings.push(
        customFinding(
          "r11y-focus-visible",
          stop.element,
          ctx,
          where.onScreen
            ? "Nothing on screen changes when the element receives keyboard focus. Give it a visible focus style (for example :focus-visible { outline: 2px solid; })."
            : "The element is outside the visible window while it has keyboard focus and nothing else on screen changes, so nobody can see where focus is.",
        ),
      );
    }
  }
  return findings;
}
