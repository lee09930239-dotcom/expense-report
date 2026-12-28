/**
 * 経費精算 (Expense Report) — GAS backend
 * 指令碼屬性 (Script Properties):
 *   ACCESS_CODE     使用者登入碼（自己設定）
 *   GEMINI_API_KEY  Gemini 金鑰（讀收據用）；可再加 GEMINI_API_KEY2、GEMINI_API_KEY3…（要用不同 Google 帳號／不同專案建立，額度才會分開）
 *   SUBMIT_TO       （選填）正本交給誰，例：広島○○／熊本○○，顯示在付款日提示
 *   ROOT_FOLDER_ID  setup() 自動寫入
 *   TPL_MEISAI_ID / TPL_KOSAI_ID  setup() 自動寫入（範本轉成的 Google 試算表）
 * 進階服務：Drive API (v3) 需開啟。
 */

const SERVER_VER = '2026-12-13b';   // 改版時更新，並同步 docs/version.json 的 gas
const STOPPED = true;   // 停用中（2026-12-28）。恢復時改成 false，約 5 分鐘後生效
const ROOT_NAME = '経費精算';
const GEMINI_MODEL = 'gemini-3.8-flash';   // 被下架時會自動換新型號
const MEISAI_FIRST_ROW = 10, MEISAI_LAST_ROW = 26;   // 明細表可填 17 列
const KOSAI_FIRST_ROW = 4, KOSAI_LAST_ROW = 7;        // 交際費内訳書 4 列

// 細目 → 稅率（與範本 Sheet3 一致）
const SUBCATS = {
  '交通費': ['新幹線','電車','地下鉄','路面電車','バス','タクシー','タクシー(インボイス非対応2026/09以前)','タクシー(インボイス非対応2026/10後)',
            '飛行機(国内予約サイト)','飛行機(海外予約サイト(インボイス非対応2026/09以前)','飛行機(海外予約サイト(インボイス非対応2026/10後)',
            '飛行機(国際便)','ガソリン代','駐車代','ETC','新幹線(海外)','タクシー(海外)','電車(海外)'],
  '宿泊費': ['国内予約サイト','海外予約サイト(インボイス非対応)','宿泊税','海外ホテル'],
  '交際費': ['交際費10%','交際費8%','交際費(無税額)'],
  '日当':   ['日当'],
  'その他': ['その他(10%)','その他(インボイス非対応2026/09以前)','その他(インボイス非対応2026/10後)','その他(無税額)']
};

const SUBCATS_TPL_ = [].concat.apply([], Object.keys(SUBCATS).map(k => SUBCATS[k])).filter(x => x !== '交際費(無税額)');   // 範本 Sheet3 有的細目

/* ---------- 入口 ---------- */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('経費精算')
    .setFaviconUrl('https://lee09930239-dotcom.github.io/expense-report/icon-192.png')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// GitHub Pages 版前端用：fetch(POST, text/plain)
function doPost(e) {
  if (STOPPED) return ContentService.createTextOutput(JSON.stringify({ ok: false, error: '這個工具已停用（2026-12-28），需要的人請聯絡營業部' })).setMimeType(ContentService.MimeType.JSON);
  let out;
  try { const req = JSON.parse(e.postData.contents); out = api(req.action, req.payload, req.code); }
  catch (err) { out = { ok: false, error: String(err && err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// HtmlService 版前端用：google.script.run.api(...)
function api(action, payload, code) {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ACCESS_CODE') || code !== props.getProperty('ACCESS_CODE')) return { ok: false, error: '登入碼錯誤' };
  payload = payload || {};
  try {
    switch (action) {
      case 'ping':       return { ok: true, ver: SERVER_VER, submitTo: props.getProperty('SUBMIT_TO') || '', project: props.getProperty('PREF_PROJECT') || 'E04026B001', aiUsed: usedToday_(), aiKeys: geminiKeys_().length, aiKeyProps: Object.keys(props.getProperties()).filter(k => /GEMINI/i.test(k) && !/USED|QUOTA|MODEL/i.test(k)), aiOut: quotaOut_().length };   // 預設：2026年度部門預算-営業部費用
      case 'setPref':    if (payload.project != null) props.setProperty('PREF_PROJECT', String(payload.project).slice(0, 40)); return { ok: true };
      case 'listTrips':  return { ok: true, trips: listTrips_() };
      case 'getTrip':    return { ok: true, trip: loadTrip_(payload.id) };
      case 'saveTrip':   return { ok: true, trip: lite_(saveTrip_(payload.trip)) };
      case 'upload':     return upload_(payload);
      case 'deleteFile': return deleteFile_({ id: payload.id, fids: [payload.fid] });
      case 'deleteFiles': return deleteFile_(payload);
      case 'deleteTrips': return deleteTrips_(payload);
      case 'reread':     return reread_(payload);
      case 'rate':       return rate_(payload);
      case 'mizuhoPdf':  return mizuhoPdf_(payload);
      case 'splitTrip':  return splitTrip_(payload);
      case 'editSheet':  return editSheet_(payload);
      case 'uploadSheet': return uploadSheet_(payload);
      case 'resetSheet': return resetSheet_(payload);
      case 'exportMeisai': return exportMeisai_(payload.id);
      case 'exportKosai':  return exportKosai_(payload.id);
      case 'exportMeisaiPdf': return exportMeisaiPdf_(payload.id);
      case 'exportKosaiPdf': return exportKosaiPdf_(payload.id);
      case 'getFile':    return getFile_(payload);
      case 'routes':     return { ok: true, routes: loadRoutes_() };   // 只列使用者自己設為常用的
      case 'saveRoute':  return saveRouteFromTrip_(payload);
      case 'useRoute':   return useRoute_(payload);
      case 'delRoute':   return delRoute_(payload);
      case 'thumb':      return thumb_(payload);
      case 'savePdf':    return savePdf_(payload);
      case 'savePdfPart': return savePdfPart_(payload);
      default: return { ok: false, error: 'unknown action ' + action };
    }
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
}

/* ---------- 初次設定：在 GAS 編輯器手動執行一次 ---------- */
function setup() {
  const props = PropertiesService.getScriptProperties();
  let root;
  const it = DriveApp.getFoldersByName(ROOT_NAME);
  root = it.hasNext() ? it.next() : DriveApp.createFolder(ROOT_NAME);
  props.setProperty('ROOT_FOLDER_ID', root.getId());
  const conv = (keyword, prop) => {
    const files = root.getFiles();
    while (files.hasNext()) {
      const f = files.next();
      if (f.getName().indexOf(keyword) < 0 || f.getName().indexOf('[範本]') === 0) continue;
      if (f.getMimeType() === MimeType.GOOGLE_SHEETS) { props.setProperty(prop, f.getId()); return f.getId(); }  // 上傳時已自動轉成試算表
      if (/\.xlsx$/i.test(f.getName()) || f.getMimeType() === MimeType.MICROSOFT_EXCEL) {
        const copy = Drive.Files.copy({ name: '[範本]' + keyword, mimeType: MimeType.GOOGLE_SHEETS, parents: [root.getId()] }, f.getId());
        props.setProperty(prop, copy.id);
        return copy.id;
      }
    }
    return null;
  };
  const a = conv('出張旅費明細表', 'TPL_MEISAI_ID');
  const b = conv('交際費', 'TPL_KOSAI_ID');
  Logger.log('ROOT=%s  明細表範本=%s  交際費範本=%s', root.getId(), a || '找不到（請把 xlsx 放進「経費精算」資料夾）', b || '找不到');
}

/* ---------- 資料存取：每趟出差一個資料夾 + trip.json ---------- */
function root_() {
  const id = PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID');
  if (!id) throw new Error('尚未執行 setup()');
  return DriveApp.getFolderById(id);
}
/* ---------- 常用路線：Yahoo 路線／地圖存一份在「経費精算/常用路線」，同路段自動帶入 ---------- */
function routesFolder_() {
  const it = root_().getFoldersByName('常用路線');
  return it.hasNext() ? it.next() : root_().createFolder('常用路線');
}
function routeKey_(from, to) { const n = x => String(x || '').replace(/駅|\s|　/g, '').replace(/\(.*?\)|（.*?）/g, ''); return n(from) + '→' + n(to); }
function loadRoutes_() {
  const f = routesFolder_().getFilesByName('routes.json');
  return f.hasNext() ? JSON.parse(f.next().getBlob().getDataAsString('UTF-8')) : [];
}
function writeRoutes_(list) {
  const fo = routesFolder_(), f = fo.getFilesByName('routes.json');
  const body = JSON.stringify(list, null, 1);
  if (f.hasNext()) f.next().setContent(body); else fo.createFile('routes.json', body, 'application/json');
}
// 把一個路線檔存進常用路線（同路段已有就不重複存）
function saveRoute_(fileId, ai) {
  if (!ai || ai.doc_type !== 'route_search' || !ai.from || !ai.to) return null;
  const key = routeKey_(ai.from, ai.to), list = loadRoutes_();
  if (list.some(r => r.key === key)) return null;
  const src = DriveApp.getFileById(fileId), copy = src.makeCopy(key + '_' + src.getName(), routesFolder_());
  const rec = { key: key, from: ai.from, to: ai.to, km: ai.distance_km || '', amount: ai.amount || '', subcategory: ai.subcategory || '', fid: copy.getId(), name: src.getName(), mime: src.getMimeType(), thumb: '', at: new Date().toISOString() };
  list.push(rec); writeRoutes_(list);
  return rec;
}
// 路線檔的起訖點：AI 讀到的優先，讀不到就用它所在那筆明細的起訖點
function routeAi_(trip, f) {
  const a = Object.assign({}, f.ai || {});
  if (a.doc_type !== 'route_search') return a;
  const it = (trip.items || []).find(x => (x.fids || []).indexOf(f.fid) >= 0 && x.from && x.to);
  if ((!a.from || !a.to) && it) { a.from = it.from; a.to = it.to; }
  if (!a.distance_km && it && it.km) a.distance_km = it.km;
  if (!a.subcategory && it) a.subcategory = it.subcategory;
  return a;
}
// 打開常用路線時，把所有案件裡還沒存的路線檔補存進來
function scanRoutes_() {
  const it = root_().getFolders();
  while (it.hasNext()) {
    const fo = it.next();
    if (fo.getName().indexOf('trip_') !== 0) continue;
    const tf = fo.getFilesByName('trip.json'); if (!tf.hasNext()) continue;
    let trip; try { trip = JSON.parse(tf.next().getBlob().getDataAsString('UTF-8')); } catch (e) { continue; }
    (trip.files || []).forEach(f => {
      if (f.fromLibrary || !f.ai || f.ai.doc_type !== 'route_search') return;
      try { const r = saveRoute_(f.fid, routeAi_(trip, f)); if (r && f.thumb) setRouteThumb_(r.key, f.thumb); } catch (e) {}
    });
  }
  return loadRoutes_();
}
function setRouteThumb_(key, thumb) { const l = loadRoutes_(), x = l.find(y => y.key === key); if (x) { x.thumb = thumb; writeRoutes_(l); } }
function saveRouteFromTrip_(p) {
  const trip = loadTrip_(p.id), f = (trip.files || []).find(x => x.fid === p.fid);
  if (!f) throw new Error('檔案不屬於這個案件');
  const r = saveRoute_(f.fid, routeAi_(trip, f));
  if (r && f.thumb) setRouteThumb_(r.key, f.thumb);
  return { ok: true, saved: !!r, routes: loadRoutes_() };
}
// 從常用路線複製一份到這個案件，當作明細的佐證
function useRoute_(p) {
  const r = loadRoutes_().find(x => x.key === p.key);
  if (!r) throw new Error('常用路線裡沒有 ' + p.key);
  const copy = DriveApp.getFileById(r.fid).makeCopy(r.name, tripFolder_(p.id));
  copy.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  const rec = { fid: copy.getId(), name: r.name, mime: r.mime, url: copy.getUrl(), at: new Date().toISOString(), thumb: r.thumb || '', fromLibrary: r.key,
    ai: { doc_type: 'route_search', from: r.from, to: r.to, distance_km: r.km, amount: r.amount, subcategory: r.subcategory, date: null, time: null, jpyRead: 2, is_photo: false }, aiError: null };
  const lock = LockService.getScriptLock(); lock.waitLock(28000);
  try { const trip = loadTrip_(p.id); trip.files = trip.files || []; trip.files.push(rec); writeTrip_(trip); return { ok: true, file: rec, trip: trip }; }
  finally { lock.releaseLock(); }
}
function delRoute_(p) {
  const list = loadRoutes_(), r = list.find(x => x.key === p.key);
  if (r) { try { DriveApp.getFileById(r.fid).setTrashed(true); } catch (e) {} writeRoutes_(list.filter(x => x.key !== p.key)); }
  return { ok: true, routes: loadRoutes_() };
}

function tripFolder_(id) {
  // 資料夾 ID 記在快取（6 小時）：不用每次都在 Drive 裡用名字搜尋（每次省約 0.5～1 秒）
  const cache = CacheService.getScriptCache(), ck = 'TF_' + id, hit = cache.get(ck);
  if (hit) { try { const f = DriveApp.getFolderById(hit); if (!f.isTrashed()) return f; } catch (e) {} cache.remove(ck); }
  const it = root_().getFoldersByName('trip_' + id);
  if (!it.hasNext()) throw new Error('找不到案件 ' + id);
  const fo = it.next(); cache.put(ck, fo.getId(), 21600);
  return fo;
}
// 回給手機的案件：拿掉檔案縮圖（縮圖手機已經有，或之後再抓），一次少傳幾百 KB
function lite_(trip) {
  return Object.assign({}, trip, { files: (trip.files || []).map(f => { if (!f.thumb) return f; const g = Object.assign({}, f); delete g.thumb; return g; }) });
}
// 一覽用的摘要（名稱／日期／狀態），存在指令碼屬性：開一覽不用再打開每一個 trip.json
const SUM_KEYS = ['id', 'name', 'kind', 'start', 'end', 'updated', 'status'];
function putSum_(t) { const o = {}; SUM_KEYS.forEach(k => o[k] = t[k] == null ? '' : t[k]); PropertiesService.getScriptProperties().setProperty('TS_' + t.id, JSON.stringify(o)); return o; }
// 資料夾裡如果有兩個 trip.json（同時存檔時 Drive 偶爾會多建一個），讀寫會輪流打到不同檔案 → 刪掉的東西又出現。
// 一律用內容最新（updated／rev 最大）的那個，其他的移到垃圾桶
function tripJsonFile_(folder) {
  const it = folder.getFilesByName('trip.json'), all = [];
  while (it.hasNext()) all.push(it.next());
  if (all.length <= 1) return all[0] || null;
  const score = f => { try { const t = JSON.parse(f.getBlob().getDataAsString('UTF-8')); return [+t.rev || 0, String(t.updated || '')]; } catch (e) { return [-1, '']; } };
  const sc = all.map(f => ({ f: f, s: score(f) }));
  sc.sort((a, b) => (b.s[0] - a.s[0]) || b.s[1].localeCompare(a.s[1]) || (b.f.getLastUpdated() - a.f.getLastUpdated()));
  sc.slice(1).forEach(x => { try { x.f.setTrashed(true); } catch (e) {} });
  return sc[0].f;
}
function loadTrip_(id) {
  const f = tripJsonFile_(tripFolder_(id));
  return JSON.parse(f.getBlob().getDataAsString('UTF-8'));
}
function writeTrip_(trip) {
  const folder = tripFolder_(trip.id);
  const f = tripJsonFile_(folder);
  const json = JSON.stringify(trip);
  if (f) f.setContent(json); else folder.createFile('trip.json', json, MimeType.PLAIN_TEXT);
  try { putSum_(trip); } catch (e) {}
}
function listTrips_() {
  // 先列資料夾名稱（很快），摘要從指令碼屬性拿；沒有摘要的舊案件才打開 trip.json 讀一次並記下來
  const props = PropertiesService.getScriptProperties(), all = props.getProperties(), out = [], it = root_().getFolders(), alive = {};
  while (it.hasNext()) {
    const fo = it.next(), nm = fo.getName();
    if (nm.indexOf('trip_') !== 0) continue;
    const id = nm.slice(5); alive['TS_' + id] = 1;
    let s = null; try { s = all['TS_' + id] ? JSON.parse(all['TS_' + id]) : null; } catch (e) {}
    if (!s) {
      const f = fo.getFilesByName('trip.json');
      if (!f.hasNext()) continue;
      s = putSum_(JSON.parse(f.next().getBlob().getDataAsString('UTF-8')));
    }
    out.push(s);
  }
  Object.keys(all).forEach(k => { if (/^TS_/.test(k) && !alive[k]) props.deleteProperty(k); });   // 已刪除的案件
  return out.sort((a, b) => (b.start || '').localeCompare(a.start || ''));
}
function saveTrip_(trip) {
  const lock = LockService.getScriptLock(); lock.waitLock(28000);
  try {
    if (!trip.id) {
      trip.id = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd-HHmmss');
      const fo = root_().createFolder('trip_' + trip.id);
      fo.setDescription(trip.name || '');
      trip.files = []; trip.items = trip.items || [];
    } else {
      const cur = loadTrip_(trip.id);
      // 另一台裝置（手機／電腦）開著舊畫面又存檔 → 不蓋掉新的（例如剛刪掉的收據被舊畫面寫回來）
      if ((+trip.rev || 0) < (+cur.rev || 0) && trip.dev !== cur.dev) { cur.stale = true; return cur; }
      trip.files = cur.files;            // 檔案清單以伺服器為準
      const have = {}; (cur.files || []).forEach(f => have[f.fid] = 1);   // 已刪掉的檔案不留在明細上
      (trip.items || []).forEach(it => { it.fids = (it.fids || []).filter(x => have[x]); });
      trip.items = (trip.items || []).filter(it => it.fids.length || !it._fromAI);
      trip.sheetOverride = cur.sheetOverride || {};   // 手動修改的明細表／内訳書（只由 editSheet/uploadSheet/resetSheet 改）
    }
    trip.updated = new Date().toISOString(); trip.rev = (+trip.rev || 0) + 1; delete trip.stale;
    writeTrip_(trip);
    return trip;
  } finally { lock.releaseLock(); }
}

/* ---------- 上傳 + AI 讀取 ---------- */
function upload_(p) {
  const folder = tripFolder_(p.id);
  const blob = Utilities.newBlob(Utilities.base64Decode(p.data), p.mime, p.name);
  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  let ai = null, aiError = null;
  if (p.noAI) aiError = '待讀取';
  if (ai && p.hint) ai.doc_type = p.hint;   // 先存檔、AI 另外讀（連線短，不容易斷）
  else { try { ai = readDoc_(p.data, p.mime, p.kind); } catch (err) { aiError = String(err.message || err); } }
  let md5 = ''; try { md5 = Drive.Files.get(file.getId(), { fields: 'md5Checksum' }).md5Checksum || ''; } catch (e) {}   // 同一個檔案傳兩次 → 指紋一樣
  const thumb = (p.thumb && p.thumb.length < 60000) ? p.thumb : '';   // 小縮圖（約 10KB）給畫面顯示
  const rec = { fid: file.getId(), name: p.name, mime: p.mime, url: file.getUrl(), at: new Date().toISOString(), md5: md5, thumb: thumb, ai: ai, aiError: aiError, hint: p.hint || '' };
  const lock = LockService.getScriptLock(); lock.waitLock(28000);
  try {
    const trip = loadTrip_(p.id);
    trip.files = trip.files || []; trip.files.push(rec);
    trip.updated = new Date().toISOString();
    writeTrip_(trip);
    return { ok: true, file: rec, trip: lite_(trip) };
  } finally { lock.releaseLock(); }
}
function reread_(p) {
  const blob = DriveApp.getFileById(p.fid).getBlob();
  let ai = null, aiError = null;
  try { ai = readDoc_(Utilities.base64Encode(blob.getBytes()), blob.getContentType(), p.kind); } catch (err) { aiError = String(err.message || err); }
  const lock = LockService.getScriptLock(); lock.waitLock(28000);
  try {
    const trip = loadTrip_(p.id);
    const f = (trip.files || []).find(x => x.fid === p.fid);
    if (f) {
      if (ai && f.hint) ai.doc_type = f.hint;   // 使用者指定「這是地圖」→ 以使用者為準
      if (!ai && f.ai && !f.aiError) { f.ai.tryAt = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd'); f.ai.tryErr = aiError; }   // 補讀失敗：保留原本讀到的內容，今天不再補讀
      else { f.ai = ai; f.aiError = aiError; }
    }
    writeTrip_(trip);
    return { ok: true, file: f, trip: lite_(trip) };
  } finally { lock.releaseLock(); }
}

// 在 GAS 編輯器手動執行：檢查 Gemini 金鑰能不能用
function testGemini() {
  const key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) { Logger.log('未設定 GEMINI_API_KEY'); return; }
  const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key }, muteHttpExceptions: true });
  Logger.log('HTTP ' + r.getResponseCode() + '  可用型號：' + pickModel_(key) + '\n' + r.getContentText().slice(0, 300));
}

// 刪除檔案（可多個）：移到 Drive 垃圾桶，30 天內可從垃圾桶救回
function deleteFile_(p) {
  const del = p.fids || [];
  const lock = LockService.getScriptLock(); lock.waitLock(28000);
  try {
    const trip = loadTrip_(p.id);
    trip.files = (trip.files || []).filter(f => del.indexOf(f.fid) < 0);
    (trip.items || []).forEach(it => { it.fids = (it.fids || []).filter(x => del.indexOf(x) < 0); });
    del.forEach(fid => { try { DriveApp.getFileById(fid).setTrashed(true); } catch (e) {} });
    trip.items = (trip.items || []).filter(it => (it.fids || []).length || !it._fromAI);
    trip.rev = (+trip.rev || 0) + 1; trip.updated = new Date().toISOString();
    writeTrip_(trip);
    return { ok: true, trip: lite_(trip) };
  } finally { lock.releaseLock(); }
}

// 刪除出差案件（整個資料夾移到 Drive 垃圾桶）
// 拆單：把勾選的明細（連同它們的收據／地圖）搬到一個新案件
function splitTrip_(p) {
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const src = loadTrip_(p.id), pick = new Set((p.idx || []).map(Number));
    const items = src.items || [], move = items.filter((_, i) => pick.has(i)), stay = items.filter((_, i) => !pick.has(i));
    if (!move.length) throw new Error('沒有勾選明細');
    if (!stay.length) throw new Error('全部都搬走的話，直接改這張單的名稱就好');
    const id = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd-HHmmss');
    const name = String(p.name || (src.name + '（2）')).trim();
    const fo = root_().createFolder('trip_' + id); fo.setDescription(name);
    const moveF = new Set(move.flatMap(it => it.fids || [])), stayF = new Set(stay.flatMap(it => it.fids || []));
    const files = [], remap = {};
    (src.files || []).forEach(f => {
      if (!moveF.has(f.fid)) return;
      if (stayF.has(f.fid)) {   // 兩邊都有用到的檔案：複製一份過去
        const c = DriveApp.getFileById(f.fid).makeCopy(f.name, fo); c.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
        const rec = Object.assign({}, f, { fid: c.getId(), url: c.getUrl() }); remap[f.fid] = rec.fid; files.push(rec);
      } else { DriveApp.getFileById(f.fid).moveTo(fo); files.push(f); }
    });
    move.forEach(it => it.fids = (it.fids || []).map(x => remap[x] || x));
    const kDates = new Set(move.filter(it => it.category === '交際費').map(it => it.date));
    const kosaiMove = (src.kosai || []).filter(k => kDates.has(k.date)), kosaiStay = (src.kosai || []).filter(k => !kDates.has(k.date));
    const dst = { id: id, name: name, kind: src.kind, start: src.start, end: src.end, dest: src.dest, purpose: src.purpose, person: src.person, dept: src.dept,
      hasKosai: !!kosaiMove.length || move.some(it => it.category === '交際費'), items: move, kosai: kosaiMove, files: files, status: '', sheetOverride: {}, splitFrom: src.id, updated: new Date().toISOString() };
    fo.createFile('trip.json', JSON.stringify(dst), MimeType.PLAIN_TEXT);
    src.items = stay; src.kosai = kosaiStay; src.files = (src.files || []).filter(f => !moveF.has(f.fid) || stayF.has(f.fid));
    src.sheetOverride = {};   // 明細變了，手動改過的表不再適用 → 回到自動
    src.updated = new Date().toISOString(); writeTrip_(src);
    return { ok: true, trip: src, newId: id, newName: name, moved: move.length, movedFiles: files.length };
  } finally { lock.releaseLock(); }
}
function deleteTrips_(p) {
  const n = (p.ids || []).filter(id => { try { tripFolder_(id).setTrashed(true); return true; } catch (e) { return false; } }).length;
  return { ok: true, deleted: n };
}

function readDoc_(b64, mime, kind) {
  const keys = geminiKeys_();
  if (!keys.length) throw new Error('未設定 GEMINI_API_KEY');
  const allSub = Object.keys(SUBCATS).map(c => c + ': ' + SUBCATS[c].join(' / ')).join('\n');
  const prompt =
`你是日本公司的經費報銷助手。讀取這份文件（${kind === 'overseas' ? '國外' : '國內'}出差），只回傳 JSON：
{
 "doc_type": "receipt|ic_record|route_search|trip_form|hotel_flight_request|flight_ticket|hotel|fx_table|other",
 "issue_date": "YYYY-MM-DD 收據／發票的開立日（領収日、發票日期、Invoice Date）；沒印就 null",
 "date": "YYYY-MM-DD 使用日/乘車日/入住日",
 "date_end": "YYYY-MM-DD 退房日等，沒有就同 date",
 "time": "HH:MM 收據／刷卡單上的時間（24 小時制）；計程車乘車證明有上車(Start)／下車(End) 時，填上車時間；沒有填 null",
 "receipt_no": "收據上的序號／No.／領収書番号／發票號碼（原樣抄下），沒有填 null",
 "vendor": "店名或公司",
 "amount": 數字(含稅總額, 原幣),
 "amount_jpy": 數字或 null（單據上另外印有日圓金額時一定要填：例如海外刷卡單印「外幣金額 JPY: 78,922.00」「Transaction Currency: JPY」、DCC、信用卡明細的日圓請款額。照片裡有好幾張單據時，也要看每一張；沒有就 null）,
 "currency": "JPY 或其他 ISO 代碼",
 "fx_rate": 數字或 null（單據上有印匯率時：1 單位外幣＝幾日圓，例如刷卡單的 Exchange Rate；沒有就 null）,
 "t_number": "日本的適格請求書登録番号（T 開頭＋13 碼數字），沒有就空字串",
 "invoice_no": "台灣統一發票／電子發票號碼（2 個英文字母＋8 碼數字，例如 HU-61104976，照原樣含連字號）；其他國家的收據號碼也可；沒有填 null",
 "from": "出發站/地點", "to": "到達站/地點",
 "distance_km": 數字或 null（Yahoo 路線情報等會寫 km；ICAO 計算結果的飛行距離）,
 "co2_kg": 數字或 null（ICAO Carbon Emissions Calculator 的每位旅客 CO2 排放 kg）,
 "category": "交通費|宿泊費|交際費|日当|その他",
 "subcategory": "必須從下列清單擇一",
 "description": "内訳，日文，例：博多駅→広島駅",
 "people": 數字或 null（餐飲人數）,
 "fx_rates": {"TWD": 4.84, "USD": 155.12} 或 null（只有匯率表才填：みずほ銀行 公示仲値表 等，各幣別 TTM「1 單位外幣＝幾日圓」，標 (100) 的幣別要除以 100；date 填匯率表的日期）,
 "local_taxes": [{"name": "宿泊税 或 入湯税", "amount": 數字}]（日本住宿收據上另外列出的宿泊税・入湯税，金額已含在 amount 裡；沒有就 []）,
 "box": [ymin, xmin, ymax, xmax]（0～1000，文件／收據本體在圖片中的範圍；去掉桌面、手指、手機狀態列等多餘部分；PDF 檔填 null）,
 "rotate": 0 | 90 | 180 | 270（圖片要順時針轉幾度文字才會正）,
 "is_photo": true/false（用相機拍的紙本＝true；螢幕截圖或 PDF＝false）
}
細目清單：
${allSub}
規則：
- 收據上沒有 T 登録番号的日本國內計程車/其他 → 依日期選「インボイス非対応2026/09以前」或「2026/10後」。
- Agoda/Trip.com 等海外訂房網的日本住宿 → 海外予約サイト(インボイス非対応)；國外飯店 → 海外ホテル；直接向日本飯店或樂天・Jalan 等國內網站訂、收據有 T 番号 → 国内予約サイト。
- 日本住宿收據：amount 填含宿泊税・入湯税的總額，宿泊税／入湯税另外列在 local_taxes（App 會拆成「宿泊税」細目的另一筆）。
- 國際線機票 → 飛行機(国際便)。國外當地交通用 (海外) 細目。
- 在台灣（國外）的交通、消費都沒有日本消費稅：計程車・Uber（看消費地點，在台灣叫的 Uber 也一樣）→ タクシー(海外)、國際線機票 → 飛行機(国際便)、餐飲交際 → 交際費(無税額)、其他 → その他(無税額)。
- みずほ銀行「FOREIGN EXCHANGE QUOTATIONS／公示仲値」等匯率表 → doc_type=fx_table、category=その他、amount=null，fx_rates 填表上各幣別的 TTM（含「参考相場」的 TWD 等），date 填表上的日期。
- 104 系統出差申請單 → doc_type=trip_form；BPM 海外機票飯店需求單 → hotel_flight_request。
- 在日本叫的 Uber → category=交通費、subcategory 依搭乘日：2026/09 以前 タクシー(インボイス非対応2026/09以前)、2026/10 以後 タクシー(インボイス非対応2026/10後)，vendor 填 Uber，distance_km 填收據上的公里數。
- PASMO/Suica 等 IC 卡扣款畫面 → ic_record、category=交通費、subcategory 從清單選（電車／地下鉄／バス，不要自己造詞），from/to 填畫面上的乘車站、下車站；Yahoo!路線情報、Google 地圖等路線／地圖截圖 → route_search（填 from/to/distance_km/amount）。
- route_search 的 subcategory：Yahoo!路線（電車・地下鐵・新幹線，有運賃）填對應的鐵道細目（地下鉄／電車／新幹線…）；Google 地圖開車路線（沒有運賃）填 タクシー 系列。
- ICAO Carbon Emissions Calculator（icec.icao.int）的計算結果截圖 → doc_type=route_search、category=交通費、subcategory=飛行機(国際便)，from/to 填 Summary 最上面的出發／到達機場（例：FUK、TPE），distance_km 填整趟距離（Round Trip＝各段 Distance 加總，例如 1,300 KM×2＝2600），co2_kg 填 Summary 的「Total passengers’ CO₂/journey」（整趟，不是每段 per leg），description 寫「ICAO 燃油計算 FUK⇄TPE 來回」之類，amount=null。截圖或列印成 PDF 都一樣。
- route_search 的 date：填頁面上的「出發日／乘車日」。頁首或頁尾的列印日期、網址列時間不是乘車日；看不出乘車日就填 null。
- 讀不到的欄位填 null，不要猜。`;
  const body = {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: b64 } }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0, thinkingConfig: { thinkingLevel: 'low' } }
  };
  const send = (key, m) => UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent',
    { method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key }, payload: JSON.stringify(body), muteHttpExceptions: true });
  // 金鑰 × 型號輪流用：免費額度是「每個 Google 專案、每個型號」各自算。某組今天用完就記下來，換下一組，不重試浪費
  const cache = CacheService.getScriptCache();
  const out = quotaOut_(), until = Date.now() + 50000;
  let res = null, lastErr = '', tried = 0;
  outer:
  for (const key of keys) {
    const kid = key.slice(-6);
    const pool = [cache.get('gemini_model') || GEMINI_MODEL].concat(listModels_(key)).filter((m, i, arr) => m && arr.indexOf(m) === i && out.indexOf(kid + ':' + m) < 0).slice(0, 6);
    for (const model of pool) {
      if (Date.now() > until) break outer;
      tried++; countUse_();
      res = send(key, model);
      if (res.getResponseCode() === 400 && /thinking/i.test(res.getContentText())) { delete body.generationConfig.thinkingConfig; res = send(key, model); }
      const c = res.getResponseCode(), t = res.getContentText();
      if (c === 200) { cache.put('gemini_model', model, 21600); break outer; }
      lastErr = c + '：' + t.slice(0, 160);
      if (c === 404) continue;                                                           // 下架的型號
      if (c === 429 && /PerDay|per day/i.test(t)) { markQuotaOut_(kid + ':' + model); continue; }   // 這組今天用完 → 換下一組
      if (c === 429 || c === 503 || c === 500) {                                         // 一分鐘太多／太忙 → 等一下再試同一組一次
        const d = +((t.match(/"retryDelay":\s*"(\d+)/) || [])[1] || 0), wait = Math.min(30, Math.max(d, 5)) * 1000;
        if (Date.now() + wait > until) continue;
        Utilities.sleep(wait); countUse_();
        res = send(key, model); if (res.getResponseCode() === 200) { cache.put('gemini_model', model, 21600); break outer; }
        if (res.getResponseCode() === 429 && /PerDay|per day/i.test(res.getContentText())) markQuotaOut_(kid + ':' + model);
        continue;
      }
      if (c === 400 || c === 403) continue outer;                                        // 這把金鑰有問題 → 換下一把
    }
  }
  if (!res || res.getResponseCode() !== 200) {
    const c = res ? res.getResponseCode() : 0;
    if (!tried) throw new Error('Gemini 今天所有金鑰×型號的免費額度都用完了（台灣時間下午 4 點重置）。可以再加一把「不同 Google 帳號」建立的金鑰（GEMINI_API_KEY2）');
    if (c === 429) throw new Error('Gemini 免費額度暫時不夠（' + keys.length + ' 把金鑰都試過），稍後會自動再讀');
    throw new Error(([500, 503].indexOf(c) >= 0 ? 'Gemini 目前太忙，稍後會自動再讀' : 'Gemini ' + lastErr));
  }
  const txt = JSON.parse(res.getContentText()).candidates[0].content.parts[0].text;
  const j = JSON.parse(txt);
  if (j.category && SUBCATS[j.category] && SUBCATS[j.category].indexOf(j.subcategory) < 0) j.subcategory = SUBCATS[j.category][0];
  j.jpyRead = 2; j.noRead = 1; j.invRead = 1;   // 這版有讀日圓實際金額（前端據此判斷要不要重讀舊檔）
  return j;
}

// 可用的 flash 系列，新到舊（同版本 flash 優先於 flash-lite）
function listModels_(key) {
  const c = CacheService.getScriptCache(), hit = c.get('gemini_models');
  if (hit) return JSON.parse(hit);
  const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return [];
  const names = (JSON.parse(r.getContentText()).models || [])
    .filter(m => (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0)
    .map(m => m.name.replace('models/', ''))
    .filter(n => /^gemini-[\d.]+-flash(-lite)?$/.test(n));
  const ver = n => parseFloat(n.split('-')[1]) || 0;
  names.sort((a, b) => (ver(b) - ver(a)) || (a.indexOf('lite') - b.indexOf('lite')));
  c.put('gemini_models', JSON.stringify(names), 21600);
  return names;
}
// 今天（太平洋時間，= 台灣下午 4 點換日）額度用完的型號
function geminiKeys_() {
  const pr = PropertiesService.getScriptProperties().getProperties(), out = [];
  // 名稱含 GEMINI 的屬性都算（GEMINI_API_KEY、GEMINI_API_KEY2…）；值裡面用什麼隔開都可以（, ，、; 換行 空白）
  Object.keys(pr).filter(k => /GEMINI/i.test(k) && !/USED|QUOTA|MODEL/i.test(k)).sort().forEach(k => {
    const v = String(pr[k]), m = v.match(/AIza[0-9A-Za-z_\-]{20,}/g) || v.split(/[\s,，、;；|]+/);
    m.forEach(x => { x = x.trim(); if (x && out.indexOf(x) < 0) out.push(x); });
  });
  return out;
}
// 今天呼叫 Gemini 幾次（給 App 顯示，看得出額度花在哪）
function countUse_() { const pr = PropertiesService.getScriptProperties(), k = 'GEMINI_USED_' + quotaDay_(); pr.setProperty(k, String((+pr.getProperty(k) || 0) + 1)); }
function usedToday_() { return +PropertiesService.getScriptProperties().getProperty('GEMINI_USED_' + quotaDay_()) || 0; }
function quotaDay_() { return Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyyMMdd'); }
function quotaOut_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('QUOTA_OUT_' + quotaDay_()) || '[]'); } catch (e) { return []; } }
function markQuotaOut_(m) {
  const pr = PropertiesService.getScriptProperties(), k = 'QUOTA_OUT_' + quotaDay_(), l = quotaOut_();
  if (l.indexOf(m) < 0) l.push(m);
  Object.keys(pr.getProperties()).forEach(x => { if (/^(QUOTA_OUT_|GEMINI_USED_)/.test(x) && x.slice(-8) !== quotaDay_()) pr.deleteProperty(x); });
  pr.setProperty(k, JSON.stringify(l));
}
function pickModel_(key, exclude) { return listModels_(key).filter(n => n !== exclude)[0] || null; }

/* ---------- 匯率（參考用，ECB 資料） ---------- */
// 匯率：台灣銀行公開牌告（即期買賣中間價）→ 換算成「1 外幣 = ? 日圓」。查不到再用 open.er-api.com
function rate_(p) {
  const from = String(p.from || '').toUpperCase();
  if (!from || from === 'JPY') return { ok: true, rate: 1, date: p.date || '', source: '' };
  const cache = CacheService.getScriptCache(), ck = 'rateM_' + from + '_' + (p.date || 'latest');
  const hit = cache.get(ck); if (hit) return JSON.parse(hit);
  let out = null;
  try { out = mizuhoRate_(from, p.date); } catch (e) {}
  if (!out) try { out = botRate_(from, p.date); } catch (e) {}
  if (!out) {
    const res = UrlFetchApp.fetch('https://open.er-api.com/v6/latest/' + encodeURIComponent(from), { muteHttpExceptions: true });
    if (res.getResponseCode() === 200) { const j = JSON.parse(res.getContentText()); if (j.rates && j.rates.JPY) out = { ok: true, rate: round_(j.rates.JPY), date: (j.time_last_update_utc || '').slice(5, 16), source: 'open.er-api.com（最新）' }; }
  }
  if (!out) return { ok: false, error: '匯率查詢失敗，請手動輸入' };
  cache.put(ck, JSON.stringify(out), 21600);
  return out;
}
function round_(x) { return Math.round(x * 10000) / 10000; }
// みずほ銀行 FOREIGN EXCHANGE QUOTATIONS（公示仲値表）：當月 m_quote.csv、之前的月份 quote.csv。
// 找「該日或之前最近一個營業日」的 TTM；(100) 單位的幣別（IDR、KRW…）自動除以 100。
function mizuhoRate_(cur, date) {
  const tz = 'Asia/Tokyo', d = date ? new Date(date + 'T12:00:00+09:00') : new Date();
  const cur0 = Utilities.formatDate(new Date(), tz, 'yyyyMM'), ym = Utilities.formatDate(d, tz, 'yyyyMM');
  const urls = ym === cur0 ? ['https://www.mizuhobank.co.jp/market/csv/m_quote.csv', 'https://www.mizuhobank.co.jp/market/csv/quote.csv']
                           : ['https://www.mizuhobank.co.jp/market/csv/quote.csv', 'https://www.mizuhobank.co.jp/market/csv/m_quote.csv'];
  const target = Utilities.formatDate(d, tz, 'yyyyMMdd');
  for (const url of urls) {
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) continue;
    const rows = res.getContentText('Shift_JIS').split(/\r?\n/).map(l => l.split(','));
    const hi = rows.findIndex(r => r.some(c => /^\s*USD/.test(c))); if (hi < 0) continue;
    const head = rows[hi], col = head.findIndex(c => c.trim().toUpperCase().indexOf(cur) === 0); if (col < 0) continue;
    const unit = /100/.test(head[col] + (rows[hi + 1] ? rows[hi + 1][col] : '')) ? 100 : 1;
    let best = null;
    rows.forEach(r => {
      const m = String(r[0] || '').match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/); if (!m) return;
      const k = m[1] + ('0' + m[2]).slice(-2) + ('0' + m[3]).slice(-2), v = parseFloat(r[col]);
      if (k <= target && isFinite(v) && v > 0 && (!best || k > best.k)) best = { k: k, v: v };
    });
    if (best) return { ok: true, rate: round_(best.v / unit), date: best.k.slice(0, 4) + '/' + best.k.slice(4, 6) + '/' + best.k.slice(6), source: 'みずほ銀行 公示仲値(TTM)' };
  }
  return null;
}
// みずほ 公示仲値表 PDF（台幣等「参考相場」只在 PDF 裡，CSV 沒有）：該日沒有就往前找營業日
function mizuhoPdf_(p) {
  const tz = 'Asia/Tokyo'; let d = p.date ? new Date(p.date + 'T12:00:00+09:00') : new Date();
  for (let i = 0; i < 10; i++) {
    const ymd = Utilities.formatDate(d, tz, 'yyMMdd');
    const res = UrlFetchApp.fetch('https://www.mizuhobank.co.jp/market/historical/backnumber_b/pdf/fx-quotation' + ymd + '.pdf', { muteHttpExceptions: true });
    if (res.getResponseCode() === 200) { const b = res.getBlob(); if (/pdf/i.test(b.getContentType()) || b.getBytes().length > 20000) return { ok: true, data: Utilities.base64Encode(b.getBytes()), date: Utilities.formatDate(d, tz, 'yyyy/MM/dd') }; }
    d = new Date(d.getTime() - 864e5);
  }
  throw new Error('找不到みずほ 公示仲値表 PDF');
}
function botRate_(from, date) {
  // 遇到假日往前找，最多 7 天
  let d = date ? new Date(date + 'T12:00:00+08:00') : new Date();
  for (let i = 0; i < 7; i++, d = new Date(d.getTime() - 864e5)) {
    const ds = Utilities.formatDate(d, 'Asia/Taipei', 'yyyy-MM-dd');
    const res = UrlFetchApp.fetch('https://rate.bot.com.tw/xrt/flcsv/0/' + ds, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) continue;
    const rows = Utilities.parseCsv(res.getContentText('UTF-8'));
    const mid = cur => {
      const r = rows.find(x => (x[0] || '').trim() === cur); if (!r) return null;
      const b = r.indexOf('本行買入'), s = r.indexOf('本行賣出');
      const buy = parseFloat(r[b + 2]), sell = parseFloat(r[s + 2]);   // 即期
      return buy > 0 && sell > 0 ? (buy + sell) / 2 : null;
    };
    const jpy = mid('JPY'), x = from === 'TWD' ? 1 : mid(from);
    if (jpy && x) return { ok: true, rate: round_(x / jpy), date: ds, source: '台灣銀行 即期中間價' };
  }
  return null;
}

/* ---------- 輸出：出張旅費明細表 ---------- */
function exportMeisai_(id) { const b = sheetFor_(id, 'meisai'); return exportXlsx_(b.file, b.name); }
/* ---------- 手動修改版本：線上編輯 Google 試算表，或上傳改好的 Excel；之後輸出都用這份 ---------- */
const SHEET_KIND = { meisai: { build: id => buildMeisai_(id), label: '出張旅費明細表' }, kosai: { build: id => buildKosai_(id), label: '交際費内訳書' } };
function overrideFile_(trip, kind) {
  const fid = (trip.sheetOverride || {})[kind]; if (!fid) return null;
  try { const f = DriveApp.getFileById(fid); return f.isTrashed() ? null : f; } catch (e) { return null; }
}
function sheetFor_(id, kind) {
  const trip = loadTrip_(id), f = overrideFile_(trip, kind);
  if (f) return { file: f, name: SHEET_KIND[kind].label + '_' + trip.name, manual: true };
  return SHEET_KIND[kind].build(id);
}
function setOverride_(id, kind, fid) {
  const lock = LockService.getScriptLock(); lock.waitLock(28000);
  try { const t = loadTrip_(id); t.sheetOverride = t.sheetOverride || {}; if (fid) t.sheetOverride[kind] = fid; else delete t.sheetOverride[kind]; writeTrip_(t); return t; }
  finally { lock.releaseLock(); }
}
function editSheet_(p) {
  if (!SHEET_KIND[p.kind]) throw new Error('bad kind');
  const trip = loadTrip_(p.id); let f = overrideFile_(trip, p.kind);
  if (!f) { const b = SHEET_KIND[p.kind].build(p.id); f = b.file; f.setName(b.name + '（手動修改）'); setOverride_(p.id, p.kind, f.getId()); }
  return { ok: true, url: 'https://docs.google.com/spreadsheets/d/' + f.getId() + '/edit', sheetOverride: loadTrip_(p.id).sheetOverride };
}
function uploadSheet_(p) {
  if (!SHEET_KIND[p.kind]) throw new Error('bad kind');
  const trip = loadTrip_(p.id), folder = tripFolder_(p.id), name = SHEET_KIND[p.kind].label + '_' + trip.name + '（手動修改）';
  const xl = folder.createFile(Utilities.newBlob(Utilities.base64Decode(p.data), MimeType.MICROSOFT_EXCEL, name + '.xlsx'));
  const conv = Drive.Files.copy({ name: name, mimeType: MimeType.GOOGLE_SHEETS, parents: [folder.getId()] }, xl.getId());
  const old = overrideFile_(trip, p.kind); if (old && old.getId() !== conv.id) old.setTrashed(true);
  const t = setOverride_(p.id, p.kind, conv.id);
  return { ok: true, url: 'https://docs.google.com/spreadsheets/d/' + conv.id + '/edit', sheetOverride: t.sheetOverride };
}
function resetSheet_(p) {
  const t = setOverride_(p.id, p.kind, null);
  return { ok: true, sheetOverride: t.sheetOverride || {} };
}

// 明細表轉成 PDF（給「提交用 PDF」的第一頁）
function exportMeisaiPdf_(id) {
  const b = sheetFor_(id, 'meisai');
  const ss = SpreadsheetApp.openById(b.file.getId());
  const gid = ss.getSheets()[0].getSheetId();
  const url = 'https://docs.google.com/spreadsheets/d/' + b.file.getId() + '/export?format=pdf&size=A4&portrait=false&fitw=true'
    + '&gridlines=false&printtitle=false&sheetnames=false&pagenum=UNDEFINED&fzr=false&gid=' + gid
    + '&r1=0&c1=0&r2=28&c2=15&top_margin=0.4&bottom_margin=0.4&left_margin=0.4&right_margin=0.4';
  const blob = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }).getBlob();
  return { ok: true, data: Utilities.base64Encode(blob.getBytes()) };
}

// 讀原檔（只限這趟出差裡的檔案）
function getFile_(p) {
  const trip = loadTrip_(p.id);
  if (!(trip.files || []).some(f => f.fid === p.fid)) throw new Error('檔案不屬於這個案件');
  const file = DriveApp.getFileById(p.fid), mime = file.getMimeType() || '';
  if (p.small && /^image\//.test(mime) && file.getSize() > 900000) {
    const t = driveThumb_(p.fid, 2200); if (t) return { ok: true, data: Utilities.base64Encode(t.getBytes()), mime: 'image/jpeg' };
  }
  const blob = file.getBlob();
  if (/hei[cf]/i.test(blob.getContentType() + (blob.getName() || ''))) {
    const t = driveThumb_(p.fid, 2200); if (t) return { ok: true, data: Utilities.base64Encode(t.getBytes()), mime: 'image/jpeg' };
  }
  return { ok: true, data: Utilities.base64Encode(blob.getBytes()), mime: blob.getContentType() };
}

// Google Drive 產生的縮圖（HEIC / PDF 也有）
function driveThumb_(fid, w) {
  const f = Drive.Files.get(fid, { fields: 'thumbnailLink' });
  if (!f.thumbnailLink) return null;
  const url = f.thumbnailLink.replace(/=s\d+$/, '') + '=s' + w;
  const res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  return res.getResponseCode() === 200 ? res.getBlob() : null;
}
function thumb_(p) {
  const trip = loadTrip_(p.id);
  const rec = (trip.files || []).find(f => f.fid === p.fid);
  if (!rec) throw new Error('檔案不屬於這個案件');
  const w = Math.min(+p.w || 320, 1600);
  const t = driveThumb_(p.fid, w);
  if (!t) return { ok: true, data: '' };
  const data = 'data:image/jpeg;base64,' + Utilities.base64Encode(t.getBytes());
  if (w <= 400 && !rec.thumb && data.length < 60000) {      // 小縮圖存起來，下次不用再抓
    const lock = LockService.getScriptLock(); lock.waitLock(28000);
    try { const t2 = loadTrip_(p.id); const r2 = t2.files.find(f => f.fid === p.fid); if (r2) { r2.thumb = data; writeTrip_(t2); } } finally { lock.releaseLock(); }
  }
  return { ok: true, data: data };
}

// 存提交用 PDF 到出差資料夾
function savePdf_(p) {
  const folder = tripFolder_(p.id);
  const old = folder.getFilesByName(p.name); while (old.hasNext()) old.next().setTrashed(true);
  const f = folder.createFile(Utilities.newBlob(Utilities.base64Decode(p.data), 'application/pdf', p.name));
  return { ok: true, url: f.getUrl() };
}

// 大 PDF 分段上傳（一次傳太大手機會斷線）：每段先存成暫存檔，最後一段到了再合併
function savePdfPart_(p) {
  const folder = tripFolder_(p.id), tag = '.part_' + p.key + '_';
  folder.createFile(Utilities.newBlob(Utilities.base64Decode(p.data), 'application/octet-stream', tag + ('000' + p.idx).slice(-3)));
  if (+p.idx < +p.total - 1) return { ok: true, part: +p.idx };
  const parts = [], it = folder.searchFiles("title contains '" + tag + "'");
  while (it.hasNext()) parts.push(it.next());
  if (parts.length < +p.total) throw new Error('分段不齊（' + parts.length + '/' + p.total + '），請重存');
  parts.sort((a, b) => a.getName().localeCompare(b.getName()));
  let bytes = []; parts.forEach(f => { bytes = bytes.concat(f.getBlob().getBytes()); });
  const old = folder.getFilesByName(p.name); while (old.hasNext()) old.next().setTrashed(true);
  const f = folder.createFile(Utilities.newBlob(bytes, 'application/pdf', p.name));
  parts.forEach(x => x.setTrashed(true));
  return { ok: true, url: f.getUrl() };
}
function buildMeisai_(id) {
  const trip = loadTrip_(id);
  const tpl = PropertiesService.getScriptProperties().getProperty('TPL_MEISAI_ID');
  if (!tpl) throw new Error('沒有明細表範本，請重新執行 setup()');
  const items = (trip.items || []).filter(i => !i.kosaiOnly);
  const max = MEISAI_LAST_ROW - MEISAI_FIRST_ROW + 1;
  if (items.length > max) throw new Error('明細超過 ' + max + ' 列，請合併或分兩張');
  const name = '出張旅費明細表_' + trip.name;
  const old = tripFolder_(id).getFilesByName(name); while (old.hasNext()) old.next().setTrashed(true);   // 舊的試算表版本丟垃圾桶
  const copy = DriveApp.getFileById(tpl).makeCopy(name, tripFolder_(id));
  const ss = SpreadsheetApp.openById(copy.getId());
  ss.setSpreadsheetTimeZone(Session.getScriptTimeZone());
  const sh = ss.getSheets()[0];
  const sample = ss.getSheetByName('出張旅費明細表 出差報銷明細表 (見本)');
  if (sample) ss.deleteSheet(sample);
  sh.getRange('A10:A10').clearContent();
  sh.getRange('C5').setValue(trip.person || '');
  sh.getRange('G5').setValue(trip.dept || '');
  sh.getRange('C6').setValue(fmt_(trip.start) + '-' + fmt_(trip.end));
  sh.getRange('G6').setValue(trip.dest || '');
  sh.getRange('J6').setValue(trip.purpose || '');
  // 清空範例列
  sh.getRange('B' + MEISAI_FIRST_ROW + ':I' + MEISAI_LAST_ROW).clearContent();
  sh.getRange('L' + MEISAI_FIRST_ROW + ':O' + MEISAI_LAST_ROW).clearContent(); // O=端数差額，需要時手動調整
  items.forEach((it, i) => {
    const r = MEISAI_FIRST_ROW + i;
    sh.getRange('B' + r).setValue(i + 1);
    sh.getRange('C' + r).setValue(it.category);
    // 範本的下拉選單沒有的細目（例如 交際費(無税額)）→ 拿掉這格的資料驗證再寫，稅率查不到＝0%
    if (SUBCATS_TPL_.indexOf(it.subcategory) < 0) sh.getRange('D' + r).clearDataValidations();
    sh.getRange('D' + r).setValue(it.subcategory);
    if (it.date) sh.getRange('F' + r).setValue(toDate_(it.date)).setNumberFormat('m/d');
    if (it.dateEnd || it.date) sh.getRange('G' + r).setValue(toDate_(it.dateEnd || it.date)).setNumberFormat('m/d');
    sh.getRange('H' + r).setValue(it.desc || '');
    // 用日圓刷卡（單據上有實際日圓金額）→ 報表當日圓、匯率留空；其他外幣填 現地通貨＋みずほ匯率＋原幣金額，日圓欄＝換算後金額
    const foreign = it.currency && it.currency !== 'JPY' && !(Number(it.jpyFixed) > 0);
    if (Number(it.jpyFixed) > 0 && it.currency && it.currency !== 'JPY') {
      sh.getRange('I' + r).setValue(Math.round(Number(it.jpyFixed)));
    } else if (foreign) {
      sh.getRange('L' + r).setValue(it.currency);          // 現地通貨
      sh.getRange('N' + r).setValue(Number(it.amount) || 0); // 支払額（原幣）
      if (Number(it.rate) > 0) {                             // みずほ銀行 公示仲値 → 換算成日圓請款
        sh.getRange('M' + r).setValue(Number(it.rate));
        sh.getRange('I' + r).setValue(Math.round((Number(it.amount) || 0) * Number(it.rate)));
      }
    } else {
      sh.getRange('I' + r).setValue(Number(it.amount) || 0);
    }
    // 公式補齊（範本最後一列缺 J/K）
    sh.getRange('J' + r).setFormula('=I' + r + '-K' + r);
    sh.getRange('K' + r).setFormula('=Q' + r + '+IF(O' + r + '="",0,O' + r + ')');
  });
  SpreadsheetApp.flush();
  return { file: copy, name: name };
}

/* ---------- 輸出：交際費内訳書（勾選有交際才用） ---------- */
function exportKosai_(id) { const b = sheetFor_(id, 'kosai'); return exportXlsx_(b.file, b.name); }
// 交際費内訳書轉 PDF（放進提交用 PDF）
function exportKosaiPdf_(id) {
  const b = sheetFor_(id, 'kosai');
  const gid = SpreadsheetApp.openById(b.file.getId()).getSheets()[0].getSheetId();
  const url = 'https://docs.google.com/spreadsheets/d/' + b.file.getId() + '/export?format=pdf&size=A4&portrait=false&fitw=true'
    + '&gridlines=false&printtitle=false&sheetnames=false&pagenum=UNDEFINED&fzr=false&gid=' + gid
    + '&top_margin=0.4&bottom_margin=0.4&left_margin=0.4&right_margin=0.4';
  const blob = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }).getBlob();
  return { ok: true, data: Utilities.base64Encode(blob.getBytes()) };
}
function buildKosai_(id) {
  const trip = loadTrip_(id);
  const tpl = PropertiesService.getScriptProperties().getProperty('TPL_KOSAI_ID');
  if (!tpl) throw new Error('沒有交際費範本，請重新執行 setup()');
  const rows = (trip.kosai || []);
  if (!rows.length) throw new Error('沒有交際明細');
  if (rows.length > KOSAI_LAST_ROW - KOSAI_FIRST_ROW + 1) throw new Error('交際明細超過 4 筆，請分張');
  const name = '交際費内訳書_' + trip.name;
  const old = tripFolder_(id).getFilesByName(name); while (old.hasNext()) old.next().setTrashed(true);
  const copy = DriveApp.getFileById(tpl).makeCopy(name, tripFolder_(id));
  const ss = SpreadsheetApp.openById(copy.getId());
  ss.setSpreadsheetTimeZone(Session.getScriptTimeZone());
  const sh = ss.getSheets()[0];
  sh.getRange('A2').setValue('部    門：' + (trip.dept || ''));
  sh.getRange('D2').setValue('申請者：' + (trip.person || ''));
  sh.getRange('L12').setValue(trip.person || '');
  sh.getRange('A' + KOSAI_FIRST_ROW + ':I' + KOSAI_LAST_ROW).clearContent();
  sh.getRange('K' + KOSAI_FIRST_ROW + ':M' + KOSAI_LAST_ROW).clearContent();
  rows.forEach((k, i) => {
    const r = KOSAI_FIRST_ROW + i;
    sh.getRange('A' + r + ':I' + r).setValues([[k.project || '', (k.date || '').replace(/-/g, '.'), k.place || '', k.guests || '',
      k.members || '', Number(k.total) || '', Number(k.amount) || 0, Number(k.hotel) || '', Number(k.transport) || '']]);
    sh.getRange('J' + r).setFormula('=SUM(G' + r + ':I' + r + ')');
    sh.getRange('K' + r + ':M' + r).setValues([[zhJa_(k.reason || ''), k.tnum || '', k.appNo || '']]);
    sh.getRange('K' + r).setWrap(true);
  });
  SpreadsheetApp.flush();
  return { file: copy, name: name };
}

// 使用說明：中文＋日文兩行（台灣本社和日本都看得懂）。翻譯結果記在快取，同一句不重翻
function zhJa_(t) {
  t = String(t || '').trim(); if (!t) return '';
  const hasKana = /[぀-ヿ]/.test(t), hasZh = /[們這個與為對說後時還們費]/.test(t);
  if (t.indexOf('\n') >= 0 && hasKana) return t;                      // 已經是兩行中日文
  const ck = 'zhja_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, t, Utilities.Charset.UTF_8));
  const cache = CacheService.getScriptCache(), hit = cache.get(ck); if (hit) return hit;
  try {
    const prompt = '下面是公司交際費的「使用說明」。請翻成兩種語言，只回傳 JSON {"zh":"繁體中文","ja":"日本語（ビジネス文書、簡潔に）"}。人名、公司名照原文。\n\n' + t;
    const body = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } };
    for (const key of geminiKeys_()) {
      const model = cache.get('gemini_model') || GEMINI_MODEL;
      const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
        { method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key }, payload: JSON.stringify(body), muteHttpExceptions: true });
      if (res.getResponseCode() !== 200) continue;
      countUse_();
      const j = JSON.parse(JSON.parse(res.getContentText()).candidates[0].content.parts[0].text);
      const out = [j.zh || (hasKana ? '' : t), j.ja || ''].filter(Boolean).join('\n');
      if (out) { cache.put(ck, out, 21600); return out; }
    }
  } catch (e) {}
  return t;   // 翻不出來就照原文
}
function exportXlsx_(sheetFile, name) {
  const url = 'https://docs.google.com/spreadsheets/d/' + sheetFile.getId() + '/export?format=xlsx';
  const blob = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }).getBlob().setName(name + '.xlsx');
  const saved = sheetFile.getParents().next().createFile(blob);
  return { ok: true, name: name + '.xlsx', data: Utilities.base64Encode(blob.getBytes()), driveUrl: saved.getUrl(), sheetUrl: sheetFile.getUrl() };
}

function fmt_(s) { return s ? s.replace(/-/g, '/') : ''; }
// 中午 12 點：試算表和程式的時區不同時（例如台北 vs 東京），日期也不會往前跳一天
function toDate_(s) { const p = String(s).split('-'); return new Date(+p[0], +p[1] - 1, +p[2], 12, 0, 0); }
