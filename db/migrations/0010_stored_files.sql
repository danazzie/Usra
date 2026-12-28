-- Uploaded files in the database, for the cloud (Vercel functions have no lasting disk).
-- On the Mac files stay on disk under server/storage and this table stays empty.
-- Only the migrating admin (the database owner on Neon) can reach it: the app roles cannot,
-- and the server reads a file only after the inbox row was read as the signed-in user,
-- under row-level security.
CREATE SCHEMA IF NOT EXISTS usra_files;
REVOKE ALL ON SCHEMA usra_files FROM PUBLIC;

CREATE TABLE IF NOT EXISTS usra_files.stored_files (
  object_key text PRIMARY KEY CHECK (object_key ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.[a-z]{2,5}$'),
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON usra_files.stored_files FROM PUBLIC;
