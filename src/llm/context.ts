/**
 * What a draft is written from, and nothing more: the element's markup, a screenshot crop of it,
 * the nearest heading and its parent's text, the page title, and a few source lines around the
 * element and around where its component is used. No other files, no environment, no cookies.
 */
import type { Page } from "playwright";
import type { Finding, SourceLocation } from "../model.ts";
import type { DraftRequest, TextKind } from "./drafter.ts";

/** Largest crop sent (bytes of PNG); bigger elements go without an image. */
const MAX_IMAGE_BYTES = 1_500_000;
const EXCERPT_LINES = 12;
const MAX_TEXT = 400;

export function excerpt(text: string, line: number): { startLine: number; text: string } {
  const lines = text.split("\n");
  const start = Math.max(1, line - EXCERPT_LINES);
  const end = Math.min(lines.length, line + EXCERPT_LINES);
  return { startLine: start, text: lines.slice(start - 1, end).join("\n") };
}

const clip = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);

export async function collectContext(
  page: Page,
  selector: string,
  finding: Finding,
  kind: TextKind,
  sources: { host?: SourceLocation; callSite?: SourceLocation; read: (file: string) => string },
): Promise<DraftRequest> {
  const around = await page.evaluate((selector) => {
    const el = document.querySelector(selector);
    if (el === null) return { nearby: "", visible: false, small: false };
    // The closest heading before the element in document order, and the parent's own text.
    let heading = "";
    const all = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")];
    for (const h of all) {
      if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
        heading = h.textContent ?? "";
    }
    const parent = el.parentElement?.textContent ?? "";
    const box = el.getBoundingClientRect();
    return {
      nearby: `${heading} | ${parent}`,
      visible: box.width > 0 && box.height > 0,
      // The API refuses very large images: skip the crop rather than waste a call.
      small: box.width <= 2_000 && box.height <= 2_000,
    };
  }, selector);

  let image: string | undefined;
  if (around.visible && around.small) {
    const png = await page
      .locator(selector)
      .first()
      .screenshot({ animations: "disabled", caret: "hide", timeout: 5_000 })
      .catch(() => null);
    if (png !== null && png.length <= MAX_IMAGE_BYTES) image = png.toString("base64");
  }

  const read = (at: SourceLocation | undefined) => {
    if (at === undefined) return undefined;
    try {
      return { file: at.file, ...excerpt(sources.read(at.file), at.line) };
    } catch {
      return undefined;
    }
  };
  const source = read(sources.host);
  const callSite = read(sources.callSite);
  return {
    ruleId: finding.ruleId,
    kind,
    // Live values (a prefilled e-mail, a token) are not the model's business.
    html: finding.html.replace(/\svalue=("[^"]*"|'[^']*'|[^\s>]+)/gi, "").slice(0, 2_000),
    nearbyText: clip(around.nearby),
    pageTitle: clip(await page.title()),
    pageUrl: finding.pageUrl.split(/[?#]/)[0] ?? finding.pageUrl,
    ...(image === undefined ? {} : { image }),
    ...(source === undefined ? {} : { source }),
    ...(callSite === undefined ? {} : { callSite }),
  };
}
