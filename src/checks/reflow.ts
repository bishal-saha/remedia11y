/**
 * 1.4.10 reflow: at 320 CSS px wide (what a 1280 px window shows at 400% zoom) a page must not
 * need sideways scrolling to read it. The page is loaded in a 320×256 viewport; if it scrolls
 * sideways, we find the elements that stick out and report the outermost ones.
 *
 * Exempt, as WCAG allows: content that needs two dimensions (data tables, code, maps, video,
 * canvas, apps) and anything inside a container that scrolls or clips on its own (only that box
 * scrolls, not the page). position:fixed content never makes the page scroll.
 */
import type { Page } from "playwright";
import type { Finding } from "../model.ts";
import { installHelpers } from "./describe.ts";
import { type CheckContext, customFinding, type ElementInfo } from "./rules.ts";

export const REFLOW_VIEWPORT = { width: 320, height: 256 };

/** One element of the page, as pickCulprits needs it. */
export interface ReflowNode {
  id: number;
  /** null for children of <body>. */
  parent: number | null;
  /** Its box ends right of the viewport. */
  overflows: boolean;
  /** Its own text is wider than its box (not a child box sticking out), and the box shows it. */
  textOverflows: boolean;
  /** 2-D content or position:fixed: neither it nor anything inside it counts. */
  exempt: boolean;
  /** Scrolls or clips sideways on its own: its children cannot widen the page. */
  clips: boolean;
}

/**
 * Which elements to report. Children are listed after their parents (document order).
 * 1. Drop exempt elements, their subtrees, and everything inside a clipping container.
 * 2. Report each overflowing element none of whose ancestors overflows (fixing the outermost one
 *    usually fixes the ones inside it).
 * 3. Nothing overflows but the page still scrolls: text is too wide (a long URL, say). Report the
 *    deepest elements whose own content overflows.
 */
export function pickCulprits(nodes: readonly ReflowNode[]): number[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const ancestors = (node: ReflowNode): ReflowNode[] => {
    const out: ReflowNode[] = [];
    let parent = node.parent === null ? undefined : byId.get(node.parent);
    while (parent !== undefined) {
      out.push(parent);
      parent = parent.parent === null ? undefined : byId.get(parent.parent);
    }
    return out;
  };
  const counted = nodes.filter((n) => {
    if (n.exempt) return false;
    return !ancestors(n).some((a) => a.exempt || a.clips);
  });
  const countedIds = new Set(counted.map((n) => n.id));

  const boxes = counted.filter(
    (n) => n.overflows && !ancestors(n).some((a) => countedIds.has(a.id) && a.overflows),
  );
  if (boxes.length > 0) return boxes.map((n) => n.id);

  const text = counted.filter((n) => n.textOverflows);
  const textIds = new Set(text.map((n) => n.id));
  const hasTextChild = new Set(
    text.flatMap((n) =>
      ancestors(n)
        .filter((a) => textIds.has(a.id))
        .map((a) => a.id),
    ),
  );
  return text.filter((n) => !hasTextChild.has(n.id)).map((n) => n.id);
}

interface Measured {
  scrollWidth: number;
  viewportWidth: number;
  nodes: ReflowNode[];
  /** Description and width of every node, by id (only filled for nodes that overflow). */
  details: Record<number, { element: ElementInfo; width: number; right: number }>;
}

/** The page must already be loaded in a REFLOW_VIEWPORT-sized window. */
export async function checkReflow(page: Page, ctx: CheckContext): Promise<Finding[]> {
  await installHelpers(page);
  const measured: Measured = await page.evaluate(() => {
    const helpers = globalThis.__r11y;
    const viewportWidth = innerWidth;
    const scrollWidth = document.scrollingElement?.scrollWidth ?? 0;
    const nodes: ReflowNode[] = [];
    const details: Measured["details"] = {};
    if (helpers === undefined || scrollWidth <= viewportWidth + 1) {
      return { scrollWidth, viewportWidth, nodes, details };
    }
    const TWO_D =
      "table, pre, canvas, video, iframe, object, embed, map, [role=application], [role=grid], [role=treegrid], [data-r11y-2d]";
    for (const el of document.body.querySelectorAll("*")) {
      if (nodes.length >= 5_000) break;
      const style = getComputedStyle(el);
      if (style.display === "none") continue;
      const box = el.getBoundingClientRect();
      const id = helpers.key(el);
      const parent = el.parentElement === document.body ? null : el.parentElement;
      const overflows = box.width > 0 && box.right > viewportWidth + 1;
      const showsOverflow = style.overflowX === "visible";
      nodes.push({
        id,
        parent: parent === null ? null : helpers.key(parent),
        overflows,
        // Only overflow of its own (text): no child box reaching past this element's edge.
        textOverflows:
          showsOverflow &&
          el.scrollWidth > el.clientWidth + 1 &&
          ![...el.children].some((child) => child.getBoundingClientRect().right > box.right + 1),
        exempt: el.matches(TWO_D) || style.position === "fixed",
        clips: !showsOverflow,
      });
      if (overflows || el.scrollWidth > el.clientWidth + 1) {
        details[id] = {
          element: helpers.describe(el),
          width: Math.round(box.width),
          right: Math.round(box.right),
        };
      }
    }
    return { scrollWidth, viewportWidth, nodes, details };
  });

  if (measured.scrollWidth <= measured.viewportWidth + 1) return [];
  return pickCulprits(measured.nodes).flatMap((id) => {
    const detail = measured.details[id];
    if (detail === undefined) return [];
    const node = measured.nodes.find((n) => n.id === id);
    const why = node?.overflows
      ? `is ${detail.width} px wide and ends at ${detail.right} px`
      : "holds text that does not wrap";
    return [
      customFinding(
        "r11y-reflow",
        detail.element,
        ctx,
        `In a ${measured.viewportWidth} CSS px wide window the element ${why}, so the page scrolls sideways (${measured.scrollWidth} px). Let it shrink or wrap (max-width: 100%, flex-wrap, overflow-wrap: anywhere).`,
      ),
    ];
  });
}
