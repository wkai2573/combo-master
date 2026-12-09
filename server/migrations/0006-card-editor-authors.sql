-- 草稿每個項目最後是誰動過（編號 → GitHub 帳號的 JSON）。必須在部署新版 Worker 之前先跑。
-- SQLite 的 ADD COLUMN 不能重複執行：第二次會報欄位已存在，資料不受影響。
ALTER TABLE card_editor ADD COLUMN authors TEXT NOT NULL DEFAULT '{}';
