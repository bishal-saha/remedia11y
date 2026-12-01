/**
 * Vite plugin: `plugins: [remedia11y(), react()]`. Adds data-r11y-src to host JSX elements in the
 * project's own .tsx/.jsx files, on the dev server only (`apply: "serve"`), before the React plugin
 * compiles JSX (`enforce: "pre"`).
 */
import { injectSourceAttributes } from "./inject.ts";

/** The part of Vite's Plugin type used here (no dependency on the vite package). */
export interface VitePluginLike {
  name: string;
  apply: "serve";
  enforce: "pre";
  configResolved(config: { root: string }): void;
  transform(code: string, id: string): { code: string; map: unknown } | null;
}

export function remedia11y(): VitePluginLike {
  let root = process.cwd();
  return {
    name: "remedia11y-source",
    apply: "serve",
    enforce: "pre",
    configResolved(config) {
      root = config.root;
    },
    transform(code, id) {
      const file = id.split("?")[0] ?? id;
      if (file.includes("/node_modules/") || !/\.[jt]sx$/.test(file)) return null;
      const result = injectSourceAttributes(code, file, root);
      return result.map === null ? null : { code: result.code, map: result.map };
    },
  };
}
