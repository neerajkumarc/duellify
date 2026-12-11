-- Daily ranking now combines points with completion time:
-- more points first, faster run wins ties.
DROP INDEX IF EXISTS idx_daily_rank;

CREATE INDEX IF NOT EXISTS idx_daily_rank
  ON daily_results (date, score DESC, duration_ms ASC);
