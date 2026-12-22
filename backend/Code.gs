/**
 * AI Photo Booth Web App - Google Apps Script 後端 (Code.gs)
 *
 * 支援功能：
 * 公開功能為 ping、upload、staff_login。其餘操作必須以 POST 提交有效的員工登入憑證。
 * 1. upload          - 接收 Base64 原圖，存進 Original 資料夾，產生 4 位數號碼 (1001起) 並寫入 Sheet
 * 2. lookup          - 依 4 位數號碼查詢原圖，轉為 Base64 回傳
 * 3. ai_generate     - 呼叫 AI Image-to-Image API (預設開啟 Mock 測試模式，支援替換 Gemini / OpenAI / Fal.ai)
 * 4. save_final      - 儲存 4R 拼貼成品到 Final_Print 資料夾，更新狀態為 READY_TO_PRINT
 * 5. list_ready      - 取得 READY_TO_PRINT 與 PRINTED 清單
 * 6. get_final_image - 依 fileId 取得成品 Base64 供列印
 * 7. mark_printed    - 將指定號碼狀態更新為 PRINTED
 * 8. set_event_title - 使用管理密碼更改共用活動標題（只接受 POST）
 */

// ==========================================
// 基礎設定區 (亦可透過「指令碼屬性 Script Properties」覆蓋)
// ==========================================
const DEFAULT_CONFIG = {
  // 若此 Script 直接綁定於 Google Sheet，可留空；否則請填入 Sheet ID
  SPREADSHEET_ID: '1QlxsnSD3L3eVP0YlkyZxgF0L13_U68nYwXVA70l70Fo',
  SHEET_NAME: 'Photos',

  // Google Drive 資料夾 ID（建議填入；若留空則會自動在根目錄建立對應資料夾）
  ORIGINAL_FOLDER_ID: '1QBIlmYzirQHZuX3luUjatmhKkt7a1pwM',
  FINAL_FOLDER_ID: '1KTx0SBhK5F0XeKW0vFU179EQIbWqy9AQ',
  ORIGINAL_FOLDER_NAME: 'Original',
  FINAL_FOLDER_NAME: 'Final_Print',

  // 號碼起始值 (第一張為 1001)
  START_CODE: 1001,

  // AI 設定：預設為 'mock' 模擬模式，不需 API Key 即可跑通完整流程
  // 真實接駁可設為 'gemini' | 'openai' | 'fal' | 'cloudflare'
  DEFAULT_AI_PROVIDER: 'mock',
  CF_ACCOUNT_ID: 'd1b5b5ac3b9fcf65eee137cfc1a8fc38'
};

const HEADERS = ['Code', 'Original_ID', 'Final_ID', 'Style', 'Status', 'Timestamp'];
const STAFF_SESSION_SECONDS = 6 * 60 * 60;

// ==========================================
// HTTP 進入點 (支援 CORS 與 text/plain JSON)
// ==========================================
function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = params.action || 'ping';

    if (action === 'ping') {
      return jsonResponse({
        success: true,
        message: 'AI Photo Booth GAS Backend is running.',
        mockMode: isMockMode(),
        eventTitle: getEventTitle(),
        timestamp: new Date().toISOString()
      });
    }

    return jsonResponse({ success: false, error: '請使用 POST。' });
  } catch (err) {
    return jsonResponse({ success: false, error: err.message || String(err) });
  }
}

function doPost(e) {
  try {
    let payload = {};
    if (e && e.postData && e.postData.contents) {
      payload = JSON.parse(e.postData.contents);
    }
    const action = payload.action || (e && e.parameter && e.parameter.action) || '';
    if (!action) {
      return jsonResponse({ success: false, error: 'Missing action parameter.' });
    }
    if (action === 'upload') return handleUpload(payload);
    if (action === 'staff_login') return staffLogin(payload.password);
    return routeStaffAction(action, payload);
  } catch (err) {
    return jsonResponse({ success: false, error: err.message || String(err) });
  }
}

function getStaffPasswordHashes() {
  const props = PropertiesService.getScriptProperties();
  const primary = props.getProperty('STAFF_PASSWORD_SHA256');
  if (!primary) return [];
  const secondary = props.getProperty('STAFF_PASSWORD_SECONDARY_SHA256');
  return secondary ? [primary, secondary] : [primary];
}

function staffDigest(value) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

// Bind each session to the password used so the other password can change independently.
function staffSessionKey(token, passwordHash) {
  return 'staff:' + staffDigest(token + ':' + passwordHash);
}

function staffLogin(password) {
  const hashes = getStaffPasswordHashes();
  if (!hashes.length) {
    return jsonResponse({ success: false, error: '尚未設定員工密碼，請聯絡管理員。' });
  }

  const cache = CacheService.getScriptCache();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return jsonResponse({ success: false, error: '系統繁忙，請稍後重試。' });
  try {
    // Apps Script does not supply a client IP. Limit retries on this shared login.
    const attempts = Number(cache.get('staff-failures') || 0);
    if (attempts >= 8) {
      return jsonResponse({ success: false, error: '登入嘗試過多，請稍候一分鐘再試。' });
    }
    const passwordHash = typeof password === 'string' && password && password.length <= 256
      ? staffDigest(password) : null;
    if (!hashes.includes(passwordHash)) {
      cache.put('staff-failures', String(attempts + 1), 60);
      return jsonResponse({ success: false, error: '員工密碼錯誤，請重新輸入。' });
    }

    cache.remove('staff-failures');
    const token = Utilities.getUuid() + Utilities.getUuid();
    const expiresAt = Date.now() + STAFF_SESSION_SECONDS * 1000;
    cache.put(staffSessionKey(token, passwordHash), String(expiresAt), STAFF_SESSION_SECONDS);
    return jsonResponse({ success: true, token, expiresAt });
  } finally {
    lock.releaseLock();
  }
}

function routeStaffAction(action, data) {
  const token = data.token;
  const cache = CacheService.getScriptCache();
  let key, expiresAt;
  if (typeof token === 'string' && token.length === 72) {
    for (const hash of getStaffPasswordHashes()) {
      key = staffSessionKey(token, hash);
      expiresAt = Number(cache.get(key));
      if (expiresAt) break;
    }
  }
  if (!expiresAt || expiresAt <= Date.now()) {
    return jsonResponse({ success: false, errorCode: 'AUTH_REQUIRED', error: '請重新登入工作台。' });
  }

  switch (action) {
    case 'staff_session':
      return jsonResponse({ success: true, expiresAt });
    case 'staff_logout':
      cache.remove(key);
      return jsonResponse({ success: true });
    case 'set_event_title':
      return handleSetEventTitle(data);
    case 'lookup':
      return handleLookup(data);
    case 'ai_generate':
      return handleAiGenerate(data);
    case 'save_final':
      return handleSaveFinal(data);
    case 'list_ready':
      return handleListReady(data);
    case 'get_final_image':
      return handleGetFinalImage(data);
    case 'mark_printed':
      return handleMarkPrinted(data);
    default:
      return jsonResponse({ success: false, error: 'Unknown action: ' + action });
  }
}

// ==========================================
// 核心 API 處理函式
// ==========================================

// 未設定管理密碼時，各瀏覽器使用自己的標題。空字串表示使用 config.js 的預設值。
function getEventTitle() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('EVENT_TITLE_PASSWORD')) return null;
  return props.getProperty('EVENT_TITLE') || '';
}

function handleSetEventTitle(data) {
  const props = PropertiesService.getScriptProperties();
  const password = props.getProperty('EVENT_TITLE_PASSWORD');
  if (!password || password !== data.password) {
    return jsonResponse({ success: false, error: '管理密碼錯誤或未啟用共用標題。' });
  }
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  if ((!title && data.title !== '') || Array.from(title).length > 40 || /[\r\n]/.test(title)) {
    return jsonResponse({ success: false, error: '請輸入 1 至 40 字的單行標題。' });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    if (title) props.setProperty('EVENT_TITLE', title);
    else props.deleteProperty('EVENT_TITLE');
    return jsonResponse({ success: true, eventTitle: title });
  } finally {
    lock.releaseLock();
  }
}

/**
 * 1. 上傳原圖
 */
function handleUpload(data) {
  if (!data.imageBase64) {
    return jsonResponse({ success: false, error: 'Missing imageBase64.' });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const sheet = getOrCreateSheet();
    const nextCode = getNextCode(sheet);
    const folder = getTargetFolder('original');

    const parsed = parseBase64DataUrl(data.imageBase64, data.mimeType || 'image/jpeg');
    const ext = parsed.mimeType.indexOf('png') !== -1 ? 'png' : 'jpg';
    const fileName = 'original_' + nextCode + '_' + Date.now() + '.' + ext;
    const blob = Utilities.newBlob(Utilities.base64Decode(parsed.base64), parsed.mimeType, fileName);
    const file = folder.createFile(blob);

    const timestamp = new Date().toISOString();
    sheet.appendRow([
      String(nextCode),
      file.getId(),
      '',
      '',
      'UPLOADED',
      timestamp
    ]);

    return jsonResponse({
      success: true,
      code: String(nextCode),
      originalId: file.getId(),
      eventTitle: getEventTitle(),
      status: 'UPLOADED',
      timestamp: timestamp
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * 2. 依號碼查詢原圖並回傳 Base64
 */
function handleLookup(data) {
  const code = String(data.code || '').trim();
  if (!code) {
    return jsonResponse({ success: false, error: '請輸入 4 位數號碼 (Missing code).' });
  }

  const sheet = getOrCreateSheet();
  const found = findRowByCode(sheet, code);
  if (!found) {
    return jsonResponse({ success: false, error: '找不到號碼 #' + code + ' 的照片紀錄。' });
  }

  const originalId = found.rowData[1];
  if (!originalId) {
    return jsonResponse({ success: false, error: '該號碼沒有對應的原圖檔案。' });
  }

  const imageBase64 = fileIdToDataUrl(originalId);

  return jsonResponse({
    success: true,
    code: String(found.rowData[0]),
    originalId: originalId,
    eventTitle: getEventTitle(),
    finalId: found.rowData[2] || '',
    style: found.rowData[3] || '',
    status: found.rowData[4] || '',
    timestamp: found.rowData[5] || '',
    imageBase64: imageBase64
  });
}

/**
 * 3. AI 風格轉換 (支援 Mock 模式與外部 API 接駁)
 */
function handleAiGenerate(data) {
  if (!data.imageBase64) {
    return jsonResponse({ success: false, error: 'Missing imageBase64.' });
  }

  const style = data.style || 'anime';
  const prompt = data.prompt || 'Transform this photo into an artistic portrait.';
  const parsed = parseBase64DataUrl(data.imageBase64, 'image/jpeg');

  const props = PropertiesService.getScriptProperties();
  const apiKey = props.getProperty('AI_API_KEY') || '';
  const useMockProp = props.getProperty('USE_MOCK_AI');
  const provider = (props.getProperty('AI_PROVIDER') || DEFAULT_CONFIG.DEFAULT_AI_PROVIDER).toLowerCase();

  // 若明確開啟 USE_MOCK_AI=true，或 provider 為 mock，或尚未設定 AI_API_KEY，則進入 Mock 測試模式
  if (useMockProp === 'true' || provider === 'mock' || !apiKey) {
    // 模擬 AI 生成延遲 (1.2 秒) 讓前端測試 Loading 體驗
    Utilities.sleep(1200);
    return jsonResponse({
      success: true,
      mock: true,
      provider: 'mock',
      style: style,
      message: 'Mock Mode：未設定真實 AI_API_KEY，回傳模擬預覽圖。',
      imageBase64: 'data:' + parsed.mimeType + ';base64,' + parsed.base64
    });
  }

  // 真實 AI API 呼叫路由
  let resultDataUrl = '';
  if (provider === 'gemini') {
    resultDataUrl = callGeminiImageApi(apiKey, parsed.base64, parsed.mimeType, prompt);
  } else if (provider === 'openai') {
    resultDataUrl = callOpenAIImageApi(apiKey, parsed.base64, parsed.mimeType, prompt);
  } else if (provider === 'fal') {
    resultDataUrl = callFalAiImageApi(apiKey, parsed.base64, parsed.mimeType, prompt);
  } else if (provider === 'cloudflare') {
    resultDataUrl = callCloudflareImageApi(apiKey, parsed.base64, parsed.mimeType, prompt);
  } else {
    throw new Error('不支援的 AI_PROVIDER: ' + provider);
  }

  return jsonResponse({
    success: true,
    mock: false,
    provider: provider,
    style: style,
    imageBase64: resultDataUrl
  });
}

/**
 * 4. 儲存 4R 拼貼成品
 */
function handleSaveFinal(data) {
  const code = String(data.code || '').trim();
  if (!code || !data.imageBase64) {
    return jsonResponse({ success: false, error: 'Missing code or imageBase64.' });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const eventTitle = getEventTitle();
    if (data.eventTitle !== undefined && data.eventTitle !== eventTitle) {
      return jsonResponse({
        success: false,
        eventTitle: eventTitle,
        error: '活動標題已更改，請確認新預覽後再傳送。'
      });
    }
    const sheet = getOrCreateSheet();
    const found = findRowByCode(sheet, code);
    if (!found) {
      return jsonResponse({ success: false, error: '找不到號碼 #' + code + '。' });
    }

    const folder = getTargetFolder('final');
    const parsed = parseBase64DataUrl(data.imageBase64, 'image/jpeg');
    const fileName = 'final_' + code + '_' + Date.now() + '.jpg';
    const blob = Utilities.newBlob(Utilities.base64Decode(parsed.base64), parsed.mimeType, fileName);
    const file = folder.createFile(blob);

    const timestamp = new Date().toISOString();
    const style = String(data.style || '');
    sheet.getRange(found.rowIndex, 3, 1, 4).setValues([[
      file.getId(), style.startsWith('=') ? "'" + style : style, 'READY_TO_PRINT', timestamp
    ]]);
    SpreadsheetApp.flush();

    return jsonResponse({
      success: true,
      code: code,
      finalId: file.getId(),
      style: data.style || '',
      status: 'READY_TO_PRINT',
      timestamp: timestamp
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * 5. 列出所有待列印 (READY_TO_PRINT) 與已列印 (PRINTED) 紀錄
 */
function handleListReady() {
  const sheet = getOrCreateSheet();
  const values = sheet.getDataRange().getValues();
  const items = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const status = String(row[4] || '').trim();
    if (status === 'READY_TO_PRINT' || status === 'PRINTED') {
      items.push({
        code: String(row[0]),
        originalId: String(row[1] || ''),
        finalId: String(row[2] || ''),
        style: String(row[3] || ''),
        status: status,
        timestamp: String(row[5] || '')
      });
    }
  }

  // 排序：READY_TO_PRINT 優先，同狀態依時間新到舊
  items.sort(function (a, b) {
    if (a.status !== b.status) {
      return a.status === 'READY_TO_PRINT' ? -1 : 1;
    }
    return b.timestamp.localeCompare(a.timestamp);
  });

  return jsonResponse({
    success: true,
    eventTitle: getEventTitle(),
    items: items
  });
}

/**
 * 6. 依 fileId 取得成品圖 Base64 供列印後台顯示與列印
 */
function handleGetFinalImage(data) {
  const fileId = String(data.fileId || '').trim();
  if (!fileId) {
    return jsonResponse({ success: false, error: 'Missing fileId.' });
  }

  // Only serve a current print file from the Photos sheet.
  const sheet = getOrCreateSheet();
  const count = sheet.getLastRow() - 1;
  const match = count > 0 && sheet.getRange(2, 3, count, 1)
    .createTextFinder(fileId).matchEntireCell(true).matchCase(true).findNext();
  if (!match) {
    return jsonResponse({ success: false, error: '找不到此列印成品，請重新整理清單。' });
  }

  const imageBase64 = fileIdToDataUrl(fileId);
  return jsonResponse({
    success: true,
    fileId: fileId,
    imageBase64: imageBase64
  });
}

/**
 * 7. 標記為已列印 (PRINTED)
 */
function handleMarkPrinted(data) {
  const code = String(data.code || '').trim();
  if (!code) {
    return jsonResponse({ success: false, error: 'Missing code.' });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const sheet = getOrCreateSheet();
    const found = findRowByCode(sheet, code);
    if (!found) {
      return jsonResponse({ success: false, error: '找不到號碼 #' + code + '。' });
    }

    if (data.finalId && data.finalId !== found.rowData[2]) {
      return jsonResponse({ success: false, error: '相片已更新，請重新核對待列印的版本。' });
    }
    sheet.getRange(found.rowIndex, 5).setValue('PRINTED');
    SpreadsheetApp.flush();
    return jsonResponse({
      success: true,
      code: code,
      status: 'PRINTED'
    });
  } finally {
    lock.releaseLock();
  }
}

// ==========================================
// 外部 AI Image-to-Image API 接駁區
// ==========================================

/**
 * [預留接駁 1] Google Gemini (Nano Banana / Gemini Image Generation)
 * 需於 Script Properties 設定：AI_PROVIDER = gemini, AI_API_KEY = 您的 Gemini Key
 */
function callGeminiImageApi(apiKey, base64Data, mimeType, prompt) {
  const model = PropertiesService.getScriptProperties().getProperty('GEMINI_MODEL') || 'gemini-2.5-flash-image';
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + encodeURIComponent(apiKey);

  const payload = {
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType: mimeType,
              data: base64Data
            }
          }
        ]
      }
    ],
    generationConfig: {
      responseModalities: ['IMAGE']
    }
  };

  const response = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  const body = JSON.parse(response.getContentText());
  if (code < 200 || code >= 300) {
    throw new Error('Gemini API Error (' + code + '): ' + (body.error && body.error.message ? body.error.message : response.getContentText()));
  }

  const candidates = body.candidates || [];
  if (candidates.length > 0 && candidates[0].content && candidates[0].content.parts) {
    const parts = candidates[0].content.parts;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].inlineData && parts[i].inlineData.data) {
        const outMime = parts[i].inlineData.mimeType || 'image/png';
        return 'data:' + outMime + ';base64,' + parts[i].inlineData.data;
      }
    }
  }
  throw new Error('Gemini API 未回傳圖片資料。');
}

/**
 * [預留接駁 2] OpenAI Images Edits API (gpt-image-1)
 * 需於 Script Properties 設定：AI_PROVIDER = openai, AI_API_KEY = 您的 OpenAI Key
 */
function callOpenAIImageApi(apiKey, base64Data, mimeType, prompt) {
  const props = PropertiesService.getScriptProperties();
  const model = props.getProperty('OPENAI_MODEL') || 'gpt-image-2.6-flare';
  const quality = props.getProperty('OPENAI_QUALITY') || 'low';
  const url = 'https://api.openai.com/v1/images/edits';
  const imageBlob = Utilities.newBlob(Utilities.base64Decode(base64Data), mimeType, 'input.jpg');

  const formData = {
    model: model,
    image: imageBlob,
    prompt: prompt,
    size: '1024x1024',
    quality: quality
  };

  if (model.indexOf('2.6') !== -1) {
    formData.complexity = props.getProperty('OPENAI_COMPLEXITY') || 'low';
  }

  const response = UrlFetchApp.fetch(url, {
    method: 'post',
    headers: {
      Authorization: 'Bearer ' + apiKey
    },
    payload: formData,
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  const body = JSON.parse(response.getContentText());
  if (code < 200 || code >= 300) {
    throw new Error('OpenAI API Error (' + code + '): ' + (body.error && body.error.message ? body.error.message : response.getContentText()));
  }

  if (body.data && body.data[0]) {
    if (body.data[0].b64_json) {
      return 'data:image/png;base64,' + body.data[0].b64_json;
    }
    if (body.data[0].url) {
      const imgResp = UrlFetchApp.fetch(body.data[0].url);
      const blob = imgResp.getBlob();
      return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
    }
  }
  throw new Error('OpenAI API 未回傳圖片資料。');
}

/**
 * [預留接駁 3] Fal.ai Image-to-Image API (e.g. fal-ai/flux/dev/image-to-image)
 * 需於 Script Properties 設定：AI_PROVIDER = fal, AI_API_KEY = 您的 Fal Key
 */
function callFalAiImageApi(apiKey, base64Data, mimeType, prompt) {
  const endpoint = PropertiesService.getScriptProperties().getProperty('FAL_ENDPOINT') || 'https://fal.run/fal-ai/flux/dev/image-to-image';
  const dataUrl = 'data:' + mimeType + ';base64,' + base64Data;

  const payload = {
    image_url: dataUrl,
    prompt: prompt,
    strength: 0.65,
    num_inference_steps: 28
  };

  const response = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Key ' + apiKey
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  const body = JSON.parse(response.getContentText());
  if (code < 200 || code >= 300) {
    throw new Error('Fal.ai API Error (' + code + '): ' + response.getContentText());
  }

  if (body.images && body.images[0] && body.images[0].url) {
    const imgResp = UrlFetchApp.fetch(body.images[0].url);
    const blob = imgResp.getBlob();
    return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
  }
  throw new Error('Fal.ai API 未回傳圖片資料。');
}

/**
 * [預留接駁 4] Cloudflare Workers AI (FLUX.2 [klein] 4B - 每日免費 10,000 Neurons)
 * 需於 Script Properties 設定：
 * - AI_PROVIDER = cloudflare
 * - AI_API_KEY = 您的 Cloudflare API Token (需含 Workers AI 權限)
 * - CF_ACCOUNT_ID = 您的 Cloudflare Account ID (預設已填入)
 */
function callCloudflareImageApi(apiKey, base64Data, mimeType, prompt) {
  const props = PropertiesService.getScriptProperties();
  const accountId = props.getProperty('CF_ACCOUNT_ID') || DEFAULT_CONFIG.CF_ACCOUNT_ID;
  if (!accountId) {
    throw new Error('請於指令碼屬性設定 CF_ACCOUNT_ID（Cloudflare Account ID）。');
  }

  const model = props.getProperty('CF_MODEL') || '@cf/black-forest-labs/flux-2-klein-4b';
  const url = 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(accountId) + '/ai/run/' + model;

  const imageBlob = Utilities.newBlob(Utilities.base64Decode(base64Data), mimeType || 'image/jpeg', 'input.jpg');

  // GAS UrlFetchApp 當 payload 包含 Blob 時會自動以 multipart/form-data 送出
  const payload = {
    prompt: prompt,
    input_image_0: imageBlob,
    width: '1024',
    height: '768'
  };

  const response = UrlFetchApp.fetch(url, {
    method: 'post',
    headers: {
      Authorization: 'Bearer ' + apiKey
    },
    payload: payload,
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  const headers = response.getHeaders();
  const contentType = String(headers['Content-Type'] || headers['content-type'] || '').toLowerCase();

  if (code < 200 || code >= 300) {
    throw new Error('Cloudflare AI Error (' + code + '): ' + response.getContentText());
  }

  if (contentType.indexOf('application/json') !== -1) {
    const body = JSON.parse(response.getContentText());
    if (body.success === false) {
      throw new Error('Cloudflare AI Error: ' + response.getContentText());
    }
    if (body.result && body.result.image) {
      return 'data:image/png;base64,' + body.result.image;
    }
    throw new Error('Cloudflare AI 未回傳圖片資料: ' + response.getContentText());
  }

  const blob = response.getBlob();
  const outMime = blob.getContentType() || 'image/png';
  return 'data:' + outMime + ';base64,' + Utilities.base64Encode(blob.getBytes());
}

// ==========================================
// Google Sheets & Drive 輔助函式
// ==========================================

function isMockMode() {
  const props = PropertiesService.getScriptProperties();
  const apiKey = props.getProperty('AI_API_KEY') || '';
  const useMock = props.getProperty('USE_MOCK_AI');
  const provider = (props.getProperty('AI_PROVIDER') || DEFAULT_CONFIG.DEFAULT_AI_PROVIDER).toLowerCase();
  return useMock === 'true' || provider === 'mock' || !apiKey;
}

function getOrCreateSheet() {
  const props = PropertiesService.getScriptProperties();
  const ssId = props.getProperty('SPREADSHEET_ID') || DEFAULT_CONFIG.SPREADSHEET_ID;
  const ss = ssId ? SpreadsheetApp.openById(ssId) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('找不到 Google Sheet，請設定 SPREADSHEET_ID 或將此腳本綁定至試算表。');
  }

  const sheetName = DEFAULT_CONFIG.SHEET_NAME;
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  }
  return sheet;
}

function getNextCode(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return DEFAULT_CONFIG.START_CODE;
  }

  const codes = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  let maxCode = DEFAULT_CONFIG.START_CODE - 1;
  for (let i = 0; i < codes.length; i++) {
    const val = parseInt(codes[i][0], 10);
    if (!isNaN(val) && val > maxCode) {
      maxCode = val;
    }
  }
  return maxCode + 1;
}

function findRowByCode(sheet, code) {
  const values = sheet.getDataRange().getValues();
  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0]).trim() === code) {
      return {
        rowIndex: i + 1,
        rowData: values[i]
      };
    }
  }
  return null;
}

function getTargetFolder(type) {
  const props = PropertiesService.getScriptProperties();
  const folderId = type === 'original'
    ? (props.getProperty('ORIGINAL_FOLDER_ID') || DEFAULT_CONFIG.ORIGINAL_FOLDER_ID)
    : (props.getProperty('FINAL_FOLDER_ID') || DEFAULT_CONFIG.FINAL_FOLDER_ID);

  if (folderId) {
    return DriveApp.getFolderById(folderId);
  }

  const folderName = type === 'original'
    ? DEFAULT_CONFIG.ORIGINAL_FOLDER_NAME
    : DEFAULT_CONFIG.FINAL_FOLDER_NAME;
  const folders = DriveApp.getFoldersByName(folderName);
  if (folders.hasNext()) {
    return folders.next();
  }
  return DriveApp.createFolder(folderName);
}

function fileIdToDataUrl(fileId) {
  const file = DriveApp.getFileById(fileId);
  const blob = file.getBlob();
  const mimeType = blob.getContentType() || 'image/jpeg';
  const base64 = Utilities.base64Encode(blob.getBytes());
  return 'data:' + mimeType + ';base64,' + base64;
}

function parseBase64DataUrl(input, fallbackMime) {
  const str = String(input || '');
  const match = str.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], base64: match[2] };
  }
  return { mimeType: fallbackMime || 'image/jpeg', base64: str };
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 一次性初始化函式：可在 GAS 編輯器手動執行「setup」來驗證權限與建立 Sheet 標題
 */
function setup() {
  const sheet = getOrCreateSheet();
  const orig = getTargetFolder('original');
  const fin = getTargetFolder('final');
  Logger.log('Setup complete! Sheet: ' + sheet.getName() + ', Original Folder: ' + orig.getId() + ', Final Folder: ' + fin.getId());
}
