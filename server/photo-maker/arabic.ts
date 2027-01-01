// Sets the demo's Arabic letter. Arabic letters join and run right to left, so HarfBuzz shapes each run
// (hb-view, `brew install harfbuzz`) with a font already on the Mac. Only the finished photo is saved.
import { execFileSync } from 'node:child_process';

import { Sheet, type Point } from './sheet.ts';

const FONT = '/System/Library/Fonts/SFArabic.ttf';
type Run = { width: number; steps: [string, number[]][] };
const saved = new Map<string, Run>();

/** One run of Arabic, as outlines at size 100 with the baseline at 0. */
function shape(text: string, bold: boolean): Run {
  const key = `${bold}${text}`, had = saved.get(key);
  if (had) return had;
  const svg = execFileSync('hb-view', ['--output-format=svg', '--font-size=100', '--margin=0', '--direction=rtl', `--variations=wght=${bold ? 700 : 400}`, FONT, `--text=${text}`], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' } });
  const glyphs = new Map([...svg.matchAll(/<g id="(glyph-[\d-]+)">\s*(?:<path d="([^"]*)"\s*\/>)?/g)].map(([, id, d]) => [id, d ?? '']));
  const uses = [...svg.matchAll(/<use xlink:href="#(glyph-[\d-]+)" x="([-\d.]+)" y="([-\d.]+)"/g)];
  if (!uses.length) throw new Error(`hb-view drew nothing for "${text}"`);
  // The baseline is where most letters stand: a mark above or below may come first.
  const ys = uses.map((u) => Number(u[3])), base = ys.toSorted((a, b) => ys.filter((y) => y === b).length - ys.filter((y) => y === a).length)[0];
  const steps = uses.flatMap(([, id, x, y]) => [...glyphs.get(id)!.matchAll(/([MLCZ])([^MLCZ]*)/g)].map(([, op, n]): [string, number[]] =>
    [op, n.trim() ? n.trim().split(/[\s,]+/).map((v, i) => Number(v) + (i % 2 ? Number(y) - base : Number(x))) : []]));
  const run = { width: Number(svg.match(/viewBox="0 0 ([\d.]+)/)![1]), steps };
  saved.set(key, run);
  return run;
}

type Options = { size: number; bold?: boolean; color?: string };
/** Numbers and Latin words read left to right inside the line, in the font of the other letters. */
const partsOf = (text: string) => text.split(/([0-9A-Za-z](?:[0-9A-Za-z:./-]*[0-9A-Za-z])?)/).filter(Boolean).map((t) => ({ t, latin: /^[0-9A-Za-z]/.test(t) }));
const latin = (o: Options) => ({ face: o.bold ? 'sansBold' : 'sans', size: o.size, color: o.color } as const);
const widthOf = (text: string, o: Options) => partsOf(text).reduce((w, p) => w + (p.latin ? Sheet.width(p.t, latin(o)) : (shape(p.t, !!o.bold).width * o.size) / 100), 0);

/** Draws from the right edge, leftwards. */
function line(s: Sheet, right: number, y: number, text: string, o: Options) {
  let at = right, d = '';
  for (const p of partsOf(text)) {
    at -= widthOf(p.t, o);
    if (p.latin) { s.text(at, y, p.t, latin(o)); continue; }
    for (const [op, n] of shape(p.t, !!o.bold).steps) {
      d += op;
      for (let i = 0; i < n.length; i += 2) { const [x, py]: Point = s.map(at + (n[i] * o.size) / 100, y + (n[i + 1] * o.size) / 100); d += `${x.toFixed(1)} ${py.toFixed(1)} `; }
    }
  }
  s.parts.push(`<path d="${d}" fill="${o.color ?? '#23232b'}" opacity="0.93"/>`);
}
function paragraph(s: Sheet, right: number, y: number, width: number, text: string, o: Options) {
  let now = '';
  for (const word of text.split(' ')) {
    const longer = now ? `${now} ${word}` : word;
    if (now && widthOf(longer, o) > width) { line(s, right, y, now, o); y += o.size * 1.75; now = word; } else now = longer;
  }
  line(s, right, y, now, o);
  return y + o.size * 1.75;
}

/** First two lines: the letterhead. Then "label: value" lines as details, and the rest as paragraphs. */
export function setArabicPage(s: Sheet, text: string, accent: string, foot: string) {
  const m = 84, right = s.w - m, full = s.w - 2 * m, [clinic, heading, ...rest] = text.split('\n');
  s.circle(m + 44, 116, 44, { fill: accent }); s.rect(m + 37, 92, 14, 48, { fill: '#fdfdfb' }); s.rect(m + 20, 109, 48, 14, { fill: '#fdfdfb' });
  line(s, right, 112, clinic, { size: 34, bold: true, color: accent });
  line(s, right, 158, heading, { size: 26, color: '#62626d' });
  s.rule(m, 192, full, accent, 3);
  let y = 268, details = true;
  for (const t of rest) {
    if (!t) { y += 40; details = false; continue; }
    const at = t.indexOf(': ');
    if (details && at > 0) {
      line(s, right, y, t.slice(0, at), { size: 31, color: '#62626d' });
      line(s, right - 200, y, t.slice(at + 2), { size: 31, bold: true }); y += 60;
    } else y = paragraph(s, right, y, full, t, { size: 31 }) + 26;
  }
  s.rule(m, s.h - 84, full, '#c9c9cf', 1.2);
  s.text(m, s.h - 54, foot, { face: 'sans', size: 16, color: '#62626d' });
  return y;
}
