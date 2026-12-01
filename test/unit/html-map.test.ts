import { describe, expect, it } from "vitest";
import { locateInHtml, snippetAttributes } from "../../src/mapper/html.ts";

const PAGE = `<!doctype html>
<html>
<head><title>Shop</title></head>
<body>
  <header><a href="/">Home</a></header>
  <main>
    <h1>Boots</h1>
    <img src="boot.svg" class="product-photo">
    <img src="size.svg">
  </main>
</body>
</html>
`;

describe("snippetAttributes", () => {
  it("reads the first tag of a snippet, including <html> and <body>", () => {
    expect(snippetAttributes('<img src="boot.svg" class="product-photo">')).toEqual({
      tag: "img",
      attrs: new Map([
        ["src", "boot.svg"],
        ["class", "product-photo"],
      ]),
    });
    expect(snippetAttributes('<html lang="en">')?.tag).toBe("html");
    expect(snippetAttributes("<body>")?.tag).toBe("body");
  });
});

describe("locateInHtml", () => {
  it("walks axe's ancestry to the element and returns its line and column", () => {
    expect(
      locateInHtml(
        PAGE,
        "html > body > main:nth-child(2) > img:nth-child(2)",
        '<img src="boot.svg" class="product-photo">',
      ),
    ).toEqual({ line: 8, column: 5, confidence: "exact" });
  });

  it("refuses a match when a script has changed the page (stable attributes differ)", () => {
    // The page now has an extra element before the photo: the same path lands on another <img>.
    expect(
      locateInHtml(
        PAGE,
        "html > body > main:nth-child(2) > img:nth-child(3)",
        '<img src="boot.svg" class="product-photo">',
      ),
    ).toBeNull();
    expect(
      locateInHtml(PAGE, "html > body > main:nth-child(2) > p:nth-child(2)", "<p>"),
    ).toBeNull();
    expect(locateInHtml(PAGE, "html > body > aside", "<aside>")).toBeNull();
  });

  it("is exact only when attributes or text tie the element to the file (review p3-s10)", () => {
    const list = `<!doctype html>
<html><body><ul>
<li>A</li>
<li>B</li>
</ul></body></html>`;
    // A script put a new <li> first: the live li:nth-child(2) says "A", the file's says "B".
    expect(locateInHtml(list, "html > body > ul > li:nth-child(2)", "<li>A</li>")).toMatchObject({
      line: 4,
      confidence: "heuristic",
    });
    // Same text: the same element.
    expect(locateInHtml(list, "html > body > ul > li:nth-child(2)", "<li>B</li>")).toMatchObject({
      line: 4,
      confidence: "exact",
    });
    // <html> exists once per document: the path alone names it.
    expect(locateInHtml(PAGE, "html", "<html>")).toEqual({
      line: 2,
      column: 1,
      confidence: "exact",
    });
  });
});
