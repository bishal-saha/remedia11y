import { describe, expect, it } from "vitest";
import { LOADER_PATH, withRemedia11y } from "../../src/mapper/next.ts";
import { remedia11y } from "../../src/mapper/vite.ts";

describe("withRemedia11y (next.config)", () => {
  it("adds a development-only rule for the project's .tsx and .jsx files", () => {
    const config = withRemedia11y({ reactStrictMode: true });
    expect(config.reactStrictMode).toBe(true);
    const ours = {
      condition: { all: [{ not: "foreign" }, "development"] },
      loaders: [LOADER_PATH],
    };
    expect(config.turbopack.rules).toEqual({ "*.tsx": [ours], "*.jsx": [ours] });
    expect(LOADER_PATH).toMatch(/next-loader\.ts$/);
  });

  it("keeps the user's own rules and Turbopack options, running ours first", () => {
    const svg = { loaders: ["@svgr/webpack"], as: "*.js" };
    const mdx = { loaders: ["mdx-loader"] };
    const config = withRemedia11y({
      turbopack: { root: "/app", rules: { "*.svg": svg, "*.tsx": mdx } },
    });
    expect(config.turbopack.root).toBe("/app");
    const { rules } = config.turbopack;
    expect(rules["*.svg"]).toBe(svg);
    expect(rules["*.tsx"]).toEqual([expect.objectContaining({ loaders: [LOADER_PATH] }), mdx]);
  });
});

describe("remedia11y() Vite plugin", () => {
  const plugin = remedia11y();
  plugin.configResolved({ root: "/app" });

  it("runs on the dev server only, before the React plugin", () => {
    expect(plugin).toMatchObject({ apply: "serve", enforce: "pre" });
  });

  it("tags the project's JSX and skips everything else", () => {
    const jsx = "export const A = () => <p>x</p>;\n";
    expect(plugin.transform(jsx, "/app/src/A.tsx?v=123")?.code).toContain(
      'data-r11y-src={"src/A.tsx:1:24"}',
    );
    expect(plugin.transform(jsx, "/app/node_modules/lib/A.jsx")).toBeNull();
    expect(plugin.transform("export const a = 1;\n", "/app/src/a.ts")).toBeNull();
    expect(plugin.transform("export const A = () => null;\n", "/app/src/A.tsx")).toBeNull();
  });
});
