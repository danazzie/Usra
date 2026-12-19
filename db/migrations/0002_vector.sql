-- =============================================================================
-- Usra · 0002_vector.sql · embeddings for document_chunks (requires pgvector)
--
-- STATUS: NOT EXECUTED. pgvector was not installed on the machine where the
-- schema was tested, so this file has never been run. Test it on a database
-- with pgvector >= 0.5 (HNSW) before relying on it.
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
-- Dimension 1024 is an ASSUMPTION (a multilingual model such as bge-m3 or
-- multilingual-e5-large). Change it before the first run if the chosen model
-- differs; changing it later means a new column and re-embedding.
ALTER TABLE usra.document_chunks
  ADD COLUMN IF NOT EXISTS embedding public.vector(1024),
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
