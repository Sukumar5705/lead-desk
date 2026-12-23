-- Restore notes missed by migration 003
-- without replacing existing content.

UPDATE notes
SET content = body
WHERE content IS NULL;