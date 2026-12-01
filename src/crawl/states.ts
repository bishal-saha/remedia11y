/**
 * Interactive states: issues that exist only when a menu, disclosure or dialog is open, or after a
 * scripted journey (e.g. a form submitted with errors). Each state starts from a fresh page load.
 *
 * Safety: automatic exploration only clicks disclosure-style controls. It never clicks links,
 * submit buttons or anything inside a form, unless the site marks it with data-r11y-state.
 */
import type { Page } from "playwright";
import type { Journey } from "../config.ts";
import { DEV_OVERLAY_TAGS } from "./dev-overlays.ts";

export interface Toggle {
  /** A selector that finds the same control again after a fresh load. */
  selector: string;
  /** Human-readable name, used in the state label "toggle: <name>". */
  name: string;
}

/** Disclosure-style controls: the only things automatic exploration may click. */
export const TOGGLE_SELECTOR = [
  '[aria-expanded="false"]',
  "[aria-haspopup]:not([aria-haspopup='false'])",
  "details:not([open]) > summary",
  "[data-r11y-state]",
].join(", ");

export async function discoverToggles(page: Page, limit: number): Promise<Toggle[]> {
  if (limit <= 0) return [];
  const found = await page.$$eval(
    TOGGLE_SELECTOR,
    (elements, overlays) => {
      /** Inside a dev server's own UI (through shadow roots too). */
      const inOverlay = (el: Element) => {
        for (let node: Node | null = el; node; ) {
          if (node instanceof Element && overlays.includes(node.localName)) return true;
          node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null);
        }
        return false;
      };
      /** #id when unique, otherwise a tag:nth-of-type path from <body>. */
      const selectorFor = (el: Element): string => {
        if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) {
          return `#${CSS.escape(el.id)}`;
        }
        const parts: string[] = [];
        let node: Element | null = el;
        while (node && node !== document.body) {
          const tag = node.tagName.toLowerCase();
          const parent: Element | null = node.parentElement;
          const sameTag = parent
            ? [...parent.children].filter((c) => c.tagName === node?.tagName)
            : [];
          parts.unshift(
            sameTag.length > 1 ? `${tag}:nth-of-type(${sameTag.indexOf(node) + 1})` : tag,
          );
          node = parent;
        }
        return `body > ${parts.join(" > ")}`;
      };
      const visible = (el: Element) => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden";
      };
      /** Anything that could submit or reset a form, even from outside it (form="id"). */
      const formControl = (el: Element) =>
        el.closest("form") !== null ||
        ((el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.form !== null) ||
        el.matches("input[type=submit], input[type=image], input[type=reset], [type=submit]");
      return elements
        .filter((el) => {
          if (inOverlay(el)) return false;
          if (el.hasAttribute("data-r11y-state")) return visible(el);
          if (el.closest("a[href]") || formControl(el)) return false;
          if (el.matches("[disabled], [aria-disabled='true']")) return false;
          return visible(el);
        })
        .map((el) => ({
          selector: selectorFor(el),
          name: (
            el.getAttribute("aria-label") ||
            el.textContent ||
            el.getAttribute("title") ||
            el.tagName.toLowerCase()
          )
            // Names come from the site: drop control characters (terminal escape codes).
            // biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point
            .replace(/[\u0000-\u001f\u007f]/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 60),
        }));
    },
    DEV_OVERLAY_TAGS,
  );
  return found.slice(0, limit);
}

/** Click the toggle and give the page a moment to render what it opened. */
export async function openToggle(page: Page, toggle: Toggle, timeoutMs: number): Promise<void> {
  await page
    .locator(toggle.selector)
    .first()
    .click({ timeout: Math.min(timeoutMs, 5_000) });
  await settle(page);
}

/** Run a scripted journey's steps on a page that is already at the journey's path. */
export async function runJourney(page: Page, journey: Journey, timeoutMs: number): Promise<void> {
  for (const step of journey.steps) {
    if ("click" in step) await page.locator(step.click).first().click({ timeout: timeoutMs });
    else if ("fill" in step) {
      await page.locator(step.fill.selector).first().fill(step.fill.value, { timeout: timeoutMs });
    } else if ("press" in step) await page.keyboard.press(step.press);
    else await page.locator(step.waitFor).first().waitFor({ state: "visible", timeout: timeoutMs });
  }
  await settle(page);
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(150);
  await page.waitForLoadState("networkidle", { timeout: 2_000 }).catch(() => {});
}
