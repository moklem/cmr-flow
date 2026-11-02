-- FR-T-05: history tables are append-only. Enforced by the database, not by application code.
-- Demo reset and the tamper script use ALTER TABLE ... DISABLE TRIGGER USER (see SPEC 24.1).

CREATE OR REPLACE FUNCTION reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable table %: % not allowed', TG_TABLE_NAME, TG_OP;
END
$$;

-- AuditEvent
CREATE TRIGGER auditevent_no_update_delete BEFORE UPDATE OR DELETE ON "AuditEvent"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER auditevent_no_truncate BEFORE TRUNCATE ON "AuditEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();

-- CmrVersion
CREATE TRIGGER cmrversion_no_update_delete BEFORE UPDATE OR DELETE ON "CmrVersion"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER cmrversion_no_truncate BEFORE TRUNCATE ON "CmrVersion"
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();

-- FileRef
CREATE TRIGGER fileref_no_update_delete BEFORE UPDATE OR DELETE ON "FileRef"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER fileref_no_truncate BEFORE TRUNCATE ON "FileRef"
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();

-- Blob
CREATE TRIGGER blob_no_update_delete BEFORE UPDATE OR DELETE ON "Blob"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER blob_no_truncate BEFORE TRUNCATE ON "Blob"
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
