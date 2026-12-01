/**
 * Helpers that live inside the scanned page, installed once per page as globalThis.__r11y.
 *
 * Checks need to name elements the way axe does (so grouping and state de-duplication work the same
 * for both) and to recognise the same element again across many key presses. The ids live in a
 * page-side Map, never in the DOM: a check must not add attributes the site's CSS or scripts could
 * notice.
 */
import type { Page } from "playwright";
import type { ElementInfo } from "./rules.ts";

export interface R11yHelpers {
  /** A number that stays the same for this element while the page lives. */
  key(el: Element): number;
  /** The element behind a key (undefined if never seen). */
  element(key: number): Element | undefined;
  describe(el: Element): ElementInfo;
  /** The focused element, through open shadow roots; null when focus is on <body> or nowhere. */
  active(): Element | null;
}

declare global {
  var __r11y: R11yHelpers | undefined;
}

/** Runs in the page: it must not use anything from this module's scope. */
function install(): void {
  if (globalThis.__r11y !== undefined) return;
  const keys = new WeakMap<Element, number>();
  const elements = new Map<number, Element>();

  /** axe's ancestry format: "html > body > main:nth-child(2) > img" (no index for an only child). */
  const path = (el: Element): string => {
    const parts: string[] = [];
    let node: Element | null = el;
    while (node) {
      const name = node.nodeName.toLowerCase();
      const parent: ParentNode | null = node.parentNode;
      let nth = "";
      if (name !== "head" && name !== "body" && parent && parent.children.length > 1) {
        nth = `:nth-child(${Array.prototype.indexOf.call(parent.children, node) + 1})`;
      }
      parts.unshift(name + nth);
      node = node.parentElement;
    }
    return parts.join(" > ");
  };

  /** Shadow-DOM hops joined by " >>> ", outermost first, as normaliseAxe does for axe paths. */
  const hops = (el: Element, each: (el: Element) => string): string => {
    const out: string[] = [];
    let node: Element | null = el;
    while (node) {
      out.unshift(each(node));
      const root = node.getRootNode();
      node = root instanceof ShadowRoot ? root.host : null;
    }
    return out.join(" >>> ");
  };

  const shortSelector = (el: Element): string => {
    const root = el.getRootNode() as Document | ShadowRoot;
    if (el.id && root.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) {
      return `#${CSS.escape(el.id)}`;
    }
    return path(el);
  };

  const snippet = (el: Element): string => {
    const outer = el.outerHTML;
    if (outer.length <= 250) return outer;
    const open = /^<[^>]*>/.exec(outer)?.[0] ?? outer.slice(0, 250);
    return `${open}…`;
  };

  globalThis.__r11y = {
    key(el) {
      let key = keys.get(el);
      if (key === undefined) {
        key = elements.size + 1;
        keys.set(el, key);
        elements.set(key, el);
      }
      return key;
    },
    element: (key) => elements.get(key),
    describe: (el) => ({
      target: [hops(el, shortSelector)],
      ancestry: [hops(el, path)],
      html: snippet(el),
    }),
    active() {
      let el = document.activeElement;
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      if (el === null || el === document.body || el === document.documentElement) return null;
      return el;
    },
  };
}

export async function installHelpers(page: Page): Promise<void> {
  await page.evaluate(install);
}
