/**
 * Codemods that edit the element itself, in JSX or HTML.
 *
 * Each returns the proposals to try, best first; the verifier keeps the first one that passes.
 * A codemod that cannot be sure what it is looking at returns a reason instead of a guess.
 */
import type { SourceLocation } from "../../model.ts";
import type { FixProposal, TextEdit } from "../model.ts";
import { attributeRemoval, type ElementRanges, elementAt } from "./locate.ts";

export type CodemodResult = { proposals: FixProposal[] } | { reason: string };

/** BCP 47 shape (en, en-GB, zh-Hant-TW): what we accept as a language to write. */
const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/**
 * html-has-lang: give <html> the site's language. html-lang-valid: only repair the spelling of the
 * language already there (en_us → en-US); a wrong language is a person's call, since only they know
 * what language the page is in. A computed `lang={locale}` is never replaced by a fixed value.
 */
export function addLang(text: string, host: SourceLocation, lang: string): CodemodResult {
  const el = elementAt(text, host.file, host.line, host.column);
  if (el === null || el.tag !== "html") return { reason: "no <html> element at the mapped line" };
  if (el.hasSpread) return { reason: "<html> spreads props: the lang may be set there" };
  const existing = el.attributes.find((a) => a.name === "lang");
  if (existing !== undefined && existing.value === null) {
    return { reason: "lang is computed (lang={…}): check what it evaluates to" };
  }
  let value = lang;
  if (existing?.value) {
    const repaired = repairLang(existing.value);
    if (repaired === null) {
      return {
        reason: `lang="${existing.value}" is not a language tag: a person must say which language`,
      };
    }
    value = repaired;
  }
  if (!LANG.test(value)) return { reason: `"${value}" is not a language tag` };
  const edit: TextEdit = existing
    ? { file: host.file, start: existing.start, end: existing.end, text: `lang="${value}"` }
    : { file: host.file, start: el.openName.end, end: el.openName.end, text: ` lang="${value}"` };
  return {
    proposals: [
      {
        codemod: "add-lang",
        description: existing
          ? `Repair the language tag: lang="${existing.value}" → lang="${value}"`
          : `Set the page language: <html lang="${value}">`,
        edits: [edit],
        allow: { pixels: "none", tree: "none" },
      },
    ],
  };
}

/** "en_us" → "en-US", "EN" → "en"; null when it does not look like a language tag at all. */
export function repairLang(value: string): string | null {
  const parts = value.trim().split(/[-_]/);
  if (parts.length === 0 || !/^[A-Za-z]{2,3}$/.test(parts[0] ?? "")) return null;
  const out = [(parts[0] as string).toLowerCase()];
  for (const part of parts.slice(1)) {
    if (!/^[A-Za-z0-9]{2,8}$/.test(part)) return null;
    if (/^[A-Za-z]{2}$/.test(part))
      out.push(part.toUpperCase()); // region
    else if (/^[A-Za-z]{4}$/.test(part))
      out.push(part[0]?.toUpperCase() + part.slice(1).toLowerCase()); // script
    else out.push(part);
  }
  return out.join("-");
}

/** Elements a "clickable div" codemod may turn into a button. */
const CONVERTIBLE = new Set(["div", "span"]);

/**
 * r11y-keyboard: a <div role="button"> (or a span) that the keyboard cannot reach.
 * 1. Make it a real <button type="button">: focusable, Enter and Space work, the role is native.
 * 2. JSX only, if (1) changes how it looks: keep the element, add tabIndex={0} and the keys.
 */
export function divToButton(text: string, host: SourceLocation): CodemodResult {
  const el = elementAt(text, host.file, host.line, host.column);
  if (el === null) return { reason: "no element at the mapped line and column" };
  if (!CONVERTIBLE.has(el.tag)) return { reason: `a <${el.tag}> is not converted automatically` };
  const role = el.attributes.find((a) => a.name === "role");
  const clickable = el.attributes.some((a) => /^on[Cc]lick$/.test(a.name));
  if (role !== undefined && role.value !== "button") {
    return { reason: `role="${role.value ?? "…"}" is not a plain button` };
  }
  if (role === undefined && !clickable) return { reason: "not marked as a button nor clickable" };
  if (el.attributes.some((a) => /^tab[Ii]ndex$/.test(a.name))) {
    return { reason: "it already sets tabindex: a person should check the intent" };
  }
  // Its own key handling (onKeyDown…) would run as well as a button's native Enter/Space, or be
  // replaced by ours; with {...props} we cannot see what is set. Both: a person decides.
  if (el.attributes.some((a) => /^on[Kk]ey/.test(a.name))) {
    return { reason: "it already handles keys (onKeyDown…): a person should merge the handlers" };
  }
  if (el.hasSpread)
    return { reason: "it spreads props ({...props}): its handlers are not visible" };

  const proposals = [toButton(text, host.file, el, role)];
  if (el.kind === "jsx") proposals.push(addKeyboard(host.file, el, role === undefined));
  return { proposals };
}

function toButton(
  text: string,
  file: string,
  el: ElementRanges,
  role: ElementRanges["attributes"][number] | undefined,
): FixProposal {
  const edits: TextEdit[] = [
    { file, start: el.openName.start, end: el.openName.end, text: "button" },
  ];
  if (el.closeName) {
    edits.push({ file, start: el.closeName.start, end: el.closeName.end, text: "button" });
  }
  if (role) edits.push({ file, ...attributeRemoval(text, role), text: "" });
  if (!el.attributes.some((a) => a.name === "type")) {
    edits.push({ file, start: el.openName.end, end: el.openName.end, text: ' type="button"' });
  }
  return {
    codemod: "div-to-button",
    description: `Make the clickable <${el.tag}> a real <button type="button">`,
    edits,
    allow: { pixels: "element", tree: "element" },
  };
}

const KEY_HANDLER =
  'onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.currentTarget.click(); } }}';

function addKeyboard(file: string, el: ElementRanges, addRole: boolean): FixProposal {
  const text = ` tabIndex={0}${addRole ? ' role="button"' : ""} ${KEY_HANDLER}`;
  return {
    codemod: "div-keyboard",
    description: `Let the keyboard reach the clickable <${el.tag}>: tabIndex={0} and Enter/Space`,
    edits: [{ file, start: el.attributesEnd, end: el.attributesEnd, text }],
    allow: { pixels: "element", tree: "element" },
  };
}
