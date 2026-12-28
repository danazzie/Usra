-- =============================================================================
-- Usra · 0002_vector.sql · embeddings for document_chunks (requires pgvector)
--
-- STATUS: tested on 28 Dec 2026 with pgvector 1.0.0 (built from source for
-- PostgreSQL 16; Homebrew's pgvector only supports 18 and 19). scripts/db.sh
-- skips it when pgvector is missing, and search then uses full text only.
--
-- Not wrapped in a transaction: CREATE INDEX CONCURRENTLY cannot run inside
-- one. Run file-by-file, WITHOUT --single-transaction:
--   psql -v ON_ERROR_STOP=1 -f db/migrations/0002_vector.sql
-- Run as an admin that may CREATE EXTENSION and SET ROLE usra_owner.
--
-- Retry: every statement is IF NOT EXISTS. If the concurrent index build
-- fails it leaves an INVALID index, which IF NOT EXISTS would then skip.
-- Drop it first:
--   DROP INDEX CONCURRENTLY IF EXISTS usra.document_chunks_embedding_hnsw_idx;
-- =============================================================================

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

SET ROLE usra_owner;

-- Nullable, no default: instant (no table rewrite). Brief ACCESS EXCLUSIVE lock,
-- bounded by lock_timeout.
-- 384 dimensions: multilingual-e5-small, run locally (English and Arabic, free,
-- documents never leave the server to be embedded). A larger model means a new
-- column and re-embedding every chunk.
ALTER TABLE usra.document_chunks
  ADD COLUMN IF NOT EXISTS embedding public.vector(384),
  ADD COLUMN IF NOT EXISTS embedding_model text CHECK (char_length(embedding_model) <= 100);

-- The worker re-embeds chunks when the model changes.
GRANT UPDATE (embedding, embedding_model) ON usra.document_chunks TO usra_worker;

-- An index build is not bounded by the statement timeout.
SET statement_timeout = 0;

-- Cosine distance (<=>). RLS filters (person_id) are applied after the ANN
-- scan, so a top-k query can return fewer than k rows; at pilot size an exact
-- scan over a person's chunks is cheap. See SCHEMA.md.
CREATE INDEX CONCURRENTLY IF NOT EXISTS document_chunks_embedding_hnsw_idx
  ON usra.document_chunks USING hnsw (embedding public.vector_cosine_ops);

RESET ROLE;
RESET statement_timeout;
RESET lock_timeout;
