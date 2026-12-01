/**
 * Keyboard checks built on the tab walk:
 * - 2.1.2 no keyboard trap: focus caught in a loop that Tab, Shift+Tab and Escape cannot leave.
 * - 2.1.1 keyboard: things that can be clicked but never receive focus from the Tab key.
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

/** Interactive ARIA roles: an element with one of these says "you can operate me". */
export const INTERACTIVE_ROLES = [
  "button",
  "link",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "slider",
  "spinbutton",
  "combobox",
  "textbox",
  "searchbox",
];

const POINTER_EVENTS = new Set(["click", "mousedown", "mouseup", "pointerdown", "pointerup"]);

interface Candidate {
  key: number;
  element: ElementInfo;
  /** Why it looks clickable: "role=button", "onclick" or "pointer". */
  reason: string;
}

/**
 * Elements that look operable but are not in the Tab order and contain or sit inside nothing that
 * is. Only elements *without* a tabindex attribute: tabindex="-1" is how roving-focus widgets
 * (tabs, menus, grids) take their members out of the Tab order on purpose.
 */
export async function checkReachable(
  page: Page,
  walked: WalkResult,
  ctx: CheckContext,
): Promise<Finding[]> {
  // An unfinished or trapped walk did not reach everything: "not reached" would mean nothing.
  if (walked.analysis.kind !== "cycle") return [];
  const candidates = await page.evaluate(
    ({ stops, roles }) => {
      const helpers = globalThis.__r11y;
      if (helpers === undefined) return [];
      const reached = stops
        .map((key) => helpers.element(key))
        .filter((el): el is Element => el !== undefined);
      const NATIVE =
        "a[href], area[href], button, input:not([type=hidden]), select, textarea, summary, iframe, [contenteditable]:not([contenteditable=false]), audio[controls], video[controls]";
      /** contains() that also crosses shadow roots (a host contains what its shadow root holds). */
      const within = (outer: Element, inner: Element) => {
        let node: Node | null = inner;
        while (node) {
          if (node === outer) return true;
          node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null);
        }
        return false;
      };
      // An open modal dialog makes everything outside it inert (showModal(), not the attribute).
      const modal = document.querySelector(":modal");
      const visible = (el: Element) => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden";
      };
      const out: { key: number; element: ReturnType<typeof helpers.describe>; reason: string }[] =
        [];
      for (const el of document.body.querySelectorAll("*")) {
        if (el.matches(`${NATIVE}, [tabindex], label, label *, option, script, style`)) continue;
        if (el.closest("[inert], [disabled], [aria-disabled=true]")) continue;
        if (modal !== null && !modal.contains(el)) continue;
        if (el.closest(NATIVE) || el.querySelector(`${NATIVE}, [tabindex]`)) continue;
        const role = el.getAttribute("role")?.trim().split(/\s+/)[0] ?? "";
        let reason = "";
        if (roles.includes(role)) reason = `role=${role}`;
        else if (el.hasAttribute("onclick")) reason = "onclick";
        else if (
          getComputedStyle(el).cursor === "pointer" &&
          (el.parentElement === null || getComputedStyle(el.parentElement).cursor !== "pointer")
        ) {
          reason = "pointer";
        }
        if (reason === "" || !visible(el)) continue;
        if (reached.some((stop) => within(stop, el) || within(el, stop))) continue;
        out.push({ key: helpers.key(el), element: helpers.describe(el), reason });
      }
      return out;
    },
    { stops: walked.analysis.stops, roles: INTERACTIVE_ROLES },
  );

  const confirmed: Candidate[] = [];
  for (const candidate of candidates) {
    // A pointer cursor alone proves nothing; it needs a click-type listener on the element itself.
    if (candidate.reason !== "pointer" || (await hasPointerListener(page, candidate.key))) {
      confirmed.push(candidate);
    }
  }
  // Report the outermost element only: a role=button div's own children are the same control.
  const outermost = confirmed.filter(
    (c) => !confirmed.some((other) => other !== c && isInside(c.element, other.element)),
  );
  return outermost.map((c) =>
    customFinding(
      "r11y-keyboard",
      c.element,
      ctx,
      `Looks operable (${c.reason === "pointer" ? "pointer cursor and a click handler" : c.reason}) but the Tab key never reaches it. Use a native control (<button>, <a href>) or add tabindex="0" and key handling.`,
    ),
  );
}

const isInside = (inner: ElementInfo, outer: ElementInfo) =>
  (inner.ancestry[0] ?? "").startsWith(`${outer.ancestry[0] ?? ""} > `);

/** Chromium DevTools protocol: listeners registered on this very element (not delegated ones). */
async function hasPointerListener(page: Page, key: number): Promise<boolean> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { result } = await cdp.send("Runtime.evaluate", {
      expression: `globalThis.__r11y?.element(${Number(key)})`,
    });
    if (result.objectId === undefined) return false;
    const { listeners } = await cdp.send("DOMDebugger.getEventListeners", {
      objectId: result.objectId,
    });
    return listeners.some((listener) => POINTER_EVENTS.has(listener.type));
  } finally {
    await cdp.detach();
  }
}
