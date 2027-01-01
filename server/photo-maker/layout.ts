// Sets a demo document's text as the printed page it stands for: letterhead, details, tables, signature.
// Every word comes from the text itself, so what the photo says and what Usra quotes can't drift apart.
import { dice, Sheet, type Face, type Point } from './sheet.ts';

export type Look = {
  size: [number, number]; kind: 'letter' | 'card' | 'receipt';
  accent: string; logo: 'cross' | 'drop' | 'leaf' | 'eye' | 'wave' | 'pearl' | 'shield'; head: 'left' | 'center' | 'band';
  serif?: boolean; paper?: string; signature?: boolean; stamp?: string; barcode?: boolean;
};

const INK = '#25252d', SOFT = '#62626d';
/** What is printed at the foot, so a picture that leaves the app still says what it is. */
export const FOOT = 'Fictional organisation. Made for the Usra demo, not a real document.';

function logo(s: Sheet, kind: Look['logo'], x: number, y: number, r: number, color: string, back: string) {
  const arc = (cx: number, cy: number, rad: number, from: number, to: number, n = 20): Point[] =>
    Array.from({ length: n + 1 }, (_, i) => { const a = from + ((to - from) * i) / n; return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)]; });
  const P = Math.PI;
  if (kind === 'cross') {
    s.circle(x, y, r, { fill: color });
    s.rect(x - r * 0.16, y - r * 0.55, r * 0.32, r * 1.1, { fill: back }); s.rect(x - r * 0.55, y - r * 0.16, r * 1.1, r * 0.32, { fill: back });
  } else if (kind === 'drop') {
    s.shape([[x, y - r], ...arc(x, y + r * 0.3, r * 0.7, -0.35, P + 0.35)], { fill: color });
    s.shape(arc(x, y + r * 0.3, r * 0.42, 0.5, 1.6), { stroke: back, width: r * 0.12, close: false });
  } else if (kind === 'leaf') {
    for (const side of [-1, 1]) s.shape([[x, y + r], ...Array.from({ length: 15 }, (_, i): Point => { const t = i / 14; return [x + side * r * (0.1 + Math.sin(t * P) * 0.75), y + r * (0.8 - t * 1.7)]; }), [x, y - r * 0.5]], { fill: color, opacity: side < 0 ? 1 : 0.6 });
  } else if (kind === 'eye') {
    s.shape([...arc(x, y + r * 0.62, r * 1.15, -P + 0.55, -0.55), ...arc(x, y - r * 0.62, r * 1.15, 0.55, P - 0.55)], { stroke: color, width: r * 0.14 });
    s.circle(x, y, r * 0.36, { fill: color });
  } else if (kind === 'wave') {
    for (let i = 0; i < 3; i++) s.shape(Array.from({ length: 25 }, (_, n): Point => [x - r + (n * r) / 12, y - r * 0.5 + i * r * 0.5 + Math.sin(n / 2.6) * r * 0.16]), { stroke: color, width: r * 0.14, close: false, opacity: 1 - i * 0.25 });
  } else if (kind === 'pearl') {
    s.circle(x, y, r, { stroke: color, width: r * 0.1 }); s.circle(x, y, r * 0.62, { fill: color }); s.circle(x - r * 0.2, y - r * 0.22, r * 0.14, { fill: back });
  } else {
    s.shape([[x - r * 0.8, y - r * 0.8], [x, y - r], [x + r * 0.8, y - r * 0.8], ...arc(x, y - r * 0.1, r * 0.8, 0, P).map(([a, b]): Point => [a, b + (b > y ? (b - y) * 0.35 : 0)])], { fill: color });
    s.shape([[x - r * 0.35, y], [x - r * 0.08, y + r * 0.28], [x + r * 0.4, y - r * 0.35]], { stroke: back, width: r * 0.16, close: false });
  }
}

/** A pen scribble, not anyone's real signature. */
function signature(s: Sheet, x: number, y: number, name: string) {
  const r = dice(`${name} signs`), points: Point[] = [];
  const loops = 5 + Math.floor(r() * 3), tall = Array.from({ length: loops + 1 }, () => 0.15 + r() ** 2 * 1.4);
  for (let t = 0; t <= loops; t += 0.05) {
    const i = Math.floor(t), high = tall[i] * (i === 0 ? 0.4 : 1) + (i === 0 ? 1.5 : 0);
    const open = 6 + tall[(i + 2) % tall.length] * 9;
    points.push([x + t * 27 + open * Math.sin(t * 6.28), y - 15 * high * (1 - Math.cos(t * 6.28)) - t * 2.5 + 5 * Math.sin(t * 2.3)]);
  }
  points.push([x + loops * 30 + 70, y - 12 - r() * 14]);
  s.shape(points, { stroke: '#23408e', width: 2.8, close: false, opacity: 0.85 });
}

function stamp(s: Sheet, x: number, y: number, words: string, color: string) {
  const o = { stroke: color, opacity: 0.5 };
  s.circle(x, y, 82, { ...o, width: 4 }); s.circle(x, y, 72, { ...o, width: 1.6 });
  const [top, ...rest] = words.split('|');
  s.text(x, y - 8, top, { face: 'sansBold', size: 21, color, align: 'center', opacity: 0.55, track: 1.5 });
  rest.forEach((line, i) => s.text(x, y + 18 + i * 22, line, { size: 16, color, align: 'center', opacity: 0.55 }));
}

function barcode(s: Sheet, x: number, y: number, w: number, h: number, name: string) {
  const r = dice(`${name} bars`);
  for (let at = x; at < x + w;) { const bar = 2 + Math.floor(r() * 3) * 2; s.rect(at, y, Math.min(bar, x + w - at), h, { fill: INK, opacity: 0.9 }); at += bar + 2 + Math.floor(r() * 3) * 2; }
}

const FIELD = /^([^:.]{2,42}): (.+)$/, LAB = /^(.+?): (.+?) \(reference range (.+)\)$/;
const isHeading = (line: string) => line.length < 32 && !/[.:,!?]$/.test(line) && !FIELD.test(line) && !/^Dr\. |^- |^\s/.test(line);

/** Returns where the text ends. `grow` makes short letters larger, so they fill their page as real ones do. */
export function setPage(s: Sheet, text: string, look: Look, key: string, grow = 1) {
  const { w, h } = s, { accent } = look, paper = look.paper ?? '#fdfdfb';
  const body: Face = look.serif ? 'serif' : 'sans', bold: Face = look.serif ? 'serifBold' : 'sansBold';
  const card = look.kind === 'card', receipt = look.kind === 'receipt';
  const m = receipt ? 48 : card ? 64 : 92, size = (receipt ? 23 : card ? 27 : 24) * grow, full = w - m * 2;
  const [first, ...blocks] = text.split('\n\n').map((b) => b.split('\n'));
  let [org, sub] = [first[0], first.slice(1).join(' ')];
  if (org.includes(' - ')) [org, sub] = [org.split(' - ')[0], org.split(' - ')[1]];
  const made = org.match(/ \((DEMO[^)]*)\)/)?.[1] ?? 'DEMO', name = org.replace(/ \(DEMO[^)]*\)/, '');

  // Letterhead. The word DEMO stays beside the name.
  let y: number;
  const fit = (max: number, start: number) => { let z = start; while (Sheet.width(name, { face: bold, size: z, track: 1 }) > max) z--; return z; };
  if (look.head === 'band') {
    s.rect(0, 0, w, card ? 138 : 168, { fill: accent });
    logo(s, look.logo, m + 40, card ? 69 : 84, 40, '#ffffff', accent);
    s.text(m + 104, card ? 66 : 80, name, { face: bold, size: fit(full - 190, 36), color: '#ffffff', track: 1 });
    s.text(m + 104, card ? 100 : 118, sub, { face: body, size: 23, color: '#ffffff', opacity: 0.9 });
    s.text(w - m, card ? 66 : 80, made, { face: 'sansBold', size: 15, color: '#ffffff', align: 'right', opacity: 0.8, track: 1 });
    y = card ? 200 : 246;
  } else if (look.head === 'center') {
    logo(s, look.logo, w / 2, receipt ? 78 : 104, receipt ? 32 : 42, accent, paper);
    s.text(w / 2, receipt ? 152 : 190, name, { face: bold, size: fit(full, receipt ? 32 : 36), color: accent, align: 'center', track: 1 });
    s.text(w / 2, receipt ? 180 : 218, made, { face: 'sansBold', size: 14, color: SOFT, align: 'center', track: 2 });
    s.text(w / 2, receipt ? 220 : 262, sub, { face: body, size: 25, align: 'center' });
    y = receipt ? 252 : 290;
    s.rule(m, y, full, receipt ? '#8b8b92' : accent, 2); y += receipt ? 46 : 58;
  } else {
    logo(s, look.logo, m + 42, 112, 42, accent, paper);
    s.text(m + 108, 106, name, { face: bold, size: fit(full - 200, 34), color: accent, track: 1 });
    s.text(m + 108, 142, sub, { face: body, size: 23, color: SOFT });
    s.text(w - m, 106, made, { face: 'sansBold', size: 15, color: SOFT, align: 'right', track: 1 });
    s.rule(m, 180, full, accent, 3); y = 246;
  }

  const line = size * 1.56;
  const fields = (rows: RegExpMatchArray[]) => {
    const big = (label: string) => /appointment|^Review$/i.test(label) && look.kind !== 'receipt';
    const col = Math.min(full * 0.54, Math.max(0, ...rows.filter((r) => !big(r[1])).map((r) => Sheet.width(r[1], { face: body, size }))) + 34);
    for (const [, label, value] of rows) {
      if (big(label)) {
        // The one thing a reader looks for, set off as clinics do.
        const o = { face: bold, size: size + 2 }, two = Sheet.width(value, o) > full - 52, tall = (two ? 3.9 : 2.5) * size + 30;
        const top = y - size;
        s.rect(m, top, full, tall, { fill: accent, opacity: 0.09 }); s.rect(m, top, 6, tall, { fill: accent });
        s.text(m + 26, top + size * 1.3, label, { face: body, size: size - 4, color: SOFT });
        s.paragraph(m + 26, top + size * 2.75, full - 52, value, { ...o, leading: size * 1.4 }); y = top + tall + size * 1.9;
      } else {
        s.text(m, y, label, { face: body, size, color: SOFT });
        y = s.paragraph(m + col, y, full - col, value, { face: bold, size, leading: line });
      }
    }
  };

  for (const block of blocks) {
    let lines = block;
    const lab = lines.filter((l) => LAB.test(l));
    if (lines.length > 1 && isHeading(lines[0])) {
      s.text(m, y, lines[0], { face: bold, size: size + 2, color: accent }); s.rule(m, y + 12, full, accent, 1.4); y += line + 14; lines = lines.slice(1);
    }
    if (lab.length) {
      const cols = [m + 16, m + full * 0.46, m + full * 0.7];
      s.rect(m, y - size * 1.15, full, size * 1.75, { fill: accent, opacity: 0.12 });
      ['Test', 'Result', 'Reference range'].forEach((t, i) => s.text(cols[i], y, t, { face: bold, size: size * 0.84, color: accent })); y += size * 2.1;
      for (const l of lab) {
        l.match(LAB)!.slice(1).forEach((t, i) => s.text(cols[i], y, t, { face: i === 1 ? bold : body, size: size * 0.96 }));
        s.rule(m, y + size * 0.75, full, '#d5d5da'); y += size * 2.25;
      }
    } else if (/^Dr\. /.test(lines[0]) && lines.length === 1) {
      if (look.signature) { signature(s, m + 8, y + 42, lines[0]); y += 86; }
      s.rule(m, y - 28, 280, '#9a9aa2'); s.text(m, y + 4, lines[0], { face: bold, size }); y += line;
    } else {
      let rows: RegExpMatchArray[] = [];
      const flush = () => { if (rows.length) fields(rows); rows = []; };
      for (const raw of lines.flatMap((l) => l.trim().split(/ {3,}/))) {
        const row = raw.match(FIELD);
        // "Amlodipine 5 mg: one tablet…" reads as a line; "Patient: Huda A." as a label and a value.
        if (row && Sheet.width(row[1], { face: body, size }) < full * 0.53) { rows.push(row); continue; }
        flush();
        if (row) { s.text(m, y, row[1], { face: bold, size }); y = s.paragraph(m + 22, y + line * 0.95, full - 22, row[2], { face: body, size, leading: line }); continue; }
        if (raw.startsWith('- ')) { s.circle(m + 8, y - size * 0.3, 4, { fill: accent }); y = s.paragraph(m + 30, y, full - 30, raw.slice(2), { face: body, size, leading: line }); continue; }
        y = s.paragraph(m, y, full, raw, { face: body, size, leading: line, color: INK });
      }
      flush();
    }
    y += receipt ? 18 : size;
  }

  if (look.stamp) stamp(s, w - m - 92, Math.min(y + 10, h - 190), look.stamp, accent);
  if (look.barcode) {
    if (receipt) barcode(s, m + 60, h - 176, full - 120, 66, key); else barcode(s, w - m - 210, h - 150, 210, 44, key);
  }
  if (!receipt) s.rule(m, h - 84, full, '#c9c9cf', 1.2);
  const foot = receipt ? ['Fictional organisation. Made for the', 'Usra demo, not a real document.'] : [FOOT];
  foot.forEach((f, i) => s.text(receipt ? w / 2 : m, h - (receipt ? 66 : 54) + i * 24, f, { face: 'sans', size: 16, color: SOFT, align: receipt ? 'center' : 'left' }));
  return y;
}
