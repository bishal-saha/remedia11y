import { SourceMap } from "node:module";
import { describe, expect, it } from "vitest";
import { injectSourceAttributes, isHostTag } from "../../src/mapper/inject.ts";

const ROOT = "/work/shop";
const CARD = `"use client";
import { Button } from "./Button";

type Props<T> = { src: string; items: T[] };

export function Card<T>({ src, items }: Props<T>) {
  return (
    <article className="card">
      <img src={src} />
      <Button onClick={() => {}}>
        <span>Go</span>
      </Button>
      <my-widget />
      <motion.div />
      <>{items.map((_, i) => <li key={i}>{i}</li>)}</>
    </article>
  );
}
`;

const attrs = (code: string) => [...code.matchAll(/data-r11y-src=\{"([^"]+)"\}/g)].map((m) => m[1]);

describe("isHostTag", () => {
  it("follows React's rule: lower-case or dashed names are elements", () => {
    expect(["img", "button", "svg", "my-widget"].map(isHostTag)).toEqual([true, true, true, true]);
    expect(["Button", "Card"].map(isHostTag)).toEqual([false, false]);
  });
});

describe("injectSourceAttributes", () => {
  it("tags every host element with its project-relative file, line and column", () => {
    const result = injectSourceAttributes(CARD, `${ROOT}/components/Card.tsx`, ROOT);
    expect(attrs(result.code)).toEqual([
      "components/Card.tsx:8:5",
      "components/Card.tsx:9:7",
      "components/Card.tsx:11:9",
      "components/Card.tsx:13:7",
      "components/Card.tsx:15:30",
    ]);
    expect(result.count).toBe(5);
  });

  it("leaves components, member tags and fragments alone, and changes nothing else", () => {
    const { code } = injectSourceAttributes(CARD, `${ROOT}/components/Card.tsx`, ROOT);
    expect(code).toContain("<Button onClick={() => {}}>");
    expect(code).toContain("<motion.div />");
    expect(code.replaceAll(/ data-r11y-src=\{"[^"]+"\}/g, "")).toBe(CARD);
  });

  it("keeps an attribute that is already there", () => {
    const code = `export const A = () => <a data-r11y-src="kept:1:1" href="/">x</a>;\n`;
    expect(injectSourceAttributes(code, `${ROOT}/a.tsx`, ROOT)).toEqual({
      code,
      map: null,
      count: 0,
    });
  });

  it("parses .jsx without TypeScript (where <T,> would mean something else)", () => {
    const code = `export const A = () => <p>plain JSX</p>;\n`;
    expect(attrs(injectSourceAttributes(code, `${ROOT}/a.jsx`, ROOT).code)).toEqual(["a.jsx:1:24"]);
  });

  it("returns code that does not parse unchanged, so the bundler reports the real error", () => {
    const broken = "export const A = () => <div>;\n";
    expect(injectSourceAttributes(broken, `${ROOT}/a.tsx`, ROOT)).toEqual({
      code: broken,
      map: null,
      count: 0,
    });
  });

  it("returns a source map that points the shifted code back at the original", () => {
    const file = `${ROOT}/components/Card.tsx`;
    const result = injectSourceAttributes(CARD, file, ROOT);
    const map = new SourceMap(JSON.parse(result.map?.toString() ?? "{}"));
    // "src={src}" on the <img> line moved right by the inserted attribute.
    const generated = result.code.split("\n")[8] as string;
    const column = generated.indexOf("src={src}");
    const original = (CARD.split("\n")[8] as string).indexOf("src={src}");
    expect(map.findEntry(8, column)).toMatchObject({
      originalSource: file,
      originalLine: 8,
      originalColumn: original,
    });
  });
});
