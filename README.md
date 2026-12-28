> **⚠ 2026-12-28 起停用，改用 AI 照規則做。資料沒有刪，預定保留到 2027-02-04 再決定要不要刪。需要的人請聯絡營業部。**
>
> 恢復方法：還原停用的那個 commit（`git revert`），或把網頁檔換回停用前的版本 `1aad84d`（docs/index.html）。`src/Code.gs` 的 `STOPPED` 也要改回 `false`，約 5 分鐘後生效。

# 経費精算 雛型 — 設定步驟（約 15 分鐘）

## 1. 建 GAS 專案
1. 開 https://script.google.com → 新專案，命名「経費精算」
2. 把 `gas/Code.gs` 全部貼進 Code.gs
3. 左邊「＋」→ HTML → 檔名打 `index`（不用 .html），貼上 `gas/index.html`
4. 左邊「服務」＋ → 選 **Drive API**（v3）→ 新增

## 2. 設定指令碼屬性（專案設定 ⚙ → 指令碼屬性）
- `ACCESS_CODE`：自己訂一組登入碼
- `GEMINI_API_KEY`：Gemini 金鑰（https://aistudio.google.com/apikey）
金鑰只在這裡，不會進 GitHub。

## 3. 範本
1. 在編輯器選 `setup` → 執行（第一次會要求授權）。Drive 會出現「経費精算」資料夾
2. 把 `templates/出張旅費明細表_rev2.xlsx`、`templates/交際費内訳書_202502_JP.xlsx` 上傳到該資料夾
3. 再執行一次 `setup`，記錄會顯示兩個範本 ID

## 4. 部署
部署 → 新增部署作業 → 類型「網頁應用程式」
- 執行身分：我
- 存取權：**任何人**（手機 App 版需要；資料靠登入碼保護）
拿到的 /exec 網址，手機和電腦都開這個（手機可加到主畫面）。

## 手機・平板加到主畫面
- GitHub Pages 版（repo 公開時）：開 https://lee09930239-dotcom.github.io/expense-report/ → 第一次輸入 GAS /exec 網址和登入碼 → iPhone 分享鈕「加入主畫面」／Android「安裝應用程式」，會用自己的 icon、全螢幕。
- `docs/` 是 Pages 版（`docs/index.html` 與 `src/index.html` 相同，改一個就複製到另一個）。
- 選填指令碼屬性 `SUBMIT_TO`：正本交給誰，會顯示在付款日提示（不寫進程式碼）。

## 資料放哪裡
- 收據、trip.json、產生的 Excel：只在你的 Google Drive「経費精算/trip_日期」資料夾，檔案為私人
- GitHub：只放程式碼（之後建 repo 再搬）

## 之後改版
改 Code.gs / index 後：部署 → 管理部署作業 → 編輯 → 版本選「新版本」，網址不變。
（建好 GitHub repo 後可再加自動部署。）

## 自動更新（載入器，和 LINE 小秘書同一種做法）
GAS 只放 `gas/Loader.gs`（一次性貼上）。它每 5 分鐘從 GitHub 讀最新的 `src/Code.gs` 來跑，
所以 Claude 改 GitHub 之後**不用再貼程式、也不用部署新版本**。
1. GAS 編輯器：把 Code.gs 的內容全部換成 `gas/Loader.gs` → 存檔（index 檔可以刪掉）
2. 執行一次 `refreshCode`（第一次會要求授權，按允許）
3. 部署 → 管理部署作業 → 鉛筆 → 版本選「新版本」→ 部署（只有這一次，網址不變）
- 想馬上套用新版：執行 `refreshCode`
- 新版有問題要退回：指令碼屬性加 `CODE_REF`＝舊版 commit 代號，執行 `refreshCode`；刪掉就回到最新版
- GitHub 連不到時，會用 Drive 裡「経費精算_程式備份(勿刪).js」的上一版
- 因為 GitHub 上的程式會直接在你的 Google 帳號執行，GitHub 帳號一定要開兩步驟驗證（已開）

## 版本與更新
- 畫面最下面顯示 App 版本與伺服器（GAS）版本，「🔄 檢查更新」會讀 `docs/version.json`，有新版就清快取重新載入。
- 改版時：`src/index.html` 的 `APP_VER`、`src/Code.gs` 的 `SERVER_VER`、`docs/version.json` 三處一起改（格式 YYYY-MM-DD＋字母）。
- 伺服器版本最慢 5 分鐘自動跟上；App 上方若提醒「伺服器端需要更新」，在 GAS 執行 `refreshCode` 即可。
