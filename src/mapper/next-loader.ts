/**
 * Webpack-style loader for Next.js (Turbopack or webpack): adds data-r11y-src to host JSX elements.
 * Registered by withRemedia11y() in ./next.ts for development builds only.
 */
import { injectSourceAttributes } from "./inject.ts";

/** The small part of the loader API this loader uses (Turbopack implements it). */
interface LoaderContext {
  resourcePath: string;
  rootContext?: string;
  callback(error: Error | null, code?: string, map?: unknown): void;
}

export default function remedia11yLoader(this: LoaderContext, source: string, map?: unknown) {
  const result = injectSourceAttributes(
    source,
    this.resourcePath,
    this.rootContext || process.cwd(),
  );
  // Nothing injected: hand on the incoming map untouched.
  if (result.map === null) this.callback(null, source, map);
  else this.callback(null, result.code, result.map);
}
