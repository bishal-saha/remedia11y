import { describe, expect, it } from "vitest";
import { normaliseUrl, resolveLinks } from "../../src/crawl/urls.ts";

describe("normaliseUrl", () => {
  it("drops the fragment and sorts the query", () => {
    expect(normaliseUrl("http://shop.test/a?b=2&a=1#top")).toBe("http://shop.test/a?a=1&b=2");
  });

  it("treats index.html as the folder itself", () => {
    expect(normaliseUrl("http://shop.test/index.html")).toBe("http://shop.test/");
    expect(normaliseUrl("http://shop.test/boots/index.html")).toBe("http://shop.test/boots/");
  });

  it("removes default ports and lower-cases the host", () => {
    expect(normaliseUrl("HTTPS://Shop.Test:443/x")).toBe("https://shop.test/x");
  });

  it("resolves relative links against a base", () => {
    expect(normaliseUrl("../cart.html", "http://shop.test/boots/a.html")).toBe(
      "http://shop.test/cart.html",
    );
  });

  it("returns null for anything that is not an http(s) page address", () => {
    for (const raw of [
      "mailto:a@b.test",
      "javascript:void(0)",
      "tel:123",
      "ftp://x.test/",
      "http://[broken",
    ]) {
      expect(normaliseUrl(raw, "http://shop.test/")).toBeNull();
    }
  });
});

describe("resolveLinks", () => {
  const start = "http://shop.test/";
  const page = "http://shop.test/boots/";

  it("keeps same-origin page links, normalised and de-duplicated", () => {
    const hrefs = ["a.html", "./a.html#reviews", "/cart.html", "http://shop.test/cart.html?"];
    expect(resolveLinks(hrefs, page, start, [])).toEqual([
      "http://shop.test/boots/a.html",
      "http://shop.test/cart.html",
    ]);
  });

  it("drops other origins, including another port or scheme", () => {
    const hrefs = ["https://example.invalid/x", "http://shop.test:8080/", "https://shop.test/"];
    expect(resolveLinks(hrefs, page, start, [])).toEqual([]);
  });

  it("drops in-page anchors, non-page files and excluded paths", () => {
    const hrefs = ["#main", "", "/brochure.pdf", "/img/boot.JPG", "/logout", "/admin/users"];
    expect(resolveLinks(hrefs, page, start, ["/logout", "/admin"])).toEqual([]);
  });
});
