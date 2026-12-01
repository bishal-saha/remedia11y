import { describe, expect, it } from "vitest";
import { pickCulprits, type ReflowNode } from "../../src/checks/reflow.ts";

/** Shorthand: id, parent, then flags. Unset flags are false. */
function node(id: number, parent: number | null, flags: Partial<ReflowNode> = {}): ReflowNode {
  return {
    id,
    parent,
    overflows: false,
    textOverflows: false,
    exempt: false,
    clips: false,
    ...flags,
  };
}

describe("pickCulprits", () => {
  it("reports nothing when nothing overflows", () => {
    expect(pickCulprits([node(1, null), node(2, 1)])).toEqual([]);
  });

  it("reports the outermost overflowing element, not the ones inside it", () => {
    // main > .banner (600 px) > p: the banner is the thing to fix.
    const nodes = [node(1, null), node(2, 1, { overflows: true }), node(3, 2, { overflows: true })];
    expect(pickCulprits(nodes)).toEqual([2]);
  });

  it("reports every overflowing sibling (grouping merges identical ones later)", () => {
    const nodes = [
      node(1, null),
      node(2, 1, { overflows: true }),
      node(3, 1, { overflows: true }),
      node(4, 1),
    ];
    expect(pickCulprits(nodes)).toEqual([2, 3]);
  });

  it("ignores 2-D content and whatever is inside it", () => {
    const nodes = [
      node(1, null, { overflows: true, exempt: true }),
      node(2, 1, { overflows: true }),
    ];
    expect(pickCulprits(nodes)).toEqual([]);
  });

  it("ignores what overflows inside a container that scrolls on its own, but not the container", () => {
    const nodes = [
      node(1, null, { clips: true }),
      node(2, 1, { overflows: true }),
      node(3, null, { clips: true, overflows: true }),
    ];
    expect(pickCulprits(nodes)).toEqual([3]);
  });

  it("falls back to the deepest element whose text is too wide", () => {
    // main > p > a (a long unbroken URL): every ancestor's content overflows too.
    const nodes = [
      node(1, null, { textOverflows: true }),
      node(2, 1, { textOverflows: true }),
      node(3, 2, { textOverflows: true }),
      node(4, 1),
    ];
    expect(pickCulprits(nodes)).toEqual([3]);
  });

  it("prefers boxes over text when both are present", () => {
    const nodes = [node(1, null, { textOverflows: true }), node(2, 1, { overflows: true })];
    expect(pickCulprits(nodes)).toEqual([2]);
  });
});
