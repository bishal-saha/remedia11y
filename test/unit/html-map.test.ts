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
    ).toEqual({ line: 8, column: 5 });
    expect(locateInHtml(PAGE, "html", "<html>")).toEqual({ line: 2, column: 1 });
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
});
