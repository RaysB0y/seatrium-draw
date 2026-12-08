CREATE TABLE IF NOT EXISTS participants (
  id SERIAL PRIMARY KEY,
  badge_id VARCHAR(30) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  department VARCHAR(150),
  total_points INTEGER NOT NULL DEFAULT 30,
  whatsapp_number VARCHAR(25)
);

CREATE TABLE IF NOT EXISTS spin_winners (
  id SERIAL PRIMARY KEY,
  participant_id INTEGER NOT NULL UNIQUE
    REFERENCES participants(id) ON DELETE CASCADE,
  won_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_spin_winners_won_at
  ON spin_winners(won_at DESC);
