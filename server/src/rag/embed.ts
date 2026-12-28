// Embeddings (course spec 3.2): multilingual-e5-small, run on this machine with Transformers.js.
// Why: English and Arabic in one model; 384 dimensions (small index, fast exact scans at family
// scale); free; and a family's documents never leave the server to be embedded.
// The model (~120 MB) is downloaded once from Hugging Face into server/.models.
import path from 'node:path';

import type { FeatureExtractionPipeline } from '@huggingface/transformers';

import { config } from '../config.ts';

export const EMBEDDING_MODEL = 'Xenova/multilingual-e5-small';
export const DIMENSIONS = 384;

// USRA_EMBEDDINGS=off (on Vercel, where the model and its runtime would not fit in a function):
// embed() fails, documents are saved without vectors, and search uses keywords only.
export const embeddingsOn = process.env.USRA_EMBEDDINGS !== 'off';

let extractor: Promise<FeatureExtractionPipeline> | null = null;
// Loaded on first use, so the server starts even where the library is left out.
const load = () => (extractor ??= (async () => {
  if (!embeddingsOn) throw new Error('Embeddings are off (USRA_EMBEDDINGS=off).');
  const { env, pipeline } = await import('@huggingface/transformers');
  env.cacheDir = path.join(config.root, 'server/.models');
  return pipeline('feature-extraction', EMBEDDING_MODEL, { dtype: 'q8' }) as Promise<FeatureExtractionPipeline>;
})());

/** e5 models were trained with these prefixes: "query: " for questions, "passage: " for what is searched. */
export async function embed(texts: string[], kind: 'query' | 'passage'): Promise<number[][]> {
  if (!texts.length) return [];
  const model = await load();
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 16) {
    const batch = texts.slice(i, i + 16).map((t) => `${kind}: ${t}`);
    const tensor = await model(batch, { pooling: 'mean', normalize: true });
    out.push(...(tensor.tolist() as number[][]));
  }
  return out;
}

/** pgvector's text form: [0.1,0.2,...] */
export const asVector = (v: number[]) => `[${v.map((x) => x.toFixed(6)).join(',')}]`;
