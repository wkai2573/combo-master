# AGENTS.md

## Agent skills

### 議題追蹤系統

新實作票券只存本機 `.scratch/<功能>/issues/`，一票一份 Markdown。規格與既有 GitHub 議題仍用 `gh` 讀取。拆票、派工與結案請見 `docs/agents/issue-tracker.md`。

`$implement` 處理多票時，請主 Agent 將可同時開工的票分派給最多三個子 Agent，每票使用獨立分支與 Git worktree。主 Agent 逐票整合、驗證、提交及更新本機票券。子 Agent 只在指定 worktree 實作和測試，提交與升版由主 Agent 負責。單票維持目前分支的流程。

### 領域文件

單一情境（根目錄 `GLOSSARY.md` 與 `docs/adr/`）。請見 `docs/agents/domain.md`。

### 版本號維護

當有功能更新、修復或介面調整時必須同步遞增版本號。請見 `docs/agents/versioning.md`。

### Git 提交

每次完成並驗證專案更新後，請主動建立本機 Git commit，無須等使用者另外要求。只暫存並提交本次更新的變更，提交標題與內文一律使用繁體中文。推送遠端時依使用者指示執行。

## 卡表

「卡表」指與遊戲一起部署的「連擊大師卡表」（`/combo-master/cardTable/`）。`src/data/cardTable.json` 是遊戲與卡表頁共用的唯一卡表資料來源，記錄 xlsx 基準資料的覆蓋值與新增項目。

卡片與 Ex 卡的卡面和表格共用篩選與排序。新增篩選條件時，請放在兩種檢視共用的篩選列。

每張卡、每位角色、每個關鍵字都有永久編號，招式 A、裝備 E、增益 B、角色 C、關鍵字 K、Ex 卡 X，後面接數字。討論與記錄時用編號指稱，在資料檔的 `uids` 查它對應的內部 id。

卡表頁公開唯讀，共同編輯者用 GitHub 登入共編服務後編輯，草稿存在雲端共用。收到共編頁匯出的 JSON 差異檔，用 `bun run table <差異檔>` 匯入，再依 README「卡表網頁與差異檔」驗證、升版及提交。

## 資產

圖片資產一律放在 `assets/`，只有 `assets/portraits/` 與 `assets/frames/` 進 git。目錄用途與打包、發布、還原指令見 README 的「資產」章節。`bun run assets:publish` 會公開上傳資產包並刪除超出保留數量的舊版，依使用者指示執行。

生圖完成後，將交付與留存的圖片統一儲存為 WebP（`.webp`），並保留原有透明度。

## 卡牌插畫與卡面

新增或調整任何卡種的插畫或卡面時，遵循 [卡牌插畫與卡面共用規格](docs/agents/card-illustration.md)，並以已核定的明亮、低飽和卡圖為準。
