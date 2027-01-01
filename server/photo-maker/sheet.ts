// Draws on a sheet of paper that lies at an angle: every point goes through the same perspective, so
// the print follows the paper as it does in a photo. Text is drawn as outlines, from glyphs.json.
import glyphs from './glyphs.json' with { type: 'json' };

export type Point = [number, number];
export type Face = keyof typeof glyphs;
type Glyph = [number, string];
type Step = [string, number[]];
const parsed = new Map<string, { width: number; steps: Step[] }>();
function outline(face: Face, ch: string) {
  let g = parsed.get(face + ch);
  if (!g) {
    const raw = (glyphs[face] as unknown as Record<string, Glyph>)[ch];
    if (!raw) throw new Error(`No outline for "${ch}": add it to scripts/glyphs.py`);
    g = { width: raw[0], steps: [...raw[1].matchAll(/([MLQCZ])([^MLQCZ]*)/g)].map(([, op, n]) => [op, n ? n.split(' ').map(Number) : []]) };
    parsed.set(face + ch, g);
  }
  return g;
}

/** The same "random" numbers for the same name, so a document looks the same every time. */
export function dice(name: string) {
  let s = 2166136261;
  for (const ch of name) s = Math.imul(s ^ ch.charCodeAt(0), 16777619);
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Maps a w×h sheet onto four corners (clockwise from top left), with a slight curl of the paper. */
export function perspective(w: number, h: number, [a, b, c, d]: Point[], curl = 0) {
  const dx1 = b[0] - c[0], dx2 = d[0] - c[0], sx = a[0] - b[0] + c[0] - d[0];
  const dy1 = b[1] - c[1], dy2 = d[1] - c[1], sy = a[1] - b[1] + c[1] - d[1];
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det, k = (dx1 * sy - sx * dy1) / det;
  return (x: number, y: number): Point => {
    const u = x / w, v = y / h + curl * Math.sin(Math.PI * u) * (1 - 0.6 * (y / h));
    const q = g * u + k * v + 1;
    return [
      ((b[0] - a[0] + g * b[0]) * u + (d[0] - a[0] + k * d[0]) * v + a[0]) / q,
      ((b[1] - a[1] + g * b[1]) * u + (d[1] - a[1] + k * d[1]) * v + a[1]) / q,
    ];
  };
}

type TextOptions = { face?: Face; size?: number; color?: string; align?: 'left' | 'center' | 'right'; track?: number; opacity?: number };

export class Sheet {
  readonly parts: string[] = [];
  constructor(readonly w: number, readonly h: number, readonly map: (x: number, y: number) => Point) {}

  private at(x: number, y: number) { const [a, b] = this.map(x, y); return `${a.toFixed(1)} ${b.toFixed(1)}`; }

  static width(text: string, { face = 'sans', size = 24, track = 0 }: TextOptions = {}) {
    let w = 0;
    for (const ch of text) w += (outline(face, ch).width * size) / 1000 + track;
    return w - (text ? track : 0);
  }

  text(x: number, y: number, text: string, o: TextOptions = {}) {
    const { face = 'sans', size = 24, color = '#23232b', align = 'left', track = 0, opacity = 0.93 } = o;
    const k = size / 1000;
    let at = x - (align === 'left' ? 0 : Sheet.width(text, o) / (align === 'center' ? 2 : 1)), d = '';
    for (const ch of text) {
      const g = outline(face, ch);
      for (const [op, n] of g.steps) {
        d += op;
        for (let i = 0; i < n.length; i += 2) d += `${i ? ' ' : ''}${this.at(at + n[i] * k, y - n[i + 1] * k)}`;
      }
      at += g.width * k + track;
    }
    this.parts.push(`<path d="${d}" fill="${color}" opacity="${opacity}"/>`);
  }

  /** Words wrapped to a width. Returns the y of the line after the last. */
  paragraph(x: number, y: number, width: number, text: string, o: TextOptions & { leading?: number } = {}) {
    const leading = o.leading ?? (o.size ?? 24) * 1.5;
    let line = '';
    for (const word of text.split(/\s+/)) {
      const longer = line ? `${line} ${word}` : word;
      if (line && Sheet.width(longer, o) > width) { this.text(x, y, line, o); y += leading; line = word; } else line = longer;
    }
    this.text(x, y, line, o);
    return y + leading;
  }

  shape(points: Point[], { fill = 'none', stroke, width = 2, opacity = 1, close = true, extra = '' }: { fill?: string; stroke?: string; width?: number; opacity?: number; close?: boolean; extra?: string } = {}) {
    const d = points.map(([x, y], i) => `${i ? 'L' : 'M'}${this.at(x, y)}`).join('') + (close ? 'Z' : '');
    this.parts.push(`<path d="${d}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"` : ''} opacity="${opacity}" ${extra}/>`);
  }

  /** Long edges are cut into short pieces so they bend with the paper. */
  rect(x: number, y: number, w: number, h: number, o: Parameters<Sheet['shape']>[1] = {}) {
    const n = 16, edge = (x1: number, y1: number, x2: number, y2: number) =>
      Array.from({ length: n }, (_, i): Point => [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n]);
    this.shape([...edge(x, y, x + w, y), ...edge(x + w, y, x + w, y + h), ...edge(x + w, y + h, x, y + h), ...edge(x, y + h, x, y)], o);
  }

  rule(x: number, y: number, w: number, color = '#b9b9c0', thick = 1.6) { this.rect(x, y, w, thick, { fill: color }); }

  circle(x: number, y: number, r: number, o: Parameters<Sheet['shape']>[1] = {}, ry = r) {
    this.shape(Array.from({ length: 48 }, (_, i): Point => [x + r * Math.cos((i * Math.PI) / 24), y + ry * Math.sin((i * Math.PI) / 24)]), o);
  }
}
