DROP TRIGGER IF EXISTS card_editor_audit;
CREATE TABLE IF NOT EXISTS card_editor_operations (
  actor TEXT NOT NULL,
  operation TEXT NOT NULL,
  numbers TEXT NOT NULL,
  changed_at INTEGER NOT NULL,
  PRIMARY KEY (actor, operation)
);
CREATE INDEX IF NOT EXISTS card_editor_operations_time ON card_editor_operations (changed_at);
INSERT OR IGNORE INTO card_editor_operations (actor, operation, numbers, changed_at)
  SELECT actor, operation, numbers, changed_at FROM card_editor_history;
DROP TABLE IF EXISTS card_editor_history;
