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

/** html-has-lang / html-lang-valid: give <html> the site's language. */
export function addLang(text: string, host: SourceLocation, lang: string): CodemodResult {
  if (!LANG.test(lang)) return { reason: `"${lang}" is not a language tag` };
  const el = elementAt(text, host.file, host.line, host.column);
  if (el === null || el.tag !== "html") return { reason: "no <html> element at the mapped line" };
  const value = `"${lang}"`;
  const existing = el.attributes.find((a) => a.name === "lang");
  const edit: TextEdit = existing
    ? { file: host.file, start: existing.start, end: existing.end, text: `lang=${value}` }
    : { file: host.file, start: el.openName.end, end: el.openName.end, text: ` lang=${value}` };
  return {
    proposals: [
      {
        codemod: "add-lang",
        description: `Set the page language: <html lang="${lang}">`,
        edits: [edit],
        allow: { pixels: "none", tree: "none" },
      },
    ],
  };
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
