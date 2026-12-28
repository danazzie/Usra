-- =============================================================================
-- 0009 · Search chunks follow their document (RAG).
-- A chunk carries the person its document is about, and row-level security on
-- usra.document_chunks uses that person. When a document is filed to someone,
-- or moved to someone else, its chunks must move with it: otherwise the family
-- members who may see the document would not find its passages (search also
-- joins the document itself, so a stale chunk can only hide, never reveal).
-- When a document is removed, its chunks go (the file is already deleted).
-- =============================================================================
BEGIN;

CREATE FUNCTION usra.document_chunks_follow() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = usra, pg_temp AS $$
BEGIN
  IF NEW.status = 'rejected' THEN
    DELETE FROM usra.document_chunks WHERE inbox_item_id = NEW.id;
  ELSIF NEW.person_id IS DISTINCT FROM OLD.person_id THEN
    UPDATE usra.document_chunks SET person_id = NEW.person_id WHERE inbox_item_id = NEW.id;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION usra.document_chunks_follow() FROM PUBLIC;

CREATE TRIGGER inbox_items_chunks_follow
  AFTER UPDATE OF person_id, status ON usra.inbox_items
  FOR EACH ROW
  WHEN (NEW.person_id IS DISTINCT FROM OLD.person_id OR (NEW.status = 'rejected' AND OLD.status <> 'rejected'))
  EXECUTE FUNCTION usra.document_chunks_follow();

COMMIT;
