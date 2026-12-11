CREATE TABLE IF NOT EXISTS daily_results (
  date TEXT NOT NULL,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  game_type TEXT NOT NULL,
  correct INTEGER NOT NULL,
  total INTEGER NOT NULL,
  score INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (date, profile_id)
);

CREATE INDEX IF NOT EXISTS idx_daily_rank
  ON daily_results (date, score DESC, created_at ASC);
