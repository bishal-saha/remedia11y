/**
 * Where does an element's name (or alt text) come from in the code, so the drafted words can be
 * written in the right place?
 *
 * - The naming attribute is missing or written literally on the element → set it there (host).
 * - It is forwarded from the component's props (`alt={alt}`, `aria-label={label}`, where the
 *   component destructures `{ alt }` / `{ label }`) → set that prop where the component is used:
 *   the first call site of the owner chain (phase 3).
 * - Anything else (a computed value, spread props, aria-labelledby, a local variable) → a person.
 */

import type { AttributeRange } from "../fix/codemods/locate.ts";
import { elementAt, enclosingComponent, offsetOf } from "../fix/codemods/locate.ts";
import type { OwnerLocation, SourceLocation } from "../model.ts";
import type { TextKind } from "./drafter.ts";

export type NamePlacement =
  | { where: "host"; file: string; attr: string; existing: AttributeRange | null; anchor: number }
  | {
      where: "call-site";
      file: string;
      prop: string;
      existing: AttributeRange | null;
      anchor: number;
    }
  | { reason: string };

/** The attribute that names an element of this tag for this kind of text. */
export function namingAttribute(tag: string, kind: TextKind): string {
  if (kind === "alt" && (tag === "img" || tag === "area" || tag === "input")) return "alt";
  return "aria-label";
}

/**
 * @param read  reads a project file (only files named by the mapping are read)
 */
export function namePlacement(
  host: SourceLocation,
  owners: readonly OwnerLocation[],
  kind: TextKind,
  read: (file: string) => string,
): NamePlacement {
  const text = read(host.file);
  const el = elementAt(text, host.file, host.line, host.column);
  if (el === null) return { reason: "no element at the mapped line and column" };
  if (el.hasSpread) return { reason: "the element spreads props: its name may be set there" };
  if (el.attributes.some((a) => a.name === "aria-labelledby")) {
    return { reason: "it is named by aria-labelledby: a person should fix the text it points to" };
  }
  const attr = namingAttribute(el.tag, kind);
  const existing = el.attributes.find((a) => a.name === attr) ?? null;
  if (existing === null || existing.value !== null) {
    return { where: "host", file: host.file, attr, existing, anchor: el.openName.end };
  }
  // {expression}: only a prop the component destructures can be followed to a call site.
  const prop = existing.identifier;
  if (prop === undefined) return { reason: `${attr} is computed: a person should check its value` };
  const component = enclosingComponent(text, host.file, offsetOf(text, host.line, host.column));
  const props = component?.props ?? null;
  if (props === null || !props.includes(prop)) {
    return { reason: `${attr}={${prop}} is not a prop of the component: a person should check it` };
  }
  const owner = owners[0];
  // The prop must belong to the component whose call site we would edit (not to a .map()
  // callback or a render helper inside it).
  if (owner !== undefined && component?.name !== owner.component) {
    return {
      reason: `${attr}={${prop}} belongs to ${component?.name ?? "an inner function"}, not to ${owner.component}: a person should check it`,
    };
  }
  if (owner === undefined || owner.at.column === 0) {
    return {
      reason: `${attr} comes from the "${prop}" prop, but where the component is used is unknown`,
    };
  }
  const callText = read(owner.at.file);
  const call = elementAt(callText, owner.at.file, owner.at.line, owner.at.column);
  if (call === null || !/^[A-Z]|\./.test(call.tag) || call.tag !== owner.component) {
    return { reason: "the component's call site could not be read" };
  }
  if (call.hasSpread) return { reason: "the call site spreads props: the prop may be set there" };
  const passed = call.attributes.find((a) => a.name === prop) ?? null;
  if (passed !== null && passed.value === null) {
    return { reason: `the call site computes ${prop}={…}: a person should check its value` };
  }
  return {
    where: "call-site",
    file: owner.at.file,
    prop,
    existing: passed,
    anchor: call.openName.end,
  };
}
