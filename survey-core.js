// まち歩き調査モードの計算部分（画面なし。ブラウザでも node でも動く）
// 道の切り分け・チーム分け・歩いた道の判定・速さ・ポイント・写真と音の質の判定
(function (root) {
  'use strict';
  const R_EARTH = 6371008.8, rad = d => d * Math.PI / 180;

  // 仮の値。係の画面の「設定」で変えられ、調査日ごとに保存される
  const DEFAULTS = {
    photoEveryM: 5,          // 写真を撮る間隔（m）
    photoWidth: 1600,        // 写真の長い辺（px）
    photoQuality: 0.75,      // JPEG の画質
    orientation: 'portrait', // スマホの向き（portrait 縦 / landscape 横）
    speedMaxKmh: 7,          // これより速い区間は数えない
    gpsMaxAccM: 25,          // GPS の誤差がこれより大きい点は道の判定に使わない
    walkedWithinM: 12,       // 道からこの距離以内を通ったら「歩いた」
    pieceM: 10,              // 道を何 m ごとに区切って数えるか
    quietEveryMin: 5,        // 「20秒静かに」の間隔（分）
    quietMinMoveM: 100,      // 前の合図からこれ以上動いたときだけ合図
    quietSec: 20,            // 静かにする長さ（秒）
    quietRetryMin: 1,        // 声が入ったら何分後にもう一度
    saveEveryMin: 1,         // 端末に保存する間隔（分）
    syncEverySec: 30,        // 歩いた線を送り合う間隔（秒）
    sharpMin: 60,            // ぶれ判定：輪郭のくっきりさ（ラプラシアンの分散）がこれ未満ならぶれ
    darkMax: 35,             // 平均の明るさがこれ未満なら暗すぎ（0〜255）
    brightMin: 225,          // これより上なら明るすぎ
    blockedStd: 9,           // 明るさのばらつきがこれ未満ならレンズがふさがれている
    shakeMax: 4,             // 撮った瞬間の揺れ（m/s²、重力を除く）がこれより大きければぶれ気味
    voiceFrac: 0.15,         // 静かな時間のうち声らしい音がこの割合を超えたら「声あり」
    clipFrac: 0.002,         // 音割れした音の割合
    windFrac: 0.65,          // 200Hz 未満の低い音が全体のこの割合を超えたら風・こすれ
    points: {                // ポイント（仮の値）
      newMeter: 1,           // まだ誰も歩いていない道 1m ごと
      cleanPhoto: 2,         // きれいな写真 1枚
      cleanQuiet: 30,        // 声の入らなかった「静かに」1回
      caution: 5             // 「ここ注意」1回
    }
  };
  function settingsWith(s) {
    const out = JSON.parse(JSON.stringify(DEFAULTS));
    if (s && typeof s === 'object') Object.keys(s).forEach(k => {
      if (k === 'points' && s.points && typeof s.points === 'object') Object.assign(out.points, s.points);
      else if (k in out) out[k] = s[k];
    });
    return out;
  }

  function dist(a, b) { // [lat,lng]
    const x = rad(b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2)), y = rad(b[0] - a[0]);
    return Math.sqrt(x * x + y * y) * R_EARTH;
  }
  function inPolygon(p, poly) { // poly: [[lat,lng],...]
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const yi = poly[i][0], xi = poly[i][1], yj = poly[j][0], xj = poly[j][1];
      if (((yi > p[0]) !== (yj > p[0])) && (p[1] < (xj - xi) * (p[0] - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function bboxOfPoly(poly) {
    let s = 90, w = 180, n = -90, e = -180;
    poly.forEach(p => { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]); });
    return [s, w, n, e];
  }
  function areaM2(poly) {
    const lat0 = rad(poly[0][0]); let a = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = rad(poly[i][1]) * Math.cos(lat0) * R_EARTH, yi = rad(poly[i][0]) * R_EARTH, xj = rad(poly[j][1]) * Math.cos(lat0) * R_EARTH, yj = rad(poly[j][0]) * R_EARTH;
      a += xj * yi - xi * yj;
    }
    return Math.abs(a / 2);
  }

  // ===== 調査する道を読む =====
  // 歩いて調べる道。歩道として別に描かれた線（footway=sidewalk）は車道の線と二重になるので外す
  const SURVEY_HW = ['footway', 'pedestrian', 'path', 'steps', 'living_street', 'residential', 'service', 'unclassified', 'tertiary', 'secondary', 'primary', 'trunk',
    'tertiary_link', 'secondary_link', 'primary_link', 'trunk_link', 'track', 'cycleway', 'road'];
  function roadsQuery(poly) {
    const b = bboxOfPoly(poly).map(v => v.toFixed(5)).join(',');
    return '[out:json][timeout:90];way["highway"~"^(' + SURVEY_HW.join('|') + ')$"](' + b + ');out tags geom;';
  }
  function skipWay(t) {
    if (!t || !t.highway) return true;
    if (t.access === 'private' || t.access === 'no' || t.foot === 'no' || t.area === 'yes') return true;
    if (t.footway === 'sidewalk' || t.footway === 'crossing') return true;
    if (t.highway === 'service' && /^(parking_aisle|driveway|drive-through)$/.test(t.service || '')) return true;
    if (t.tunnel === 'yes' && t.highway !== 'footway' && t.highway !== 'pedestrian') return true;
    return false;
  }
  // 道を約 pieceM ごとの小さな区間に切り、範囲の中にあるものだけ残す
  // 返す形：[[lat1,lng1,lat2,lng2], ...]（小数6けた）
  function piecesFromOverpass(json, poly, pieceM) {
    pieceM = pieceM || DEFAULTS.pieceM;
    const out = [], r6 = v => Math.round(v * 1e6) / 1e6;
    (json.elements || []).forEach(w => {
      if (w.type !== 'way' || !w.geometry || skipWay(w.tags)) return;
      const g = w.geometry.map(p => [p.lat, p.lon]);
      for (let i = 1; i < g.length; i++) {
        const a = g[i - 1], b = g[i], len = dist(a, b);
        if (len < 0.5) continue;
        const n = Math.max(1, Math.round(len / pieceM));
        for (let k = 0; k < n; k++) {
          const p = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n], q = [a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n];
          const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
          if (inPolygon(mid, poly)) out.push([r6(p[0]), r6(p[1]), r6(q[0]), r6(q[1])]);
        }
      }
    });
    return out;
  }
  const pieceLen = p => dist([p[0], p[1]], [p[2], p[3]]);
  const pieceMid = p => [(p[0] + p[2]) / 2, (p[1] + p[3]) / 2];
  function totalLen(pieces, ids) { let s = 0; (ids || pieces.map((_, i) => i)).forEach(i => s += pieceLen(pieces[i])); return s; }

  // ===== チーム分け =====
  // 範囲を縦か横に何度も二つに割り、道の長さが同じくらいの、まとまった担当エリアに分ける
  // skip に入っている区間（もう歩いた道）は長さに数えないが、近い担当に入れる
  function partition(pieces, k, skip) {
    k = Math.max(1, k | 0);
    const items = pieces.map((p, i) => { const m = pieceMid(p); return { i, lat: m[0], lng: m[1], w: skip && skip.has(i) ? 0 : pieceLen(p) }; });
    const cosLat = items.length ? Math.cos(rad(items.reduce((s, x) => s + x.lat, 0) / items.length)) : 1;
    const groups = [];
    (function split(list, n) {
      if (n <= 1 || list.length <= 1) { groups.push(list.map(x => x.i)); for (let j = 1; j < n; j++) groups.push([]); return; }
      let s = 90, w = 180, nn = -90, e = -180;
      list.forEach(x => { s = Math.min(s, x.lat); nn = Math.max(nn, x.lat); w = Math.min(w, x.lng); e = Math.max(e, x.lng); });
      const byLat = (nn - s) >= (e - w) * cosLat;
      const sorted = list.slice().sort((a, b) => byLat ? a.lat - b.lat : a.lng - b.lng);
      const n1 = Math.floor(n / 2), total = sorted.reduce((t, x) => t + x.w, 0), target = total * n1 / n;
      let acc = 0, cut = 0;
      for (; cut < sorted.length; cut++) { if (acc + sorted[cut].w / 2 > target) break; acc += sorted[cut].w; }
      cut = Math.min(Math.max(cut, 1), sorted.length - 1);
      split(sorted.slice(0, cut), n1); split(sorted.slice(cut), n - n1);
    })(items, k);
    return groups;
  }

  // ===== 速さと歩いた道 =====
  // track: [{t(ms), lat, lng, acc, spd(m/s or null)}]  → ok（数える点か）と kmh を付けて返す
  function markSpeeds(track, s) {
    s = s || DEFAULTS;
    return track.map((p, i) => {
      let v = (p.spd != null && p.spd >= 0) ? p.spd : null;
      if (v == null) {
        const a = track[Math.max(0, i - 1)], b = track[Math.min(track.length - 1, i + 1)];
        const dt = (b.t - a.t) / 1000;
        v = dt > 0 ? dist([a.lat, a.lng], [b.lat, b.lng]) / dt : 0;
      }
      const kmh = v * 3.6;
      return Object.assign({}, p, { kmh, ok: kmh <= s.speedMaxKmh && (p.acc == null || p.acc <= s.gpsMaxAccM) });
    });
  }
  // 区間の場所を引くための升目（約50m）
  function pieceIndex(pieces) {
    const cell = 0.0005, grid = new Map();
    pieces.forEach((p, i) => {
      const m = pieceMid(p), key = Math.floor(m[0] / cell) + ':' + Math.floor(m[1] / cell);
      if (!grid.has(key)) grid.set(key, []); grid.get(key).push(i);
    });
    return { cell, grid, pieces };
  }
  function nearPieces(idx, lat, lng) {
    const r = [], gy = Math.floor(lat / idx.cell), gx = Math.floor(lng / idx.cell);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const l = idx.grid.get((gy + dy) + ':' + (gx + dx)); if (l) r.push.apply(r, l); }
    return r;
  }
  function distToPiece(pt, p) {
    const cos = Math.cos(rad(pt[0])), ax = p[1] * cos, ay = p[0], bx = p[3] * cos, by = p[2], px = pt[1] * cos, py = pt[0];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const u = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    return dist(pt, [ay + u * dy, (ax + u * dx) / cos]);
  }
  function bearing(a, b) { return Math.atan2(rad(b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2)), rad(b[0] - a[0])) * 180 / Math.PI; }
  function angleDiff(x, y) { let d = Math.abs(x - y) % 180; return d > 90 ? 180 - d : d; }
  // 歩いた線（[[lat,lng],...] の配列）から、通った区間の番号を集める。線の点の間は約4mごとに補う
  function walkedPieces(idx, lines, s, into) {
    s = s || DEFAULTS; const out = into || new Set();
    lines.forEach(line => {
      // 交差点で横の道まで「歩いた」にならないよう、進む向きと道の向きが50度以内の区間だけ数える
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i], d = dist(a, b);
        if (d < 0.5) continue;
        const dir = bearing(a, b), n = Math.max(1, Math.min(30, Math.floor(d / 4))), pts = [];
        for (let k = 0; k <= n; k++) pts.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
        pts.forEach(pt => nearPieces(idx, pt[0], pt[1]).forEach(j => {
          if (out.has(j)) return;
          const p = idx.pieces[j];
          if (distToPiece(pt, p) <= s.walkedWithinM && angleDiff(dir, bearing([p[0], p[1]], [p[2], p[3]])) <= 50) out.add(j);
        }));
      }
    });
    return out;
  }
  // 速さの条件に合う点だけで線を作る（速すぎる区間・誤差の大きい点で線を切る）
  function okLines(marked) {
    const lines = []; let cur = [];
    marked.forEach(p => { if (p.ok) cur.push([p.lat, p.lng]); else { if (cur.length) lines.push(cur); cur = []; } });
    if (cur.length) lines.push(cur);
    return lines;
  }

  // ===== ポイント =====
  // c: { newMeters, cleanPhotos, cleanQuiets, cautions }
  function score(c, s) {
    const P = (s || DEFAULTS).points;
    return Math.round((c.newMeters || 0) * P.newMeter + (c.cleanPhotos || 0) * P.cleanPhoto + (c.cleanQuiets || 0) * P.cleanQuiet + (c.cautions || 0) * P.caution);
  }

  // ===== 写真の質 =====
  // gray: 明るさ（0〜255）の配列、w×h（小さく縮めた画像でよい）
  function photoQuality(gray, w, h, shake, s) {
    s = s || DEFAULTS;
    let sum = 0, sum2 = 0;
    for (let i = 0; i < gray.length; i++) { sum += gray[i]; sum2 += gray[i] * gray[i]; }
    const n = gray.length, mean = sum / n, std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    let ls = 0, ls2 = 0, m = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, v = gray[i - w] + gray[i + w] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
      ls += v; ls2 += v * v; m++;
    }
    const lapVar = m ? ls2 / m - (ls / m) * (ls / m) : 0;
    const issues = [];
    if (std < s.blockedStd) issues.push('blocked');
    else if (mean < s.darkMax) issues.push('dark');
    else if (mean > s.brightMin) issues.push('bright');
    if (lapVar < s.sharpMin && issues.indexOf('blocked') < 0) issues.push('blur');
    if (shake != null && shake > s.shakeMax) issues.push('shake');
    return { mean: Math.round(mean), std: Math.round(std), sharp: Math.round(lapVar), shake: shake == null ? null : Math.round(shake * 10) / 10, issues, ok: issues.length === 0 };
  }
  function toGray(rgba, w, h) {
    const g = new Uint8Array(w * h);
    for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
    return g;
  }

  // ===== 音の質 =====
  // 1コマ（約0.1秒）分：time は -1〜1 の波形、freqDb は AnalyserNode の getFloatFrequencyData（dB）
  function audioFrame(time, freqDb, sampleRate) {
    let e = 0, clip = 0, zc = 0;
    for (let i = 0; i < time.length; i++) { const v = time[i]; e += v * v; if (Math.abs(v) >= 0.985) clip++; if (i && (v >= 0) !== (time[i - 1] >= 0)) zc++; }
    const rms = Math.sqrt(e / time.length), db = 20 * Math.log10(rms + 1e-9);
    const bin = sampleRate / 2 / freqDb.length;
    let low = 0, voice = 0, all = 0, logSum = 0, linSum = 0, nVoice = 0;
    for (let k = 1; k < freqDb.length; k++) {
      const f = k * bin, p = Math.pow(10, freqDb[k] / 10);
      if (!isFinite(p)) continue;
      all += p;
      if (f < 200) low += p;
      if (f >= 300 && f <= 3400) { voice += p; logSum += Math.log(p + 1e-20); linSum += p; nVoice++; }
    }
    const flat = nVoice ? Math.exp(logSum / nVoice) / (linSum / nVoice + 1e-20) : 1; // 1に近いほど雑音、0に近いほど声や音程のある音
    return { db, clip: clip / time.length, zcr: zc / time.length, lowRatio: all ? low / all : 0, voiceRatio: all ? voice / all : 0, flat };
  }
  // 静かにしている20秒の判定。frames: audioFrame の並び、floorDb: ふだんの騒がしさ（合図の直前の値）
  function quietVerdict(frames, floorDb, s) {
    s = s || DEFAULTS;
    if (!frames.length) return { voice: false, clip: false, wind: false, ok: false, frames: 0 };
    const voiced = frames.filter(f => f.voiceRatio > 0.55 && f.flat < 0.25 && f.zcr < 0.2 && f.db > (floorDb == null ? -60 : floorDb + 6)).length;
    const clipped = frames.reduce((t, f) => t + f.clip, 0) / frames.length;
    const windy = frames.filter(f => f.lowRatio > s.windFrac).length / frames.length;
    const r = { voiceFrac: Math.round(voiced / frames.length * 100) / 100, voice: voiced / frames.length > s.voiceFrac, clip: clipped > s.clipFrac, wind: windy > 0.5, frames: frames.length };
    r.ok = !r.voice && !r.clip && !r.wind;
    return r;
  }

  // ===== 音量合わせ =====
  // stages: [{ measuredDb（端末の dBFS）, refDb（Apple Watch などの dB）}]  → 足す値（平均）と傾き
  function calibration(stages) {
    const ok = stages.filter(x => isFinite(x.measuredDb) && isFinite(x.refDb));
    if (!ok.length) return null;
    const offs = ok.map(x => x.refDb - x.measuredDb), offset = offs.reduce((a, b) => a + b, 0) / offs.length;
    let slope = 1;
    if (ok.length >= 2) {
      const mx = ok.reduce((t, x) => t + x.measuredDb, 0) / ok.length, my = ok.reduce((t, x) => t + x.refDb, 0) / ok.length;
      let sxy = 0, sxx = 0; ok.forEach(x => { sxy += (x.measuredDb - mx) * (x.refDb - my); sxx += (x.measuredDb - mx) ** 2; });
      if (sxx > 0) slope = sxy / sxx;
    }
    return { offset: Math.round(offset * 10) / 10, slope: Math.round(slope * 100) / 100, spread: Math.round((Math.max.apply(null, offs) - Math.min.apply(null, offs)) * 10) / 10, stages: ok };
  }

  // 合図を出すか（5分たった・100m以上動いた）
  function quietDue(now, last, movedM, s) {
    s = s || DEFAULTS;
    // last: 前の合図（はじめは調査を始めた時）{ t }
    return (now - last.t) >= s.quietEveryMin * 60000 && movedM >= s.quietMinMoveM;
  }

  function randomCode(n, rnd) {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; rnd = rnd || Math.random; let s = '';
    for (let i = 0; i < n; i++) s += A[Math.floor(rnd() * A.length)];
    return s;
  }

  const api = { DEFAULTS, settingsWith, dist, inPolygon, bboxOfPoly, areaM2, SURVEY_HW, roadsQuery, skipWay, piecesFromOverpass, pieceLen, pieceMid, totalLen, partition,
    markSpeeds, pieceIndex, nearPieces, distToPiece, walkedPieces, okLines, score, photoQuality, toGray, audioFrame, quietVerdict, calibration, quietDue, randomCode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SurveyCore = api;
})(typeof self !== 'undefined' ? self : this);
