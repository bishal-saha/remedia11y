/**
 * Read React's development-only bookkeeping for a DOM element: the stack captured where its JSX
 * ran, and the chain of components that rendered it (its "owners").
 *
 * These are React internals, not an API (`__reactFiber$…`, `_debugStack`, `_debugOwner`). This
 * adapter is tested against React 19.3 (fixtures/); with any other shape it returns null and the
 * mapping falls back to other methods. It never throws into the scan.
 *
 * Owners are either client fibers (with `_debugStack`) or, for Server Components, plain objects
 * `{ name, env: "Server", debugStack | stack, owner }` that React replays in the browser.
 */
import type { Page } from "playwright";

export interface OwnerStack {
  /** Component name ("ProductCard"). */
  name: string;
  /** Where that component's own JSX element was created, i.e. its call site. */
  stack: string;
}

export interface FiberInfo {
  /** The DOM element's tag ("img"), to check a source line really writes that element. */
  tag: string;
  /** Creation stack of the element itself. */
  stack: string;
  /** Rendering components, innermost first. */
  owners: OwnerStack[];
}

/** For each target (axe style, see map.ts), the element's React info, or null. */
export async function readFibers(
  page: Page,
  targets: readonly (readonly string[] | null)[],
): Promise<(FiberInfo | null)[]> {
  return page.evaluate((targets) => {
    const resolve = (target: readonly string[]): Element | null => {
      if (target.length !== 1) return null;
      let scope: Document | ShadowRoot = document;
      let el: Element | null = null;
      for (const part of (target[0] ?? "").split(" >>> ")) {
        try {
          el = scope.querySelector(part);
        } catch {
          return null;
        }
        if (el === null) return null;
        if (el.shadowRoot) scope = el.shadowRoot;
      }
      return el;
    };
    // biome-ignore lint/suspicious/noExplicitAny: React's private fiber fields have no types
    type Loose = any;
    const stackOf = (o: Loose): string => {
      const value = o?._debugStack?.stack ?? o?.debugStack?.stack ?? o?.stack;
      return typeof value === "string" ? value : "";
    };
    const nameOf = (o: Loose): string => {
      if (typeof o?.name === "string") return o.name;
      const type = o?.type;
      if (typeof type === "function") return type.displayName ?? type.name ?? "";
      if (type && typeof type === "object") {
        const inner = type.render ?? type.type;
        return type.displayName ?? inner?.displayName ?? inner?.name ?? "";
      }
      return "";
    };
    return targets.map((target) => {
      try {
        if (target === null) return null;
        const el = resolve(target);
        if (el === null) return null;
        const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
        const fiber: Loose = key === undefined ? undefined : (el as Loose)[key];
        const stack = stackOf(fiber);
        if (fiber === undefined || stack === "") return null;
        const owners: { name: string; stack: string }[] = [];
        let owner: Loose = fiber._debugOwner;
        while (owner && owners.length < 12) {
          owners.push({ name: nameOf(owner), stack: stackOf(owner) });
          owner = owner._debugOwner ?? owner.owner;
        }
        return { tag: el.localName, stack, owners };
      } catch {
        return null;
      }
    });
  }, targets);
}
