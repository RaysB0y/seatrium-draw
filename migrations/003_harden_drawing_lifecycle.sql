ALTER TABLE drawing_settings
  DROP CONSTRAINT IF EXISTS drawing_settings_duration_ms_check;

ALTER TABLE drawing_settings
  ADD CONSTRAINT drawing_settings_duration_ms_check
  CHECK (duration_ms BETWEEN 5000 AND 60000);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'spin_winners_status_check'
      AND conrelid = 'spin_winners'::regclass
  ) THEN
    ALTER TABLE spin_winners
      ADD CONSTRAINT spin_winners_status_check
      CHECK (status IN ('PENDING','CLAIMED','FORFEITED'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'drawing_sessions_status_check'
      AND conrelid = 'drawing_sessions'::regclass
  ) THEN
    ALTER TABLE drawing_sessions
      ADD CONSTRAINT drawing_sessions_status_check
      CHECK (status IN ('ACTIVE','RESET'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'drawing_audit_status_check'
      AND conrelid = 'drawing_audit'::regclass
  ) THEN
    ALTER TABLE drawing_audit
      ADD CONSTRAINT drawing_audit_status_check
      CHECK (result_status IN ('PENDING','CLAIMED','FORFEITED'));
  END IF;
END $$;
