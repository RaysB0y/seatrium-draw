ALTER TABLE spin_winners
  ADD COLUMN IF NOT EXISTS revealed_at TIMESTAMPTZ;

ALTER TABLE spin_winners
  ADD COLUMN IF NOT EXISTS reveal_after TIMESTAMPTZ;

UPDATE spin_winners
SET revealed_at = COALESCE(revealed_at, won_at, CURRENT_TIMESTAMP),
    reveal_after = COALESCE(reveal_after, won_at, CURRENT_TIMESTAMP)
WHERE status IN ('CLAIMED', 'FORFEITED');

UPDATE spin_winners
SET reveal_after = COALESCE(
  reveal_after,
  clock_timestamp() + (COALESCE(animation_duration_ms, 10000) * INTERVAL '1 millisecond')
)
WHERE status = 'PENDING';

ALTER TABLE drawing_settings
  ALTER COLUMN duration_ms SET DEFAULT 10000;

UPDATE drawing_settings
SET duration_ms = 10000
WHERE id = 1;
