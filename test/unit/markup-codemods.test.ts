import { describe, expect, it } from "vitest";
import type { CodemodResult } from "../../src/fix/codemods/markup.ts";
import { addLang, divToButton, repairLang } from "../../src/fix/codemods/markup.ts";
import { applyEdits } from "../../src/fix/edits.ts";

/** Apply the n-th proposal and return the new text. */
function result(text: string, out: CodemodResult, n = 0): string {
  if ("reason" in out) throw new Error(out.reason);
  return applyEdits(text, out.proposals[n]?.edits ?? []);
}

const WISHLIST = `"use client";
export function Wishlist() {
  return (
    <div role="button" className="wishlist" onClick={() => save()}>
      Save to wishlist
    </div>
  );
}
`;

describe("divToButton (JSX)", () => {
  const at = { file: "components/Wishlist.tsx", line: 4, column: 5 };

  it("makes a real button: tag names, role dropped, type added, nothing else touched", () => {
    expect(result(WISHLIST, divToButton(WISHLIST, at))).toBe(
      WISHLIST.replace('<div role="button"', '<button type="button"').replace(
        "</div>",
        "</button>",
      ),
    );
  });

  it("offers the keyboard fallback second", () => {
    const out = result(WISHLIST, divToButton(WISHLIST, at), 1);
    expect(out).toContain(
      '<div role="button" className="wishlist" onClick={() => save()} tabIndex={0} onKeyDown=',
    );
    expect(out).toContain("</div>");
  });

  it("refuses what it cannot be sure about", () => {
    const menuItem = WISHLIST.replace('role="button"', 'role="menuitem"');
    expect(divToButton(menuItem, at)).toEqual({ reason: 'role="menuitem" is not a plain button' });
    const focusable = WISHLIST.replace('role="button"', 'role="button" tabIndex={-1}');
    expect(divToButton(focusable, at)).toMatchObject({
      reason: expect.stringContaining("tabindex"),
    });
    expect(divToButton(WISHLIST, { ...at, column: 6 })).toEqual({
      reason: "no element at the mapped line and column",
    });
  });
});

describe("divToButton (HTML)", () => {
  const html = `<main>\n  <div class="wishlist" role="button" id="wishlist">&#9825; Add</div>\n</main>\n`;
  it("converts, keeps every other attribute and offers no JS fallback", () => {
    const out = divToButton(html, { file: "product.html", line: 2, column: 3 });
    expect(result(html, out)).toBe(
      `<main>\n  <button type="button" class="wishlist" id="wishlist">&#9825; Add</button>\n</main>\n`,
    );
    expect("proposals" in out && out.proposals).toHaveLength(1);
  });
});

describe("addLang", () => {
  it("adds lang to an HTML document, or fixes an empty one", () => {
    const page = "<!doctype html>\n<html>\n<head></head>\n</html>\n";
    expect(result(page, addLang(page, { file: "cart.html", line: 2, column: 1 }, "en"))).toBe(
      '<!doctype html>\n<html lang="en">\n<head></head>\n</html>\n',
    );
    const empty = '<html lang="">\n</html>\n';
    expect(result(empty, addLang(empty, { file: "a.html", line: 1, column: 1 }, "en-GB"))).toBe(
      '<html lang="en-GB">\n</html>\n',
    );
  });

  it("works on a Next root layout and refuses nonsense languages", () => {
    const layout =
      "export default function L({ children }) {\n  return <html><body>{children}</body></html>;\n}\n";
    const at = { file: "app/layout.jsx", line: 2, column: 10 };
    expect(result(layout, addLang(layout, at, "fr"))).toContain('<html lang="fr"><body>');
    expect(addLang(layout, at, 'en" onload="x')).toMatchObject({ reason: expect.any(String) });
  });
});

describe("review fixes (p4-s10)", () => {
  const at = { file: "components/Wishlist.tsx", line: 4, column: 5 };

  it("refuses a div that already handles keys, or spreads props", () => {
    const keyed = WISHLIST.replace(
      "onClick={() => save()}",
      "onClick={() => save()} onKeyDown={handle}",
    );
    expect(divToButton(keyed, at)).toMatchObject({
      reason: expect.stringContaining("already handles keys"),
    });
    const spread = WISHLIST.replace('className="wishlist"', 'className="wishlist" {...rest}');
    expect(divToButton(spread, at)).toMatchObject({
      reason: expect.stringContaining("spreads props"),
    });
  });

  it("never replaces a computed lang, and only repairs the spelling of a written one", () => {
    const dynamic =
      "export default function L({ locale, children }) {\n  return <html lang={locale}><body>{children}</body></html>;\n}\n";
    expect(addLang(dynamic, { file: "app/layout.jsx", line: 2, column: 10 }, "en")).toMatchObject({
      reason: expect.stringContaining("computed"),
    });
    const misspelt = '<html lang="fr_fr">\n</html>\n';
    expect(result(misspelt, addLang(misspelt, { file: "a.html", line: 1, column: 1 }, "en"))).toBe(
      '<html lang="fr-FR">\n</html>\n',
    );
    const nonsense = '<html lang="français">\n</html>\n';
    expect(addLang(nonsense, { file: "a.html", line: 1, column: 1 }, "en")).toMatchObject({
      reason: expect.stringContaining("a person must say which language"),
    });
  });

  it("repairLang normalises case and separators", () => {
    expect(repairLang("en_us")).toBe("en-US");
    expect(repairLang("ZH-hant-tw")).toBe("zh-Hant-TW");
    expect(repairLang("english")).toBeNull();
  });
});
