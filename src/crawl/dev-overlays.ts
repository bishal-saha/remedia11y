/**
 * Development servers add their own UI to every page: Next's dev tools button and error overlay
 * (<nextjs-portal>), Vite's error overlay, Astro's toolbar. It is not part of the site, so the
 * scan never opens it as a state and drops findings inside it.
 */
import type { Finding } from "../model.ts";

export const DEV_OVERLAY_TAGS = ["nextjs-portal", "vite-error-overlay", "astro-dev-toolbar"];

/** The finding's element sits inside a dev-server overlay (its path passes through one). */
export function inDevOverlay(finding: Finding): boolean {
  return finding.ancestry.some((path) =>
    path
      .split(/ >>> | > /)
      .some((part) => DEV_OVERLAY_TAGS.includes(part.replace(/:nth-child\(\d+\)$/, "").trim())),
  );
}
