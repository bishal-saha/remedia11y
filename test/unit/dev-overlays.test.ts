import { describe, expect, it } from "vitest";
import { inDevOverlay } from "../../src/crawl/dev-overlays.ts";
import type { Finding } from "../../src/model.ts";

const at = (ancestry: string) => ({ ancestry: [ancestry] }) as Finding;

describe("inDevOverlay", () => {
  it("spots findings inside Next's, Vite's or Astro's dev UI, through shadow roots", () => {
    expect(inDevOverlay(at("html > body > nextjs-portal:nth-child(4) >>> div > button"))).toBe(
      true,
    );
    expect(inDevOverlay(at("html > body > vite-error-overlay"))).toBe(true);
    expect(inDevOverlay(at("html > body > main:nth-child(2) > button"))).toBe(false);
    expect(inDevOverlay(at("html > body > div.nextjs-portal-like"))).toBe(false);
  });
});
