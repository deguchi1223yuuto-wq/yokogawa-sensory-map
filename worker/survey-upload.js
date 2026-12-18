// まち歩き調査：写真・音声を Cloudflare R2 に受け取る小さな Worker
// 当日コード（X-Survey-Code）を Supabase の survey_code_day で確かめ、受付中のコードを持つ人だけ送れる。
//
// Cloudflare の画面で設定するもの（手順書を参照）
//   R2 バケットの結び付け（Bindings）：変数名 SURVEY
//   変数（Variables）は設定しなくてよい（下の DEFAULTS が入っている）。変えたいときだけ SUPABASE_URL、SUPABASE_KEY、ALLOW_ORIGIN を設定する
//
// 送る住所：PUT https://<worker>/u/<調査日のid>/<チームのコード>/<端末の番号>/<photos|audio>/<ファイル名>  または …/manifest.json
const MAX_BYTES = 30 * 1024 * 1024;
// 変数を設定しなくても動くように、この感覚マップの値を初めから入れておく（公開してよい値だけ）
const DEFAULTS = {
  SUPABASE_URL: 'https://bmrsipwxddtnaxwenvyb.supabase.co',
  SUPABASE_KEY: 'sb_publishable_uMIoIyuRZSIvDiqACb8Tnw_-B3kYEef',
  ALLOW_ORIGIN: 'https://deguchi1223yuuto-wq.github.io'
};
const cfg = (env, k) => (env && env[k]) || DEFAULTS[k];
const okCache = new Map(); // コードの確認結果を5分おぼえておく

function cors(env, req) {
  const origin = req.headers.get('Origin') || '';
  const allow = cfg(env, 'ALLOW_ORIGIN').split(',').map(s => s.trim()).filter(Boolean);
  const o = allow.length === 0 ? '*' : (allow.includes(origin) ? origin : allow[0]);
  return { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Methods': 'PUT, OPTIONS, GET', 'Access-Control-Allow-Headers': 'Content-Type, X-Survey-Code', 'Access-Control-Max-Age': '86400', 'Vary': 'Origin' };
}
const json = (h, status, body) => new Response(JSON.stringify(body), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, h) });

// 当日コードから、受付中の調査日の id を引く（なければ null）
async function dayOfCode(env, code) {
  if (!/^[A-Z0-9]{6,12}$/.test(code)) return null;
  const hit = okCache.get(code);
  if (hit && Date.now() - hit.t < 300000) return hit.day;
  const res = await fetch(cfg(env, 'SUPABASE_URL').replace(/\/$/, '') + '/rest/v1/rpc/survey_code_day', {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg(env, 'SUPABASE_KEY'), Authorization: 'Bearer ' + cfg(env, 'SUPABASE_KEY') },
    body: JSON.stringify({ p_code: code })
  });
  const day = res.ok ? await res.json() : null;
  okCache.set(code, { t: Date.now(), day: typeof day === 'string' ? day : null });
  return typeof day === 'string' ? day : null;
}

export default {
  async fetch(req, env) {
    const h = cors(env, req), url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (req.method === 'GET' && url.pathname === '/') return json(h, 200, { ok: true, service: 'ysm-survey-upload', r2: !!env.SURVEY, supabase: !!cfg(env, 'SUPABASE_URL') });
    if (req.method !== 'PUT') return json(h, 405, { error: 'method' });
    const m = url.pathname.match(/^\/u\/([0-9a-f-]{36})\/([A-Z0-9]{5,10})\/([a-z0-9]{4,40})\/((?:photos|audio)\/[A-Za-z0-9_.-]{1,80}|manifest\.json)$/);
    if (!m) return json(h, 400, { error: 'path' });
    const code = (req.headers.get('X-Survey-Code') || '').trim().toUpperCase();
    if ((await dayOfCode(env, code)) !== m[1]) return json(h, 403, { error: 'code' }); // コードとちがう調査日には送れない
    const type = req.headers.get('Content-Type') || 'application/octet-stream';
    if (!/^(image\/jpeg|audio\/|application\/json)/.test(type)) return json(h, 415, { error: 'type' });
    const len = Number(req.headers.get('Content-Length') || 0);
    if (len > MAX_BYTES) return json(h, 413, { error: 'size' });
    const body = await req.arrayBuffer();
    if (body.byteLength === 0 || body.byteLength > MAX_BYTES) return json(h, 413, { error: 'size' });
    const key = m[1] + '/' + m[2] + '/' + m[3] + '/' + m[4];
    await env.SURVEY.put(key, body, { httpMetadata: { contentType: type }, customMetadata: { received: new Date().toISOString() } });
    return json(h, 200, { ok: true, key, bytes: body.byteLength });
  }
};
