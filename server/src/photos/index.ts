// Makes a demo document look like a phone photo of a printed page: a desk, the sheet at an angle with
// its folds and shadow, uneven light and camera grain. Nothing is downloaded and no image model is used:
// letters are drawn from their own text, so names, doses and dates are exact and can change every day.
// The same document on the same day gives the same picture, so adding it twice is still noticed.
import { setPage, type Look } from './layout.ts';
import { dice, perspective, Sheet, type Point } from './sheet.ts';

type Desk = 'oak' | 'walnut' | 'white' | 'linen' | 'slate';
type Shot = Look & { desk: Desk; turn: number; lean?: number; folds?: number; light?: number };

const A4: [number, number] = [1000, 1400];
/** How each document looks. Keys: src/demo-documents.ts and src/samples.ts. */
const shots: Record<string, Shot> = {
  'mama-lab': { size: A4, kind: 'letter', accent: '#1f5f8b', logo: 'drop', head: 'left', barcode: true, desk: 'oak', turn: -2.2, folds: 2, light: 0.2 },
  'mama-medicines': { size: A4, kind: 'letter', accent: '#7a2e3b', logo: 'pearl', head: 'center', serif: true, stamp: 'DEMO|Pearl Family|Clinic', desk: 'linen', turn: 2.6, folds: 1, light: 0.8 },
  'mama-hearing': { size: A4, kind: 'letter', accent: '#2e6f73', logo: 'wave', head: 'band', desk: 'slate', turn: -3.4, light: 0.3 },
  'omar-asthma': { size: A4, kind: 'letter', accent: '#3a7d44', logo: 'leaf', head: 'left', signature: true, desk: 'white', turn: 1.8, folds: 2, light: 0.7 },
  'layla-skin': { size: A4, kind: 'letter', accent: '#3a7d44', logo: 'leaf', head: 'left', signature: true, desk: 'oak', turn: 3.1, folds: 1, light: 0.75 },
  'sara-insurance': { size: A4, kind: 'letter', accent: '#26407c', logo: 'shield', head: 'band', desk: 'walnut', turn: -1.6, folds: 2, light: 0.25 },
  'sara-lenses': { size: [1000, 1180], kind: 'letter', accent: '#5b3f8c', logo: 'eye', head: 'center', stamp: 'DEMO|Doha Optics', desk: 'linen', turn: -4, light: 0.6 },
  'layla-allergy': { size: A4, kind: 'letter', accent: '#0f6e84', logo: 'cross', head: 'left', desk: 'walnut', turn: 2.2, folds: 2, light: 0.7 },
  'whose-card': { size: [1000, 640], kind: 'card', accent: '#b0562b', logo: 'cross', head: 'band', paper: '#fffdf7', desk: 'slate', turn: -3, light: 0.3 },
  eyesight: { size: A4, kind: 'letter', accent: '#1c7a6c', logo: 'eye', head: 'left', serif: true, desk: 'oak', turn: 2.4, folds: 2, light: 0.75 },
  pharmacy: { size: [640, 1120], kind: 'receipt', accent: '#2d2d35', logo: 'cross', head: 'center', paper: '#f8f8f6', barcode: true, desk: 'white', turn: -3.6, light: 0.3 },
  visit_summary: { size: A4, kind: 'letter', accent: '#3a7d44', logo: 'leaf', head: 'left', signature: true, stamp: 'DEMO|Al Nakheel|Paediatrics', desk: 'walnut', turn: -2.6, folds: 1, light: 0.3 },
  renewal: { size: A4, kind: 'letter', accent: '#26407c', logo: 'shield', head: 'band', desk: 'linen', turn: 1.7, folds: 2, light: 0.7 },
};

/** Smooth noise between 0 and 1. */
function softNoise(name: string) {
  const r = dice(name), n = 256, grid = Float32Array.from({ length: n * n }, r);
  const ease = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), tx = ease(x - xi), ty = ease(y - yi);
    const at = (a: number, b: number) => grid[(b & 255) * n + (a & 255)];
    const top = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * tx, low = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * tx;
    return top + (low - top) * ty;
  };
}

/** The table under the paper, as raw pixels at half size: it is a little out of focus, and four times quicker. */
function desk(kind: Desk, W: number, H: number, key: string) {
  const noise = softNoise(`${key} desk`), px = Buffer.alloc((W * H * 3) / 4);
  const wood = kind === 'oak' ? [[196, 154, 108], [150, 106, 66]] : [[112, 74, 50], [66, 41, 28]];
  for (let y = 0, i = 0; y < H; y += 2) for (let x = 0; x < W; x += 2, i += 3) {
    let c: number[];
    if (kind === 'oak' || kind === 'walnut') {
      const board = Math.floor((y + 90) / 410), gap = (y + 90) % 410;
      const sway = noise(x / 260, y / 120 + board * 31) * 7;
      const ring = 0.5 + 0.5 * Math.sin((y / 17 + sway * 3.2 + board * 9) * 0.9), fine = noise(x / 46 + board * 50, y / 1.7);
      const t = Math.min(1, 0.45 * ring + 0.55 * fine + board % 2 * 0.06), dark = gap < 4 ? 0.45 : gap < 7 ? 0.8 : 1;
      c = wood[0].map((a, n) => (a + (wood[1][n] - a) * t) * dark);
    } else if (kind === 'white') {
      const t = noise(x / 330, y / 330) * 14 + noise(x / 5, y / 90) * 5;
      c = [234 - t, 233 - t, 229 - t];
    } else if (kind === 'linen') {
      const weave = (Math.sin(x * 1.35 + noise(x / 40, y / 9) * 3) + Math.sin(y * 1.35 + noise(x / 9, y / 40) * 3)) * 5 + (noise(x / 3, y / 60) + noise(x / 60, y / 3) - 1) * 16;
      c = [206 + weave, 198 + weave, 184 + weave];
    } else {
      const t = (noise(x / 90, y / 90) - 0.5) * 12 + (noise(x / 4, y / 4) - 0.5) * 12;
      c = [76 + t, 82 + t, 88 + t];
    }
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2];
  }
  return px;
}

const made = new Map<string, Promise<Buffer>>();
/** A JPEG of the document. Kept for the life of the process: there are a few a day. */
export function photoOf(key: string, text: string): Promise<Buffer> {
  if (!Object.hasOwn(shots, key)) throw new Error(`No look for "${key}": add one to shots`);
  const name = `${key}\n${text}`;
  let photo = made.get(name);
  if (!photo) {
    if (made.size > 40) made.clear();
    photo = take(key, text, shots[key]);
    photo.catch(() => made.delete(name));
    made.set(name, photo);
  }
  return photo;
}

export type DemoFile = { data: Buffer; type: 'image/jpeg' | 'text/plain'; ext: 'jpg' | 'txt' };
/** The file to store: the photo, or the plain text should a photo ever fail, so the demo always has its documents. */
export async function demoFile(key: string, text: string): Promise<DemoFile> {
  try {
    return { data: await photoOf(key, text), type: 'image/jpeg', ext: 'jpg' };
  } catch (error) {
    console.error(`photo of ${key}:`, error);
    return { data: Buffer.from(text, 'utf8'), type: 'text/plain', ext: 'txt' };
  }
}

async function take(key: string, text: string, shot: Shot) {
  // Loaded only when a photo is made, so the server starts even where sharp is missing.
  const { default: sharp } = await import('sharp');
  const [w, h] = shot.size, wide = w > h;
  const [W, H] = wide ? [1600, 1200] : [1200, 1600], r = dice(key);
  // The sheet, turned a little and further away at the top, as when a phone is held over a table.
  const scale = Math.min((W * (shot.kind === 'receipt' ? 0.66 : 0.86)) / w, (H * 0.9) / h), a = (shot.turn * Math.PI) / 180;
  const corner = (x: number, y: number): Point => {
    const px = (x - 0.5) * w * scale * (y ? 1.015 : 0.955), py = (y - 0.5) * h * scale;
    return [W / 2 + px * Math.cos(a) - py * Math.sin(a) + (r() - 0.5) * 10, H / 2 + px * Math.sin(a) + py * Math.cos(a) + (r() - 0.5) * 10];
  };
  const corners = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
  const sheet = new Sheet(w, h, perspective(w, h, corners, shot.kind === 'card' ? 0 : 0.006));

  const light = shot.light ?? 0.3, side = light < 0.5 ? 1 : -1;
  const shade = (dx: number, dy: number, blur: number, opacity: number) =>
    `<polygon points="${corners.map(([x, y]) => `${x + dx * side},${y + dy}`).join(' ')}" opacity="${opacity}" filter="url(#b${blur})"/>`;
  sheet.rect(0, 0, w, h, { fill: shot.paper ?? '#fdfdfb' });
  // Folds: one side catches the light, the other falls away. Under the print, so the words stay clear.
  for (let i = 1; i <= (shot.folds ?? 0); i++) {
    const y = (h * i) / (shot.folds! + 1) + (r() - 0.5) * 14;
    sheet.rect(0, y - 46, w, 46, { fill: 'url(#up)' }); sheet.rect(0, y, w, 60, { fill: 'url(#down)' });
    sheet.rect(0, y - 1, w, 2, { fill: '#000', opacity: 0.1 });
  }
  const room = h * (shot.kind === 'letter' ? 0.8 : 0.77);
  let grow = 1.5;
  while (grow > 0.8 && setPage(new Sheet(w, h, sheet.map), text, shot, key, grow) > room) grow -= 0.05;
  if (setPage(sheet, text, shot, key, grow) > h - 60) throw new Error(`${key}: the text runs off the page`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs>
    <filter id="b6" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5"/></filter>
    <filter id="b30" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="26"/></filter>
    <linearGradient id="up" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".07"/></linearGradient>
    <linearGradient id="down" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    </defs>${shade(22, 26, 30, 0.42)}${shade(4, 5, 6, 0.45)}${sheet.parts.join('')}</svg>`;

  const table = await sharp(desk(shot.desk, W, H, key), { raw: { width: W / 2, height: H / 2, channels: 3 } }).resize(W, H).raw().toBuffer();
  const { data } = await sharp(table, { raw: { width: W, height: H, channels: 3 } })
    .composite([{ input: Buffer.from(svg) }]).removeAlpha().blur(0.7).raw().toBuffer({ resolveWithObject: true });

  // Light from one side, a soft shadow (the person holding the phone), warmth and grain.
  const grain = dice(`${key} grain`), cloud = softNoise(`${key} light`), lx = light * W;
  for (let y = 0, i = 0, lit = 1; y < H; y++) for (let x = 0; x < W; x++, i += 3) {
    // Light changes slowly: worked out once every eight pixels.
    if (!(x & 7)) { const fx = (x - lx) / W, fy = (y + H * 0.1) / H; lit = 1.03 - 0.2 * (fx * fx + fy * fy) - 0.05 * cloud(x / 420, y / 420); }
    const speck = (grain() + grain() - 1) * 7;
    data[i] = Math.min(255, Math.max(0, data[i] * lit + speck));
    data[i + 1] = Math.min(255, Math.max(0, data[i + 1] * lit * 0.99 + speck));
    data[i + 2] = Math.min(255, Math.max(0, data[i + 2] * lit * 0.955 + speck));
  }
  return sharp(data, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 78 }).toBuffer();
}
