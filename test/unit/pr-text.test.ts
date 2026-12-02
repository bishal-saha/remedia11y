import { describe, expect, it } from "vitest";
import type { BundleMeta } from "../../src/fix/bundle.ts";
import {
  branchName,
  commitMessage,
  editedByPerson,
  fingerprintOf,
  PR_MARKER,
  parseMarker,
  prBody,
  prTitle,
  stampedBody,
} from "../../src/pr/text.ts";

const meta: BundleMeta = {
  version: 1,
  fingerprint: "a1b2c3d4e5f60718",
  ruleId: "color-contrast",
  help: "Elements must meet minimum color contrast ratio thresholds",
  helpUrl: "https://dequeuniversity.com/rules/axe/4.14/color-contrast",
  impact: "serious",
  wcag: ["1.4.3"],
  level: "AA",
  bestPractice: false,
  codemod: "contrast-color",
  description: "Text colour #999999 → #767676 (4.5:1 on #ffffff)",
  root: "/repo",
  files: ["style.css"],
  source: "style.css:42",
  pages: ["/", "/cart.html"],
  pageCount: 2,
  occurrences: 3,
  target: ".promo",
  html: '<p class="promo">Free returns</p>',
  shown: { page: "/", state: "default" },
  images: true,
  checked: 6,
  notes: ["/: 1204 pixels changed inside the fixed element"],
  draft: null,
};

describe("branch, title, commit", () => {
  it("names the branch after the rule and the fingerprint, safely", () => {
    expect(branchName(meta)).toMatch(/^remedia11y\/color-contrast-[0-9a-f]{8}$/);
    expect(branchName(meta)).toBe(branchName({ ...meta }));
    expect(branchName({ ...meta, fingerprint: "other" })).not.toBe(branchName(meta));
    expect(branchName({ ...meta, ruleId: "Weird_Rule..x" })).toMatch(/^remedia11y\/weird-rule--x-/);
  });

  it("titles say the problem, the criterion and the file", () => {
    expect(prTitle(meta)).toBe(
      "a11y: Elements must meet minimum color contrast ratio thresholds (WCAG 1.4.3 (Level AA)) in style.css",
    );
    expect(prTitle({ ...meta, wcag: [], bestPractice: true, source: null })).toContain(
      "(best practice) in style.css",
    );
    expect(prTitle({ ...meta, files: ["a.css", "b.tsx"] })).toMatch(/in 2 files$/);
    expect(prBody(meta, null)).toContain(
      "Files changed: `style.css`. The element comes from `style.css:42`.",
    );
    expect(commitMessage(meta)).toContain("Verified by remedia11y in 6 page states.");
  });
});

describe("stamped bodies", () => {
  it("record the pushed commit and notice a person's edit to the title or text", () => {
    const body = stampedBody("a11y: t", prBody(meta, null), "a".repeat(40), meta.fingerprint);
    expect(parseMarker(body)).toMatchObject({
      fingerprint: meta.fingerprint,
      commit: "a".repeat(40),
    });
    expect(fingerprintOf(body)).toBe(meta.fingerprint);
    expect(editedByPerson({ title: "a11y: t", body })).toBe(false);
    expect(editedByPerson({ title: "a11y: t", body: body.replace(/\n/g, "\r\n") })).toBe(false);
    expect(editedByPerson({ title: "a11y: better title", body })).toBe(true);
    expect(editedByPerson({ title: "a11y: t", body: `${body}\nReviewer: please also fix X` })).toBe(
      true,
    );
    expect(editedByPerson({ title: "a11y: t", body: "no marker" })).toBe(true);
  });
});

describe("prBody", () => {
  it("has the evidence, the pictures and a checklist for this codemod", () => {
    const body = prBody(meta, { before: "https://x/b.png", after: "https://x/a.png" });
    expect(body.startsWith(PR_MARKER)).toBe(true);
    expect(fingerprintOf(body)).toBe(meta.fingerprint);
    expect(body).toContain("## How it was verified");
    expect(body).toContain("opened 6 page states");
    expect(body).toContain("| ![before](https://x/b.png) | ![after](https://x/a.png) |");
    expect(body).toContain("- [ ] The new colour still fits the design");
    expect(body).toContain("- [ ] Try the changed part with the keyboard alone.");
    expect(body).not.toContain("[!WARNING]");
  });

  it("warns loudly about drafted words", () => {
    const body = prBody(
      {
        ...meta,
        codemod: "draft-name",
        images: false,
        draft: {
          text: "Brown leather boot",
          reason: "the crop shows a boot",
          model: "claude-opus-5-5",
        },
      },
      null,
    );
    expect(body).toContain("> [!WARNING]");
    expect(body).toContain("drafted by claude-opus-5-5");
    expect(body).toContain("`Brown leather boot`");
    expect(body).toContain("**The words are true and useful**");
    expect(body).toContain("No before/after pictures: the change does not show");
    // Pictures exist but were not published: say so, do not claim nothing changed (review #8).
    expect(prBody(meta, null)).toContain("pictures were not published");
  });

  it("keeps page content and model words inert", () => {
    const evil = {
      ...meta,
      target: "img`@everyone`",
      html: "```\n<script>alert(1)</script>\n```",
      notes: ["</details><img src=https://evil.example/x.png>"],
      draft: {
        text: "![x](https://evil.example/t.png) @org/team",
        reason: "<b>[click](https://evil.example)</b> #1",
        model: "m",
      },
    };
    const body = prBody(evil, null);
    expect(body).not.toMatch(/(^|[^`\\])!\[x\]\(https:\/\/evil/);
    expect(body).not.toMatch(/(^|[^\\])\[click\]/);
    expect(body).toContain("````html\n```");
    expect(body).not.toMatch(/^<img/m);
    // Mentions only inside code spans or broken with a word joiner.
    for (const match of body.matchAll(/@(everyone|org)/g)) {
      const before = body.slice(0, match.index);
      expect((before.match(/`/g) ?? []).length % 2 === 1 || body[match.index + 1] === "⁠").toBe(
        true,
      );
    }
  });
});
