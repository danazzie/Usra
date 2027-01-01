import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { config } from './config.ts';
import { inCloud, ownerQuery } from './db.ts';

/** Files live under storage/<household id>/<inbox item id>.<ext>. The key is checked to stay inside. */
const fullPath = (objectKey: string) => {
  const full = path.resolve(config.storageDir, objectKey);
  if (!full.startsWith(path.resolve(config.storageDir) + path.sep)) throw new Error('bad object key');
  return full;
};

export const sha256 = (data: Buffer) => createHash('sha256').update(data).digest();

// In the cloud (Vercel) there is no lasting disk, so the bytes go in the database instead.
export async function saveFile(objectKey: string, data: Buffer) {
  if (inCloud) {
    await ownerQuery('INSERT INTO usra_files.stored_files (object_key, data) VALUES ($1, $2)', [objectKey, data]);
    return;
  }
  const full = fullPath(objectKey);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, data, { flag: 'wx' });
}
export async function readStored(objectKey: string): Promise<Buffer> {
  if (!inCloud) return readFile(fullPath(objectKey));
  const r = await ownerQuery<{ data: Buffer }>('SELECT data FROM usra_files.stored_files WHERE object_key = $1', [objectKey]);
  if (!r.rows[0]) throw new Error('stored file not found');
  return r.rows[0].data;
}
export async function deleteStored(objectKey: string) {
  if (inCloud) await ownerQuery('DELETE FROM usra_files.stored_files WHERE object_key = $1', [objectKey]);
  else await rm(fullPath(objectKey), { force: true });
}

export const extensionFor: Record<string, string> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'text/plain': 'txt',
  // Word and web pages: parsed to text for Claude and for search (src/rag/parse.ts).
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'text/html': 'html',
};

// Short links to show a file in the app (an <Image> or a PDF viewer cannot send
// the sign-in header). On the Mac the key only lives while the server runs. In the cloud several
// copies of the server share the work, so they must agree on one: it is derived from a secret they all have.
const linkKey = process.env.DATABASE_URL
  ? createHmac('sha256', process.env.DATABASE_URL).update('usra file links').digest()
  : randomBytes(32);
const LINK_SECONDS = 10 * 60;
const sign = (id: string, userId: string, expires: number) =>
  createHmac('sha256', linkKey).update(`${id}.${userId}.${expires}`).digest('base64url');

/** The file is read as userId, so row-level security still decides. */
export const fileLink = (id: string, userId: string) => signedLink('/files', id, userId);
export function signedLink(path: '/files' | '/f', id: string, userId: string) {
  const expires = Math.floor(Date.now() / 1000) + LINK_SECONDS;
  return `${path}/${id}?u=${userId}&e=${expires}&s=${sign(id, userId, expires)}`;
}
export function checkLink(id: string, userId: string | undefined, e: string | undefined, s: string | undefined) {
  const expires = Number(e);
  if (!s || !userId || !Number.isInteger(expires) || expires < Date.now() / 1000) return false;
  const want = Buffer.from(sign(id, userId, expires));
  const got = Buffer.from(s);
  return want.length === got.length && timingSafeEqual(want, got);
}
