// まち歩き調査：写真・音声を Google ドライブに受け取る Apps Script
// 「ウェブアプリ」として公開する（次のユーザーとして実行：自分、アクセスできるユーザー：全員）。
// 当日コードを Supabase の survey_code_day で確かめ、受付中の調査日と同じ id のものだけ保存する。
// 保存先はマイドライブの「横川まち歩き調査（送られたデータ）」フォルダ。共有はしない。

var SUPABASE_URL = 'https://bmrsipwxddtnaxwenvyb.supabase.co';
var SUPABASE_KEY = 'sb_publishable_uMIoIyuRZSIvDiqACb8Tnw_-B3kYEef';
var ROOT_NAME = '横川まち歩き調査（送られたデータ）';
var MAX_BATCH = 40 * 1024 * 1024;

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function doGet() {
  return out_({ ok: true, service: 'ysm-survey-upload-gas', folder: ROOT_NAME, root: !!rootFolder_() });
}

// 当日コード → 受付中の調査日の id（なければ null）。5分おぼえておく
function dayOfCode_(code) {
  if (!/^[A-Z0-9]{6,12}$/.test(code)) return null;
  var cache = CacheService.getScriptCache(), hit = cache.get('code:' + code);
  if (hit !== null) return hit || null;
  var res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/survey_code_day', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify({ p_code: code })
  });
  var day = null;
  if (res.getResponseCode() === 200) { try { var v = JSON.parse(res.getContentText()); if (typeof v === 'string') day = v; } catch (e) {} }
  cache.put('code:' + code, day || '', 300);
  return day;
}

function rootFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('rootId');
  if (id) { try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  var f2 = DriveApp.createFolder(ROOT_NAME);
  f2.setDescription('まち歩き調査の写真・音声。survey.html の送信ボタンから届く。共有しないこと。');
  props.setProperty('rootId', f2.getId());
  return f2;
}

// a/b/c のフォルダを探すか作る（同時に作らないようにロックする）
function folderOf_(parts) {
  var cache = CacheService.getScriptCache(), key = 'dir:' + parts.join('/'), hit = cache.get(key);
  if (hit) { try { return DriveApp.getFolderById(hit); } catch (e) {} }
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var f = rootFolder_();
    for (var i = 0; i < parts.length; i++) {
      var it = f.getFoldersByName(parts[i]);
      f = it.hasNext() ? it.next() : f.createFolder(parts[i]);
    }
    cache.put(key, f.getId(), 21600);
    return f;
  } finally { lock.releaseLock(); }
}

// 送られてくる形（Content-Type: text/plain の JSON）
// { code, day, team, device, files: [ { path: "photos/000001_….jpg" | "audio/…" | "manifest.json", type, b64 } ] }
function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    if (e.postData.contents.length > MAX_BATCH) return out_({ ok: false, error: 'size' });
    var code = String(body.code || '').trim().toUpperCase();
    var day = String(body.day || ''), team = String(body.team || ''), device = String(body.device || '');
    if (!/^[0-9a-f-]{36}$/.test(day) || !/^[A-Z0-9]{5,10}$/.test(team) || !/^[a-z0-9]{4,40}$/.test(device)) return out_({ ok: false, error: 'path' });
    if (dayOfCode_(code) !== day) return out_({ ok: false, error: 'code' });
    var saved = [], bad = [];
    var files = body.files || [];
    for (var i = 0; i < files.length; i++) {
      var x = files[i], p = String(x.path || ''), type = String(x.type || '');
      var m = p.match(/^(?:(photos|audio)\/([A-Za-z0-9_.-]{1,80})|(manifest\.json))$/);
      if (!m || !/^(image\/jpeg|audio\/|application\/json)/.test(type)) { bad.push(p); continue; }
      var sub = m[1] ? [day, team, device, m[1]] : [day, team, device];
      var name = m[2] || m[3];
      var dir = folderOf_(sub);
      var old = dir.getFilesByName(name);
      if (m[3]) { while (old.hasNext()) old.next().setTrashed(true); }
      else if (old.hasNext()) { saved.push(p); continue; } // 2回目は保存しない
      var blob = Utilities.newBlob(Utilities.base64Decode(x.b64), type.split(';')[0], name);
      dir.createFile(blob);
      saved.push(p);
    }
    return out_({ ok: bad.length === 0, saved: saved, bad: bad });
  } catch (err) {
    return out_({ ok: false, error: 'server', detail: String(err && err.message || err).slice(0, 200) });
  }
}

// 初めに一度、エディタで「実行」して許可するための関数（フォルダを作るだけ）
function setup() {
  var f = rootFolder_();
  Logger.log('保存先: ' + f.getName() + ' ' + f.getUrl());
}
