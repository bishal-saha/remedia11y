/**
 * next.config.ts helper: `export default withRemedia11y({ ...your config })`.
 *
 * Adds a Turbopack rule that runs the remedia11y loader on the project's own .tsx and .jsx files,
 * in `next dev` only (`development` condition; never `next build`). Existing rules for the same
 * globs are kept and run after ours.
 */
import { fileURLToPath } from "node:url";

/** Only the part of NextConfig this helper touches (no dependency on the next package). */
export interface NextConfigLike {
  turbopack?: { rules?: Record<string, unknown> } & Record<string, unknown>;
  [key: string]: unknown;
}

/** The loader next to this file: next-loader.ts from source, next-loader.js once compiled. */
const EXT = import.meta.url.endsWith(".ts") ? ".ts" : ".js";
export const LOADER_PATH = fileURLToPath(new URL(`./next-loader${EXT}`, import.meta.url));

export function withRemedia11y<T extends NextConfigLike>(
  config: T,
): T & { turbopack: { rules: Record<string, unknown> } } {
  const rules: Record<string, unknown> = { ...(config.turbopack?.rules ?? {}) };
  const ours = {
    condition: { all: [{ not: "foreign" }, "development"] },
    loaders: [LOADER_PATH],
  };
  for (const glob of ["*.tsx", "*.jsx"]) {
    const existing = rules[glob];
    const list = existing === undefined ? [] : Array.isArray(existing) ? existing : [existing];
    rules[glob] = [ours, ...list];
  }
  return { ...config, turbopack: { ...(config.turbopack ?? {}), rules } };
}
