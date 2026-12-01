/**
 * Colour arithmetic for the contrast codemod: WCAG relative luminance and contrast ratio, CSS
 * colour parsing (the simple forms a codemod may safely rewrite) and the lightness search.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** #abc, #aabbcc, rgb(1, 2, 3), rgb(1 2 3), and a few names. Anything else → null. */
export function parseColor(value: string): Rgb | null {
  const v = value.trim().toLowerCase();
  const names: Record<string, string> = {
    black: "#000000",
    white: "#ffffff",
    gray: "#808080",
    grey: "#808080",
    silver: "#c0c0c0",
  };
  const hex = names[v] ?? v;
  let m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(hex);
  if (m) {
    const [r, g, b] = [m[1], m[2], m[3]].map((d) => Number.parseInt(`${d}${d}`, 16)) as [
      number,
      number,
      number,
    ];
    return { r, g, b };
  }
  m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(hex);
  if (m) {
    return {
      r: Number.parseInt(m[1] as string, 16),
      g: Number.parseInt(m[2] as string, 16),
      b: Number.parseInt(m[3] as string, 16),
    };
  }
  m = /^rgb\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*\)$/.exec(v);
  if (m) {
    const [r, g, b] = [m[1], m[2], m[3]].map(Number) as [number, number, number];
    if ([r, g, b].every((c) => c <= 255)) return { r, g, b };
  }
  return null;
}

export const toHex = ({ r, g, b }: Rgb) =>
  `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** WCAG 2.x relative luminance. */
export function luminance({ r, g, b }: Rgb): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

function toHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const [rr, gg, bb] = [r / 255, g / 255, b / 255];
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rr) h = (gg - bb) / d + (gg < bb ? 6 : 0);
  else if (max === gg) h = (bb - rr) / d + 2;
  else h = (rr - gg) / d + 4;
  return { h: h / 6, s, l };
}

function fromHsl({ h, s, l }: { h: number; s: number; l: number }): Rgb {
  if (s === 0) return { r: l * 255, g: l * 255, b: l * 255 };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t0: number) => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return { r: channel(h + 1 / 3) * 255, g: channel(h) * 255, b: channel(h - 1 / 3) * 255 };
}

/**
 * The colour closest to `fg` (same hue and saturation, only lightness moved, by as little as
 * possible) that reaches `ratio` against `bg`. Darker on a light background, lighter on a dark
 * one. Rounded to whole RGB values, then checked again. Null when even black/white cannot reach it.
 */
export function fixContrast(fg: Rgb, bg: Rgb, ratio: number): Rgb | null {
  if (contrast(fg, bg) >= ratio) return fg;
  const hsl = toHsl(fg);
  const darker = luminance(bg) > 0.18;
  const target = darker ? 0 : 1;
  const passes = (l: number) => {
    const c = round(fromHsl({ ...hsl, l }));
    return contrast(c, bg) >= ratio;
  };
  if (!passes(target)) return null;
  // Binary search between the current lightness (fails) and the extreme (passes).
  let fail = hsl.l;
  let pass = target;
  for (let i = 0; i < 30; i++) {
    const mid = (fail + pass) / 2;
    if (passes(mid)) pass = mid;
    else fail = mid;
  }
  return round(fromHsl({ ...hsl, l: pass }));
}

const round = ({ r, g, b }: Rgb): Rgb => ({ r: Math.round(r), g: Math.round(g), b: Math.round(b) });

/** axe's colour-contrast summary → the colours and the ratio it asks for. */
export function parseContrastSummary(summary: string): { fg: Rgb; bg: Rgb; ratio: number } | null {
  const fg = /foreground color: (#[0-9a-f]{6})/i.exec(summary)?.[1];
  const bg = /background color: (#[0-9a-f]{6})/i.exec(summary)?.[1];
  const ratio = /Expected contrast ratio of ([\d.]+):1/i.exec(summary)?.[1];
  if (!fg || !bg || !ratio) return null;
  const f = parseColor(fg);
  const b = parseColor(bg);
  return f && b ? { fg: f, bg: b, ratio: Number(ratio) } : null;
}
