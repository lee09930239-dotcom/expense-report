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

## GitHub 自動部署（設定一次）
之後改程式只要推到 `main`，GitHub Actions 會自動更新 GAS，網址不變。
1. 電腦裝 Node.js → 命令提示字元執行 `npm i -g @google/clasp@2.4.2` → `clasp login`（用放資料的那個 Google 帳號）
2. 開 `C:\Users\<你>\.clasprc.json`，全部複製
3. GitHub repo → Settings → Secrets and variables → Actions
   - Secrets：新增 `CLASPRC_JSON` = 剛複製的內容（加密保存，不會出現在程式碼）
   - Variables：`GAS_SCRIPT_ID` = GAS 專案設定裡的「指令碼 ID」；`GAS_DEPLOYMENT_ID` = 部署作業 ID（AKfy… 開頭）
4. https://script.google.com/home/usersettings 打開「Google Apps Script API」
程式碼在 `src/`；公司範本與收據不放 repo（.gitignore 已排除 xlsx/pdf）。

## 版本與更新
- 畫面最下面顯示 App 版本與伺服器（GAS）版本，「🔄 檢查更新」會讀 `docs/version.json`，有新版就清快取重新載入。
- 改版時：`src/index.html` 的 `APP_VER`、`src/Code.gs` 的 `SERVER_VER`、`docs/version.json` 三處一起改（格式 YYYY-MM-DD＋字母）。
- 如果 GAS 版本比 version.json 舊，App 上方會提醒「伺服器端需要更新」。
