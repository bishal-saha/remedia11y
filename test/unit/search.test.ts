import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bestLine, cluesFrom, SourceSearch } from "../../src/mapper/search.ts";

describe("cluesFrom", () => {
  it("takes the id, the text and hand-written classes, weighted", () => {
    expect(
      cluesFrom('<div id="wishlist" class="wishlist css-1x2y3z">Save to wishlist</div>'),
    ).toEqual([
      { text: "wishlist", weight: 3 },
      { text: "Save to wishlist", weight: 2 },
      { text: "wishlist", weight: 1 },
    ]);
  });

  it("skips generated ids and classes, short text and truncated snippets", () => {
    expect(cluesFrom('<button id=":r17:" class="a1b2c3d4e5">Go</button>')).toEqual([]);
    expect(cluesFrom('<p class="promo">A very long paragraph that axe cut off…</p>')).toEqual([
      { text: "promo", weight: 1 },
    ]);
  });
});

describe("bestLine", () => {
  const lines = [
    { file: "a.tsx", line: 1, text: '<div className="card">' },
    { file: "a.tsx", line: 2, text: '<div className="cardigan wishlist">Save to wishlist</div>' },
    { file: "b.tsx", line: 7, text: "<p>Save to wishlist</p>" },
  ];

  it("picks the clearly best line", () => {
    const clues = [
      { text: "Save to wishlist", weight: 2 },
      { text: "cardigan", weight: 1 },
    ];
    expect(bestLine(lines, clues)).toMatchObject({ file: "a.tsx", line: 2 });
  });

  it("matches whole words only, and gives no answer on a tie or a weak score", () => {
    expect(bestLine(lines, [{ text: "card", weight: 1 }])).toBeNull(); // 1 point is too weak
    expect(bestLine(lines, [{ text: "card", weight: 2 }])).toMatchObject({ line: 1 }); // not "cardigan"
    expect(bestLine(lines, [{ text: "Save to wishlist", weight: 2 }])).toBeNull(); // tie a.tsx / b.tsx
  });
});

describe("SourceSearch", () => {
  const root = mkdtempSync(join(tmpdir(), "r11y-search-"));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "node_modules/lib"), { recursive: true });
  writeFileSync(
    join(root, "src/Wishlist.tsx"),
    'export const W = () => (\n  <div id="wishlist">Save</div>\n);\n',
  );
  writeFileSync(join(root, "node_modules/lib/x.jsx"), '<div id="promo">Library</div>\n');
  const outside = mkdtempSync(join(tmpdir(), "r11y-out-"));
  writeFileSync(join(outside, "secret.tsx"), '<div id="secret-panel">x</div>\n');
  symlinkSync(outside, join(root, "src/linked"));
  const search = new SourceSearch(root);

  it("finds the project line and never looks in node_modules or through symlinks", async () => {
    expect(await search.find('<div id="wishlist">Save</div>')).toEqual({
      file: "src/Wishlist.tsx",
      line: 2,
      column: 0,
    });
    expect(await search.find('<div id="promo">Library</div>')).toBeNull();
    expect(await search.find('<div id="secret-panel">x</div>')).toBeNull();
  });
});

describe("SourceSearch robustness (review p3-s10)", () => {
  it("skips an unreadable file instead of failing every later search", async () => {
    const root = mkdtempSync(join(tmpdir(), "r11y-search-"));
    writeFileSync(join(root, "Locked.tsx"), '<div id="locked" />\n');
    chmodSync(join(root, "Locked.tsx"), 0o000);
    writeFileSync(join(root, "Open.tsx"), 'export const O = () => <div id="open-panel">x</div>;\n');
    const search = new SourceSearch(root);
    expect(await search.find('<div id="open-panel">x</div>')).toMatchObject({ file: "Open.tsx" });
    chmodSync(join(root, "Locked.tsx"), 0o644);
  });
});
