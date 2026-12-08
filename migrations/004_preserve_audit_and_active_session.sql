UPDATE drawing_sessions
SET status = 'RESET',
    reset_at = COALESCE(reset_at, CURRENT_TIMESTAMP)
WHERE status = 'ACTIVE'
  AND id <> (SELECT MAX(id) FROM drawing_sessions WHERE status = 'ACTIVE');

CREATE UNIQUE INDEX IF NOT EXISTS uq_drawing_sessions_one_active
  ON drawing_sessions (status)
  WHERE status = 'ACTIVE';

ALTER TABLE drawing_audit
  ALTER COLUMN participant_id DROP NOT NULL;

ALTER TABLE drawing_audit
  DROP CONSTRAINT IF EXISTS drawing_audit_participant_id_fkey;

ALTER TABLE drawing_audit
  ADD CONSTRAINT fk_drawing_audit_participant
  FOREIGN KEY (participant_id)
  REFERENCES participants(id)
  ON DELETE SET NULL;
