import { describe, expect, it } from "vitest";
import { namePlacement } from "../../src/llm/name-source.ts";

const FILES: Record<string, string> = {
  "components/ProductCard.tsx": `import { Button } from "./Button";

export function ProductCard({ name, image, alt }: { name: string; image: string; alt?: string }) {
  return (
    <article className="card">
      <img src={image} alt={alt} width={120} height={80} />
      <Button>
        <span aria-hidden="true">+</span>
      </Button>
    </article>
  );
}
`,
  "components/Button.tsx": `export function Button({ label, children }: { label?: string; children?: unknown }) {
  return (
    <button type="button" className="icon-button" aria-label={label}>
      {children}
    </button>
  );
}
`,
  "app/page.tsx": `export default function Home() {
  return (
    <>
      <ProductCard name="Ridge" image="/boot.svg" />
      <ProductCard name="Scree" image="/boot.svg" alt={pick()} />
      <img src="/hero.svg" />
      {items.map((item) => <img key={item.id} src={item.src} alt={item.alt} />)}
    </>
  );
}
`,
  "components/Gallery.tsx": `export function Gallery({ items }: { items: { src: string; alt?: string }[] }) {
  return (
    <ul>
      {items.map(({ src, alt }) => (
        <img key={src} src={src} alt={alt} />
      ))}
    </ul>
  );
}
`,
  "index.html": `<main>\n  <img src="hero.svg" class="hero">\n  <input type="email" aria-labelledby="t">\n</main>\n`,
};
const read = (file: string) => FILES[file] as string;
const owner = (component: string, file: string, line: number, column: number) => ({
  component,
  at: { file, line, column },
});

describe("namePlacement", () => {
  it("writes a missing alt on the element itself (JSX and HTML)", () => {
    expect(
      namePlacement({ file: "app/page.tsx", line: 6, column: 7 }, [], "alt", read),
    ).toMatchObject({
      where: "host",
      attr: "alt",
      existing: null,
    });
    expect(
      namePlacement({ file: "index.html", line: 2, column: 3 }, [], "alt", read),
    ).toMatchObject({
      where: "host",
      file: "index.html",
    });
  });

  it("follows a forwarded prop to the call site: alt={alt} → <ProductCard alt=…>", () => {
    expect(
      namePlacement(
        { file: "components/ProductCard.tsx", line: 6, column: 7 },
        [owner("ProductCard", "app/page.tsx", 4, 7)],
        "alt",
        read,
      ),
    ).toMatchObject({ where: "call-site", file: "app/page.tsx", prop: "alt", existing: null });
  });

  it("follows aria-label={label} to <Button label=…> for a missing name", () => {
    expect(
      namePlacement(
        { file: "components/Button.tsx", line: 3, column: 5 },
        [owner("Button", "components/ProductCard.tsx", 7, 7)],
        "name",
        read,
      ),
    ).toMatchObject({ where: "call-site", file: "components/ProductCard.tsx", prop: "label" });
  });

  it("leaves to a person: computed values, local variables, aria-labelledby, unknown call sites", () => {
    // The second card's caller computes alt={pick()}.
    expect(
      namePlacement(
        { file: "components/ProductCard.tsx", line: 6, column: 7 },
        [owner("ProductCard", "app/page.tsx", 5, 7)],
        "alt",
        read,
      ),
    ).toMatchObject({ reason: expect.stringContaining("computes alt") });
    // item.alt inside .map(): not a prop of the component.
    expect(
      namePlacement({ file: "app/page.tsx", line: 7, column: 28 }, [], "alt", read),
    ).toMatchObject({
      reason: expect.stringContaining("computed"),
    });
    expect(
      namePlacement({ file: "index.html", line: 3, column: 3 }, [], "label", read),
    ).toMatchObject({
      reason: expect.stringContaining("aria-labelledby"),
    });
    expect(
      namePlacement({ file: "components/ProductCard.tsx", line: 6, column: 7 }, [], "alt", read),
    ).toMatchObject({ reason: expect.stringContaining("is unknown") });
  });

  it("does not follow a prop of an inner callback to the outer component's call site (review p5-s08)", () => {
    expect(
      namePlacement(
        { file: "components/Gallery.tsx", line: 5, column: 9 },
        [owner("Gallery", "app/page.tsx", 4, 7)],
        "alt",
        read,
      ),
    ).toMatchObject({
      reason: expect.stringContaining("belongs to an inner function, not to Gallery"),
    });
  });
});
