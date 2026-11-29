CREATE TABLE IF NOT EXISTS card_editor (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL,
  baseline TEXT NOT NULL,
  version TEXT NOT NULL,
  draft TEXT NOT NULL,
  review TEXT NOT NULL,
  seq TEXT NOT NULL,
  actor TEXT NOT NULL,
  changed_at INTEGER NOT NULL,
  operation TEXT NOT NULL,
  numbers TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS card_editor_history (
  revision INTEGER PRIMARY KEY,
  baseline TEXT NOT NULL,
  actor TEXT NOT NULL,
  changed_at INTEGER NOT NULL,
  operation TEXT NOT NULL,
  numbers TEXT NOT NULL,
  previous TEXT NOT NULL,
  draft TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS card_editor_operation ON card_editor_history (actor, operation);
CREATE INDEX IF NOT EXISTS card_editor_history_time ON card_editor_history (changed_at);
CREATE TABLE IF NOT EXISTS card_editor_exports (
  receipt TEXT PRIMARY KEY,
  draft TEXT NOT NULL,
  revision INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS card_editor_audit AFTER UPDATE ON card_editor
BEGIN
  INSERT INTO card_editor_history VALUES (
    NEW.revision, NEW.baseline, NEW.actor, NEW.changed_at, NEW.operation, NEW.numbers, OLD.draft, NEW.draft
  );
  DELETE FROM card_editor_history WHERE changed_at < NEW.changed_at - 2592000000;
END;
