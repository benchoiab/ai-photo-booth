# AI 風格轉換即影即印系統 (AI Photo Booth Web App)

全免費跨裝置架構：**前端部署於 GitHub Pages**，**後端使用 Google Apps Script (GAS) 連接 Google Sheets 與 Google Drive**。
支援完整現場流程：**手機上傳取號 ➔ iPad 查號 + AI 轉風格 + 4R 上下拼貼 ➔ 工作人員電腦即時無邊界列印**。

## 工作人員登入

參加者可直接使用 `index.html` 或 `upload.html` 上傳取號。iPad 工作台及列印後台最多可共用兩組員工密碼，輸入其中一組即可登入，兩組權限相同。登入後，同一分頁可切換工作台或重新整理，最長有效 6 小時。交還裝置前請按 **「登出」**。如果伺服器快取提早清除，系統會要求重新登入。

首次部署或更換員工密碼時，在管理員電腦用 Node.js 產生隨機密碼及驗證值。

```sh
node -e 'const crypto = require("node:crypto"); const password = crypto.randomBytes(16).toString("base64url"); console.log(password); console.log(crypto.createHash("sha256").update(password).digest("base64"))'
```

第一行是交給工作人員的密碼，第二行是填入 Apps Script「專案設定 → 指令碼屬性」的 `STAFF_PASSWORD_SHA256`。兩者都只在私人環境保存。

如需第二組密碼，請再執行一次上述指令，把新驗證值填入 `STAFF_PASSWORD_SECONDARY_SHA256`。刪除這項屬性即可停用第二組密碼。更換或停用一組密碼後，使用該密碼的登入憑證會在下次請求時失效。若未設定主密碼，兩組都無法登入。後端只開放狀態查詢、上傳及登入，其餘操作均需有效的員工登入憑證。

## 現場更改活動標題

在 iPad 工作台按 **「更改標題」**，輸入最多 40 字的單行標題，核對 4R 相片底部預覽後按 **「儲存標題」**。工作台頁首、目前的拼貼和之後製作的相片會套用新標題。已生成的相片可以直接改標題，無需再次生成 AI 圖片。按 **「還原預設」** 再儲存，即可使用 `config.js` 的 `EVENT_TITLE`。

已送印的成品會保留原標題。要更新同一張相片，請在該預覽仍然開啟時更改標題，然後按 **「更新標題並重新傳送」**。列印台會收到同一號碼的新版本。

預設由目前瀏覽器記住標題。要讓不同裝置共用標題，可在 Apps Script 的「專案設定 → 指令碼屬性」另設 `EVENT_TITLE_PASSWORD`，值為自訂的管理密碼。重新載入工作台後，儲存共用標題時會要求輸入管理密碼。手機在開頁或上傳後、iPad 在開頁或查號後、列印台在下一次同步時讀取最新標題。

---

## 檔案結構

```text
.
├── index.html          # 參加者手機上傳頁（支援拍照/揀相、Canvas 自動壓縮、顯示 4 位數取相碼）
├── upload.html         # 自動導向 index.html（方便不同網址習慣）
├── ipad.html           # 現場 iPad 工作台（觸控數字鍵盤、4 種 AI 風格、1200x1800 4R 拼貼）
├── print.html          # 工作人員電腦列印後台（5 秒自動輪詢、搜尋、4x6 吋滿版無邊界列印）
├── config.js           # 前端全域設定（GAS Web App URL、活動標題、AI 風格 Prompt）
├── event-title.js      # 活動標題儲存、跨裝置同步及頁首顯示
├── staff.js            # 員工登入、登出及工作台請求驗證
├── backend/
│   └── Code.gs         # Google Apps Script 後端程式（含 Mock 測試模式與 Gemini/OpenAI/Fal 接駁）
└── README.md           # 完整部署教學
```

---

## 第一步：建立 Google Drive 資料夾與 Google Sheet

1. **建立 Google Drive 資料夾**
   - 在 Google Drive 建立兩個資料夾：`Original` 與 `Final_Print`。
   - 分別打開這兩個資料夾，從瀏覽器網址列複製資料夾 ID（例如 `https://drive.google.com/drive/folders/這段就是ID`）。
   - *(備註：若不手動建立，後端程式在執行時也會自動於根目錄建立同名資料夾，但建議手動建立以便管理。)*

2. **建立 Google Sheet**
   - 在 Google Drive 新增一個 Google 試算表，命名為例如 `AI Photo Booth DB`。
   - 從網址列複製試算表 ID（`https://docs.google.com/spreadsheets/d/這段就是ID/edit`）。
   - 不需要手動輸入欄位標題，後端初始化時會自動建立工作表 `Photos` 與標題列：`Code`, `Original_ID`, `Final_ID`, `Style`, `Status`, `Timestamp`。

---

## 第二步：部署 Google Apps Script (GAS) 後端

1. 打開 [Google Apps Script](https://script.google.com/)，點擊 **「新專案」**（或從剛建立的 Google Sheet 點選「擴充功能 ➔ Apps Script」）。
2. 將本專案 `backend/Code.gs` 的全部內容複製並覆蓋貼上到編輯器中，按 `Ctrl+S` 儲存。
3. **設定指令碼屬性（Script Properties）**：
   - 點擊左側齒輪圖示 **「專案設定」** ➔ 滑到最下方 **「指令碼屬性」** ➔ 點擊 **「新增指令碼屬性」**：
     - `SPREADSHEET_ID`：填入您的 Google Sheet ID
     - `ORIGINAL_FOLDER_ID`：填入 `Original` 資料夾 ID
     - `FINAL_FOLDER_ID`：填入 `Final_Print` 資料夾 ID
     - `STAFF_PASSWORD_SHA256`：填入上方「工作人員登入」產生的第二行驗證值
   - *(目前先不用填 `AI_API_KEY`，系統會自動啟用 **Mock 測試模式**)*。
4. **執行初始化驗證權限**：
   - 回到編輯器上方函式選單，選擇 `setup` 並點擊 **「執行」**。
   - 依照畫面指示完成 Google 帳號授權（若出現「Google 尚未驗證這個應用程式」，請點「進階 ➔ 前往...（不安全）➔ 允許」）。
5. **部署為 Web 應用程式**：
   - 點擊右上角 **「部署」** ➔ **「新增部署作業」**。
   - 類型選擇 **「網頁應用程式 (Web app)」**。
   - **執行身分**：選擇 **「我 (Me)」**。
   - **誰可以存取**：選擇 **「所有人 (Anyone)」**。
   - 點擊 **「部署」**，複製產生的 **網頁應用程式 URL**（結尾為 `/exec`）。

> **重要提示**：每次修改 `Code.gs` 程式碼後，都必須選擇「部署 ➔ 管理部署作業 ➔ 編輯 ➔ 版本選『新版本』➔ 部署」，變更才會生效！

---

## 第三步：設定 `config.js` 與部署到 GitHub Pages

1. 打開 `config.js`，將 `GAS_WEB_APP_URL` 替換為您剛剛複製的 GAS Web App URL：
   ```js
   GAS_WEB_APP_URL: "https://script.google.com/macros/s/您的實際部署ID/exec",
   ```
2. 可透過 `EVENT_TITLE` 設定預設活動標題，或調整 `AI_STYLES` 的風格名稱與 Prompt。
3. 將所有檔案（`index.html`, `upload.html`, `ipad.html`, `print.html`, `config.js`, `event-title.js`, `staff.js`, `README.md`）推送至您的 GitHub Repository。
4. 在 GitHub Repo 的 **Settings ➔ Pages**：
   - **Source** 選擇 `Deploy from a branch`，Branch 選擇 `main` / `/ (root)`，點擊 Save。
   - 等待 1–2 分鐘後，即可取得公開網址：
     - 手機上傳頁（可製成現場 QR Code）：`https://<帳號>.github.io/<repo>/`
     - iPad 工作台：`https://<帳號>.github.io/<repo>/ipad.html`
     - 電腦列印後台：`https://<帳號>.github.io/<repo>/print.html`

---

## 第四步：從 Mock 測試模式切換為真實 AI API

系統預設為 **Mock 測試模式**：當沒有設定 `AI_API_KEY` 時，iPad 端點擊「開始生成」會模擬 1.2 秒延遲並套用風格濾鏡，讓您免費跑通「手機上傳 ➔ iPad 拼貼 ➔ 電腦列印」全流程。

當您準備好接駁真實 AI 生圖服務時，只需在 **GAS 專案設定 ➔ 指令碼屬性** 加入以下兩個屬性（不需修改前端程式碼）：

### 選項 A：Google Gemini Image API (推薦)
- `AI_PROVIDER`：`gemini`
- `AI_API_KEY`：您的 Google AI Studio API Key
- *(選填)* `GEMINI_MODEL`：預設 `gemini-2.5-flash-image`

### 選項 B：OpenAI Images API
- `AI_PROVIDER`：`openai`
- `AI_API_KEY`：您的 OpenAI API Key (`sk-...`)
- *(選填)* `OPENAI_MODEL`：預設 `gpt-image-1`

### 選項 C：Fal.ai Image-to-Image API
- `AI_PROVIDER`：`fal`
- `AI_API_KEY`：您的 Fal.ai API Key
- *(選填)* `FAL_ENDPOINT`：預設 `https://fal.run/fal-ai/flux/dev/image-to-image`

*(若要暫時切回測試模式，可新增屬性 `USE_MOCK_AI` = `true`。)*

---

## 第五步：電腦端 4R 無邊界列印建議設定

在 `print.html` 點擊「列印 4R」開啟瀏覽器列印視窗時，建議使用 **Google Chrome / Microsoft Edge** 並確認以下設定：
1. **印表機**：選擇您的 4R 相片印表機（如 Canon SELPHY、Epson PictureMate 等）。
2. **紙張大小**：選擇 `4x6 in`（或 `100 x 150 mm` / `4R`）。
3. **邊界 (Margins)**：選擇 **無 (None)**（程式已內建 `@page { size: 4in 6in; margin: 0; }`）。
4. **頁首與頁尾 (Headers and footers)**：取消勾選。
5. **背景圖形 (Background graphics)**：勾選（確保純白底色完整輸出）。
