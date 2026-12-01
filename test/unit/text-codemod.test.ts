import { describe, expect, it } from "vitest";
import { writeName } from "../../src/fix/codemods/text.ts";
import { applyEdits } from "../../src/fix/edits.ts";

const apply = (text: string, out: ReturnType<typeof writeName>) => {
  if ("reason" in out) throw new Error(out.reason);
  return applyEdits(text, out.proposals[0]?.edits ?? []);
};

describe("writeName", () => {
  it("adds the attribute after the tag name, escaping & in HTML only", () => {
    const html = '<img src="hero.svg" class="hero">';
    expect(
      apply(
        html,
        writeName(
          { where: "host", file: "index.html", attr: "alt", existing: null, anchor: 4 },
          "Boots & poles",
          "Alt text",
        ),
      ),
    ).toBe('<img alt="Boots &amp; poles" src="hero.svg" class="hero">');
    const jsx = '<ProductCard name="Ridge" image="/boot.svg" />';
    expect(
      apply(
        jsx,
        writeName(
          { where: "call-site", file: "app/page.tsx", prop: "alt", existing: null, anchor: 12 },
          "Boots & poles",
          "Alt text",
        ),
      ),
    ).toBe('<ProductCard alt="Boots & poles" name="Ridge" image="/boot.svg" />');
  });

  it("replaces an existing literal (an empty alt that should not be empty)", () => {
    const html = '<img alt="" src="x.svg">';
    const existing = { name: "alt", value: "", start: 5, end: 11 };
    expect(
      apply(
        html,
        writeName(
          { where: "host", file: "a.html", attr: "alt", existing, anchor: 4 },
          "Map of the trail",
          "Alt text",
        ),
      ),
    ).toBe('<img alt="Map of the trail" src="x.svg">');
  });
});
