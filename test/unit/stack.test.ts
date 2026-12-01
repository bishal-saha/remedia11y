import { describe, expect, it } from "vitest";
import { creationFrame, parseFrame, Symbolicator } from "../../src/mapper/stack.ts";

describe("parseFrame", () => {
  it("reads client chunk frames", () => {
    expect(
      parseFrame(
        "    at Wishlist (http://localhost:4310/_next/static/chunks/app_0abc._.js:18:242)",
      ),
    ).toEqual({
      fn: "Wishlist",
      url: "http://localhost:4310/_next/static/chunks/app_0abc._.js",
      line: 18,
      column: 242,
    });
  });

  it("unwraps React's Server Component frames and drops the replay query", () => {
    expect(
      parseFrame(
        "    at Home (about://React/Server/file:///app/.next/dev/server/chunks/ssr/x._.js?14:122:292)",
      ),
    ).toEqual({
      fn: "Home",
      url: "file:///app/.next/dev/server/chunks/ssr/x._.js",
      line: 122,
      column: 292,
    });
  });

  it("reads anonymous frames and rejects other lines", () => {
    expect(parseFrame("    at http://localhost/x.js:1:2")).toMatchObject({ fn: "", line: 1 });
    expect(parseFrame("Error: react-stack-top-frame")).toBeNull();
  });
});

describe("creationFrame", () => {
  it("skips React's jsx helpers and returns the component's frame", () => {
    const stack = [
      "Error: react-stack-top-frame",
      "    at exports.jsxDEV (http://h/chunks/react.js:247:33)",
      "    at Wishlist (http://h/chunks/app.js:18:242)",
      "    at Object.react_stack_bottom_frame (http://h/chunks/react-dom.js:15013:24)",
    ].join("\n");
    expect(creationFrame(stack)?.fn).toBe("Wishlist");
    const server = [
      "Error: react-stack-top-frame",
      "    at fakeJSXCallSite (http://h/chunks/rsc.js:2093:21)",
      "    at ProductCard (about://React/Server/file:///app/x.js?2:133:292)",
    ].join("\n");
    expect(creationFrame(server)?.fn).toBe("ProductCard");
  });
});

describe("Symbolicator.projectFile", () => {
  const s = new Symbolicator({ root: "/work/shop", origin: "http://localhost:4320/" });
  const chunk = "http://localhost:4320/src/App.tsx";

  it("turns the usual source names into project-relative paths", () => {
    expect(s.projectFile("file:///work/shop/components/Card.tsx", chunk)).toBe(
      "components/Card.tsx",
    );
    expect(s.projectFile("turbopack:///[project]/app/page.tsx", chunk)).toBe("app/page.tsx");
    // Vite: relative to the module URL, and URL paths are paths from the project root.
    expect(s.projectFile("App.tsx", chunk)).toBe("src/App.tsx");
    expect(s.projectFile("/@fs/work/shop/lib/x.tsx", chunk)).toBe("lib/x.tsx");
  });

  it("refuses anything outside the project, in node_modules or in .next", () => {
    for (const name of [
      "file:///etc/passwd",
      "file:///work/shop/node_modules/next/dist/client/link.js",
      "file:///work/shop/.next/dev/server/x.js",
      "http://evil.example/src/App.tsx",
      "turbopack:///[project]/../../outside.tsx",
    ]) {
      expect(s.projectFile(name, chunk)).toBeNull();
    }
    // A URL cannot climb above the site's root, so ".." in a Vite name stays inside the project.
    expect(s.projectFile("../../../etc/passwd", chunk)).toBe("etc/passwd");
  });
});
