/**
 * Write drafted words where the code takes them (see llm/name-source.ts for where that is):
 * the naming attribute on the element, or the forwarded prop at the component's call site.
 * The words were checked by rejectDraft (no quotes, braces or markup), so they are safe inside
 * quotes; `&` is escaped for HTML.
 */
import type { NamePlacement } from "../../llm/name-source.ts";
import type { FixProposal, TextEdit } from "../model.ts";
import type { CodemodResult } from "./markup.ts";

export function writeName(
  placement: Exclude<NamePlacement, { reason: string }>,
  words: string,
  summary: string,
): CodemodResult {
  const html = /\.html?$/i.test(placement.file);
  const value = html ? words.replace(/&/g, "&amp;") : words;
  const name = placement.where === "host" ? placement.attr : placement.prop;
  const attribute = `${name}="${value}"`;
  const edit: TextEdit = placement.existing
    ? {
        file: placement.file,
        start: placement.existing.start,
        end: placement.existing.end,
        text: attribute,
      }
    : {
        file: placement.file,
        start: placement.anchor,
        end: placement.anchor,
        text: ` ${attribute}`,
      };
  const proposal: FixProposal = {
    codemod: placement.where === "host" ? "draft-name" : "draft-name-prop",
    description: `${summary}: ${name}="${words}"${placement.where === "call-site" ? " (where the component is used)" : ""}`,
    edits: [edit],
    allow: { pixels: "none", tree: "name" },
  };
  return { proposals: [proposal] };
}
