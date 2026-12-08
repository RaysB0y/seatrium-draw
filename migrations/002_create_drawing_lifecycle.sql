CREATE TABLE IF NOT EXISTS drawing_sessions (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL DEFAULT 'GLOBAL COMPLIANCE',
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reset_at TIMESTAMP
);

INSERT INTO drawing_sessions (name, status)
SELECT 'GLOBAL COMPLIANCE', 'ACTIVE'
WHERE NOT EXISTS (
  SELECT 1 FROM drawing_sessions WHERE status = 'ACTIVE'
);

ALTER TABLE spin_winners
  ADD COLUMN IF NOT EXISTS drawing_session_id INTEGER,
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS forfeited_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS animation_duration_ms INTEGER;

UPDATE spin_winners
SET drawing_session_id = (SELECT id FROM drawing_sessions WHERE status = 'ACTIVE' ORDER BY id DESC LIMIT 1),
    status = COALESCE(NULLIF(status, ''), 'PENDING')
WHERE drawing_session_id IS NULL;

ALTER TABLE spin_winners
  ALTER COLUMN drawing_session_id SET NOT NULL,
  ADD CONSTRAINT fk_spin_winners_session
    FOREIGN KEY (drawing_session_id)
    REFERENCES drawing_sessions(id) ON DELETE CASCADE;

ALTER TABLE spin_winners DROP CONSTRAINT IF EXISTS spin_winners_participant_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_spin_winner_session_participant
  ON spin_winners(drawing_session_id, participant_id);

CREATE TABLE IF NOT EXISTS drawing_audit (
  id SERIAL PRIMARY KEY,
  drawing_session_id INTEGER NOT NULL REFERENCES drawing_sessions(id) ON DELETE CASCADE,
  winner_id INTEGER REFERENCES spin_winners(id) ON DELETE SET NULL,
  participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  badge_id VARCHAR(30) NOT NULL,
  result_status VARCHAR(20) NOT NULL,
  animation_duration_ms INTEGER,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_spin_winners_session_status
  ON spin_winners(drawing_session_id, status);
CREATE INDEX IF NOT EXISTS idx_spin_winners_won_at
  ON spin_winners(won_at DESC);

CREATE TABLE IF NOT EXISTS drawing_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  duration_ms INTEGER NOT NULL DEFAULT 8000 CHECK (duration_ms BETWEEN 5000 AND 15000),
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO drawing_settings (id, duration_ms)
VALUES (1, 8000)
ON CONFLICT (id) DO NOTHING;
