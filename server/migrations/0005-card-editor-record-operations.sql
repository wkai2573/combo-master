-- 操作紀錄改由觸發器在同一筆更新內寫入，儲存草稿與去重紀錄不會只成功一半。
-- 可重複執行；必須在部署新版 Worker 之前先跑（舊版 Worker 的額外寫入用 OR IGNORE，不會衝突）。
CREATE TABLE IF NOT EXISTS card_editor_operations (
  actor TEXT NOT NULL,
  operation TEXT NOT NULL,
  numbers TEXT NOT NULL,
  changed_at INTEGER NOT NULL,
  PRIMARY KEY (actor, operation)
);
CREATE INDEX IF NOT EXISTS card_editor_operations_time ON card_editor_operations (changed_at);
DROP TRIGGER IF EXISTS card_editor_operations_record;
CREATE TRIGGER card_editor_operations_record AFTER UPDATE ON card_editor
BEGIN
  INSERT OR IGNORE INTO card_editor_operations (actor, operation, numbers, changed_at)
    VALUES (NEW.actor, NEW.operation, NEW.numbers, NEW.changed_at);
  DELETE FROM card_editor_operations WHERE changed_at < NEW.changed_at - 2592000000;
END;
