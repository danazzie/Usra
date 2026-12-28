-- 0006 · What an answer pointed to (US2). Citations to passport facts stay in
-- chat_message_citations; this keeps the other links an answer showed (a calendar
-- entry, a document, a supply, a screen to open) so the thread reads the same later.
-- Shape: {"kind": "answer|not_in_record|medical|emergency|cannot_do", "refer_to": "doctor|pharmacist"|null,
--         "sources": [{"type": "fact|event|document|supply", "id": uuid, "quote": text}], "open": {...}|null}
ALTER TABLE usra.chat_messages
  ADD COLUMN refs jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(refs) = 'object' AND pg_column_size(refs) <= 16384);
