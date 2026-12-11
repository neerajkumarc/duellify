CREATE TABLE IF NOT EXISTS player_ratings (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  game_type TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 1000,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (profile_id, game_type)
);

CREATE INDEX IF NOT EXISTS idx_ratings_mode_rating
  ON player_ratings (game_type, rating DESC);
