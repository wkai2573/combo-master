# 本機實作票券

## 儲存與參照

- 新實作票券一律寫在啟動任務的工作目錄下，路徑為 `.scratch/<feature-slug>/issues/<NN>-<slug>.md`。一票一檔，從 `01` 開始，追加時沿用功能目錄並接續最大編號。保留既有編號、勾選、狀態和紀錄。
- `.scratch/` 不進 Git。不要強制加入、上傳、建立 GitHub 子議題或把票券複製到每個 worktree。這些資料只存在此工作目錄，切換分支仍須確認提交是否已整合。
- 規格沿用 GitHub Issues（`wkai2573/combo-master`，標籤 `spec`、`ready-for-agent`），也可直接使用本機規格或對話。已有 GitHub 議題保留原處。讀取指定來源用 `gh issue view <編號> --json number,title,body,labels,comments,state`。只有另獲指示才在 GitHub 建立、留言或結案。
- `#216` 這類編號只指 GitHub 來源。新票以 `功能/01` 或完整路徑指稱。若來源是 GitHub 規格，將 `Source` 寫為 `#216`，讓 `$implement #216` 能直接找到對應的本機票。沒有對應票時先查既有進度，不自動重開或搬移舊票。

## 拆票與派工

`$to-tickets` 先列出交付成果、相依、共用修改區域與可並行的票，經核可才寫入。以下示範 `.scratch/example/issues/03-filter.md` 的格式。

```markdown
# 03 篩選卡片

Source: -
Status: ready-for-agent
Blocked by: 01, 02
Exclusive: card-table-filters

## 要建置什麼
玩家可在卡面和表格檢視使用同一組篩選條件。

## 驗收標準
- [ ] 切換檢視後仍保留篩選結果。
```

- 以上欄位使用半形冒號與逗號。`Source` 也可以是規格路徑或 `-`。`Blocked by` 只列同功能內真正必須先整合的票號。`Exclusive` 列出不能同時修改的共用區域代稱。後兩欄沒有項目時填 `-`。共用的升版與更新日誌由主 Agent 處理，不列為互斥條件。
- `$implement example` 處理整組，`$implement example/01 example/03` 只處理指定票。主 Agent 從原工作目錄領票，只派發 `ready-for-agent` 且前置票全部 `done`、修改區域互不衝突的票。多票最多同時三張，一有空位就重新檢查。單票直接在目前分支處理。
- 領取後標為 `claimed`，記下工作目錄與分支。子 Agent 只在指定的 `.scratch/.worktrees/<功能>-<票號>/` 實作與測試。主 Agent 逐票同步最新整合結果，依[版本規範](versioning.md)驗證、升版與提交，合回啟動時的分支。只清理已整合、乾淨且由本次建立的工作目錄與分支。
- 在 `## 紀錄` 追加驗證結果、commit 與版本。需人工確認的項目保持未勾並標為 `needs-review`。失敗標為 `failed` 並保留可恢復的工作，其他獨立票照常進行。恢復前檢查分支、工作目錄與整合紀錄，避免重複領取或重做。
- 驗收全數通過且已整合才標為 `done`，此時才能解鎖後續票。不得僅憑分支上有提交就結案。若還有未完成的人工驗收，不得自動勾選。

## GitHub 規格與既有議題

- 建立規格時用 `gh issue create --title "…" --body-file <檔案> --label spec --label ready-for-agent`。在文件與提交訊息中用 `#編號` 指稱 GitHub 議題。
- 舊規格可用 `gh issue view <編號> --json subIssues` 查子議題。比對內文的 `Blocked by`、留言、驗收與提交狀況。已實作但待人工確認的票只補驗收。若獲授權結案，使用 `gh issue close <編號> --reason completed --comment "已於 vX.Y.Z 生效。"`。
- 歷史上的 `/wayfinder` 地圖保留 `wayfinder:map` 與 `wayfinder:<type>` 子議題標籤。處理既有地圖時依編號優先領取未被阻擋、未領取的開放子議題。沿用 `claimed` 標籤、留言記錄答案並將摘要與連結加入地圖。新實作票仍遵循本機流程。
