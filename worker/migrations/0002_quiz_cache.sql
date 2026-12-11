CREATE TABLE IF NOT EXISTS quiz_cache (
  topic_key TEXT NOT NULL,
  question_count INTEGER NOT NULL,
  questions_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (topic_key, question_count)
);
