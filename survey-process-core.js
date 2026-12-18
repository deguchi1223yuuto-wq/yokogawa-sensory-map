// まち歩き調査の「あと処理」の計算部分（画面なし。ブラウザでも node でも動く）
// 届いた音声から1秒ごとの音の大きさ（A特性）を出し、位置の記録と合わせて道の区間ごと・時間ごとにまとめる。
// 写真は、道を約30mずつのまとまりに分け、まとまりごとに一番よい写真を選んで人が確かめる。
(function (root) {
  'use strict';
  const SC = root.SurveyCore || (typeof require === 'function' ? require('./survey-core.js') : null);
  const rad = d => d * Math.PI / 180;

  const OPT = {
    defaultOffset: 110,   // 音合わせをしていない端末の補正（dBFS → dB の目安。スマホのマイクで多い値）
    matchM: 15,           // 位置からこの距離以内の区間に音を入れる
    gapSec: 15,           // 位置の記録がこれ以上あいていたら、その間の音は使わない
    maxAccM: 25,          // 位置の誤差がこれより大きい点は使わない
    minSecPerRow: 5,      // 区間×時間で、これより少ない秒数しかないものは出さない
    peakOverBg: 15,       // ふだんの音（L90）よりこれ以上大きい音を「突然の大きな音」と数える
    peakMinDb: 70,        // ただしこの大きさ以上のとき
    voiceRatio: 0.62,     // 話し声らしい音：300〜3400Hz の割合がこれ以上で
    voiceOverBg: 8,       //   ふだんの音よりこれ以上大きい1秒は、話し声として外す
    stretchPieces: 3,     // 写真を確かめるまとまり（区間の数。約30m）
    photoMatchM: 14       // 写真の位置からこの距離以内の区間に写真を入れる
  };

  // ===== A特性のフィルター =====
  // IEC 61672 の A特性（アナログ）を、双一次変換（各極の周波数を合わせる）でデジタルにしたもの。1kHz で 0dB にそろえる
  function aWeighting(fs) {
    const f1 = 20.598997, f2 = 107.65265, f3 = 737.86223, f4 = 12194.217;
    const pole = f => { const wd = 2 * fs * Math.tan(Math.PI * f / fs); const p = -wd / (2 * fs); return (1 + p) / (1 - p); }; // s=-wd → z
    const p1 = pole(f1), p2 = pole(f2), p3 = pole(f3), p4 = pole(f4);
    // 二次の段（b0,b1,b2,a1,a2）
    const sec = (z1, z2, q1, q2) => [1, -(z1 + z2), z1 * z2, -(q1 + q2), q1 * q2];
    const sos = [sec(1, 1, p1, p1), sec(1, 1, p4, p4), sec(-1, -1, p2, p3)];
    const g = Math.abs(1 / respAt(sos, 1000, fs));
    sos[0] = sos[0].map((v, i) => i < 3 ? v * g : v);
    return sos;
  }
  function respAt(sos, f, fs) { // 振幅
    const w = 2 * Math.PI * f / fs, cr = Math.cos(w), ci = -Math.sin(w), c2r = Math.cos(2 * w), c2i = -Math.sin(2 * w);
    let mag = 1;
    sos.forEach(s => {
      const nr = s[0] + s[1] * cr + s[2] * c2r, ni = s[1] * ci + s[2] * c2i, dr = 1 + s[3] * cr + s[4] * c2r, di = s[3] * ci + s[4] * c2i;
      mag *= Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
    });
    return mag;
  }
  function filterSOS(sos, x) {
    const y = new Float32Array(x.length); y.set(x);
    sos.forEach(s => {
      const [b0, b1, b2, a1, a2] = s; let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < y.length; i++) { const xi = y[i], yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = xi; y2 = y1; y1 = yi; y[i] = yi; }
    });
    return y;
  }
  // 帯域通過（話し声の帯域 300〜3400Hz を見る）：2次のハイパス×2 とローパス×2
  function biquad(type, f, fs, q) {
    const w = 2 * Math.PI * f / fs, c = Math.cos(w), al = Math.sin(w) / (2 * (q || Math.SQRT1_2)), a0 = 1 + al;
    const b = type === 'lp' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : [(1 + c) / 2, -(1 + c), (1 + c) / 2];
    return [b[0] / a0, b[1] / a0, b[2] / a0, -2 * c / a0, (1 - al) / a0];
  }
  function voiceBand(fs) { return [biquad('hp', 300, fs), biquad('hp', 300, fs), biquad('lp', 3400, fs), biquad('lp', 3400, fs)]; }

  // ===== 1秒ごとの音の大きさ =====
  // pcm: Float32Array（-1〜1、モノラル）。返す：{ sec:[{ la（LAeq,1s の dBFS）, fmax（125msの最大 dBFS, A特性）, vr（話し声の帯域の割合）}] }
  function levels(pcm, fs) {
    const A = filterSOS(aWeighting(fs), pcm), V = filterSOS(voiceBand(fs), pcm);
    const n = Math.floor(pcm.length / fs), blk = Math.round(fs / 8), out = [];
    const db = e => 10 * Math.log10(e + 1e-20);
    for (let s = 0; s < n; s++) {
      let ea = 0, ev = 0, et = 0, fmax = -Infinity;
      for (let b = 0; b < 8; b++) {
        let eb = 0; const i0 = s * fs + b * blk, i1 = Math.min(i0 + blk, (s + 1) * fs);
        for (let i = i0; i < i1; i++) { const a = A[i], v = V[i], t = pcm[i]; eb += a * a; ev += v * v; et += t * t; }
        ea += eb; fmax = Math.max(fmax, db(eb / (i1 - i0)));
      }
      out.push({ la: Math.round(db(ea / fs) * 10) / 10, fmax: Math.round(fmax * 10) / 10, vr: et > 0 ? Math.round(ev / et * 100) / 100 : 0 });
    }
    return out;
  }

  // ===== 端末ごとのデータを読む =====
  // 音声のまとまり（run）の開始時刻：最後のかけらが保存された時刻 − 長さ
  function runStart(chunks, durationSec) {
    const last = chunks.reduce((m, c) => Math.max(m, c.t1 || 0), 0);
    const t0 = chunks.find(c => c.t0) ? chunks.find(c => c.t0).t0 : null;
    return t0 || (last - durationSec * 1000);
  }
  function groupRuns(audio) {
    const m = new Map();
    (audio || []).forEach(a => { if (!m.has(a.run)) m.set(a.run, []); m.get(a.run).push(a); });
    return Array.from(m.entries()).map(([run, list]) => ({ run, chunks: list.sort((a, b) => a.seq - b.seq) })).sort((a, b) => a.chunks[0].t1 - b.chunks[0].t1);
  }
  function trackRows(mf) {
    const cols = mf.trackCols || ['t', 'lat', 'lng', 'acc', 'kmh', 'ok', 'alt'], ix = k => cols.indexOf(k);
    return (mf.track || []).map(r => ({ t: r[ix('t')], lat: r[ix('lat')], lng: r[ix('lng')], acc: r[ix('acc')], kmh: r[ix('kmh')] }))
      .filter(p => isFinite(p.t) && isFinite(p.lat) && isFinite(p.lng)).sort((a, b) => a.t - b.t);
  }
  // 位置の記録の中から時刻 t の位置を出す（前後の点を直線でつなぐ）
  function positionAt(track, t, o) {
    o = o || OPT;
    let lo = 0, hi = track.length - 1;
    if (!track.length || t < track[0].t - 3000 || t > track[hi].t + 3000) return null;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (track[m].t <= t) lo = m; else hi = m; }
    const a = track[lo], b = track[hi];
    if (Math.abs(b.t - a.t) > o.gapSec * 1000) return null;
    if ((a.acc != null && a.acc > o.maxAccM) && (b.acc != null && b.acc > o.maxAccM)) return null;
    const f = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
    const lat = a.lat + (b.lat - a.lat) * f, lng = a.lng + (b.lng - a.lng) * f;
    const d = SC.dist([a.lat, a.lng], [b.lat, b.lng]), dt = (b.t - a.t) / 1000;
    return { lat, lng, kmh: dt > 0 ? d / dt * 3.6 : 0, head: d > 1 ? bearing([a.lat, a.lng], [b.lat, b.lng]) : null };
  }
  function bearing(a, b) { return Math.atan2(rad(b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2)), rad(b[0] - a[0])) * 180 / Math.PI; }
  function angleDiff(x, y) { let d = Math.abs(x - y) % 180; return d > 90 ? 180 - d : d; }
  // 静かにの20秒（声が入らなかったもの）
  function quietWindows(mf) {
    return (mf.events || []).filter(e => e.kind === 'quiet' && e.t && e.t1).map(e => ({ t0: e.t, t1: e.t1, ok: !!(e.verdict && e.verdict.ok) }));
  }
  function calibOf(mf, o) {
    o = o || OPT;
    const c = mf.calibration;
    if (c && isFinite(c.offset)) return { offset: c.offset, calibrated: true };
    return { offset: o.defaultOffset, calibrated: false };
  }

  // 1つの run の1秒ごとの値に、時刻・位置・補正・静かにの印をつける
  // lv: levels() の結果、t0: 開始時刻（ms）
  function secondsOf(lv, t0, track, quiet, cal, device, o) {
    o = o || OPT;
    const out = [];
    lv.forEach((v, i) => {
      const t = t0 + (i + 0.5) * 1000, p = positionAt(track, t, o);
      if (!p) return;
      const q = quiet.find(w => t >= w.t0 && t <= w.t1);
      out.push({ t, lat: p.lat, lng: p.lng, kmh: p.kmh, head: p.head, db: v.la + cal.offset, fmax: v.fmax + cal.offset, vr: v.vr,
        quiet: q ? (q.ok ? 2 : 1) : 0, cal: cal.calibrated, dev: device });
    });
    return out;
  }
  // 話し声らしい1秒に印をつける（前後60秒の L90 より大きく、話し声の帯域が多い）
  function markVoice(secs, o) {
    o = o || OPT;
    for (let i = 0; i < secs.length; i++) {
      const s = secs[i]; if (s.quiet === 2) { s.voice = false; continue; }
      const win = []; for (let j = Math.max(0, i - 30); j < Math.min(secs.length, i + 30); j++) win.push(secs[j].db);
      const bg = pct(win, 10);
      s.voice = s.vr >= o.voiceRatio && s.db > bg + o.voiceOverBg;
    }
    return secs;
  }

  // ===== 区間ごと・時間ごとにまとめる =====
  function pct(arr, p) { // p パーセンタイル（小さい方から）
    if (!arr.length) return null;
    const a = arr.slice().sort((x, y) => x - y), k = (a.length - 1) * p / 100, lo = Math.floor(k), hi = Math.ceil(k);
    return a[lo] + (a[hi] - a[lo]) * (k - lo);
  }
  const energyMean = arr => arr.length ? 10 * Math.log10(arr.reduce((s, v) => s + Math.pow(10, v / 10), 0) / arr.length) : null;
  const r1 = v => v == null ? null : Math.round(v * 10) / 10;
  function hourJST(t) { return new Date(t + 9 * 3600e3).getUTCHours(); }
  // 1秒ごとの値を一番近い区間に入れる。歩いている向きと道の向きが合う区間を選ぶ（交差点で横の道に入らないように）
  function assignPieces(idx, secs, o) {
    o = o || OPT;
    secs.forEach(s => {
      let best = -1, bd = o.matchM;
      SC.nearPieces(idx, s.lat, s.lng).forEach(j => {
        const p = idx.pieces[j], d = SC.distToPiece([s.lat, s.lng], p);
        if (d > bd) return;
        if (s.head != null && s.kmh > 1.2 && angleDiff(s.head, bearing([p[0], p[1]], [p[2], p[3]])) > 55) return;
        bd = d; best = j;
      });
      s.piece = best;
    });
    return secs;
  }
  // 区間×時間の行を作る（Supabase の survey_sound にそのまま入る形）
  function aggregate(secs, pieces, dayId, o) {
    o = o || OPT;
    const g = new Map();
    secs.forEach(s => {
      if (s.piece == null || s.piece < 0) return;
      const k = s.piece + ':' + hourJST(s.t);
      if (!g.has(k)) g.set(k, []); g.get(k).push(s);
    });
    const rows = [];
    g.forEach((list, k) => {
      if (list.length < o.minSecPerRow) return;
      const [piece, hour] = k.split(':').map(Number), p = pieces[piece];
      const all = list.map(s => s.db), clean = list.filter(s => !s.voice).map(s => s.db), quiet = list.filter(s => s.quiet === 2).map(s => s.db);
      const l90 = pct(all, 10);
      // 突然の大きな音：続く秒はまとめて1回
      let peaks = 0, prev = false;
      list.slice().sort((a, b) => a.t - b.t).forEach(s => { const on = !s.voice && s.fmax >= Math.max(l90 + o.peakOverBg, o.peakMinDb); if (on && !prev) peaks++; prev = on; });
      const use = clean.length >= o.minSecPerRow ? clean : all;
      rows.push({ day_id: dayId, piece, hour, lat1: p[0], lng1: p[1], lat2: p[2], lng2: p[3],
        seconds: list.length, devices: new Set(list.map(s => s.dev)).size,
        laeq: r1(energyMean(use)), l10: r1(pct(use, 90)), l50: r1(pct(use, 50)), l90: r1(l90), lmax: r1(Math.max.apply(null, list.map(s => s.fmax))),
        peaks, voice_frac: Math.round((1 - clean.length / list.length) * 100) / 100,
        quiet_seconds: quiet.length, quiet_laeq: quiet.length ? r1(energyMean(quiet)) : null,
        calibrated: list.every(s => s.cal) });
    });
    return rows.sort((a, b) => a.piece - b.piece || a.hour - b.hour);
  }
  // 地図に出す値：静かにの時間があればその値、なければ話し声を外した中央値
  function displayDb(row) { return row.quiet_seconds >= 10 && row.quiet_laeq != null ? row.quiet_laeq : row.l50 != null ? row.l50 : row.laeq; }
  // 色の段階（0 静か・1 ふつう・2 にぎやか・3 うるさい）
  const DB_STEPS = [55, 65, 75];
  function dbLevel(db) { return db == null ? null : db < DB_STEPS[0] ? 0 : db < DB_STEPS[1] ? 1 : db < DB_STEPS[2] ? 2 : 3; }
  function dbWord(db) { return ['静か', 'ふつう', 'にぎやか', 'うるさい'][dbLevel(db)] || 'わからない'; }

  // ===== 写真：約30mのまとまりと、まとまりごとの写真 =====
  // 区間は道ごとに順に並んでいる（survey-core.piecesFromOverpass）。つながっている区間を stretchPieces 個ずつまとめる
  function stretches(pieces, o) {
    o = o || OPT;
    const out = []; let cur = null;
    const joined = (a, b) => Math.abs(a[2] - b[0]) < 2e-6 && Math.abs(a[3] - b[1]) < 2e-6;
    pieces.forEach((p, i) => {
      const j = i > 0 && joined(pieces[i - 1], p);
      if (!cur || !j || cur.pieces.length >= o.stretchPieces) {
        // 同じ道の続きなら way と prev（ひとつ前のまとまり）を引き継ぐ。確かめるときの初めの答えに使う
        cur = { id: out.length, pieces: [], way: j && cur ? cur.way : out.length, prev: j && cur ? cur.id : null }; out.push(cur);
      }
      cur.pieces.push(i);
    });
    return out;
  }
  // 写真を区間に入れ、まとまりごとに写真を選ぶ（点検に通ったもの、くっきりしたもの、まとまりの真ん中に近いもの）
  // photos: [{ key, dev, t, lat, lng, acc, head, kind, quality }]
  function photosForStretches(pieces, st, photos, o) {
    o = o || OPT;
    const idx = SC.pieceIndex(pieces), owner = new Int32Array(pieces.length).fill(-1);
    st.forEach(s => s.pieces.forEach(i => owner[i] = s.id));
    const by = new Map();
    photos.forEach(ph => {
      if (ph.kind === 'caution' || !isFinite(ph.lat)) return;
      if (ph.acc != null && ph.acc > o.maxAccM) return;
      let best = -1, bd = o.photoMatchM;
      SC.nearPieces(idx, ph.lat, ph.lng).forEach(j => {
        const p = pieces[j], d = SC.distToPiece([ph.lat, ph.lng], p);
        if (d > bd) return;
        if (ph.head != null && isFinite(ph.head) && angleDiff(ph.head, bearing([p[0], p[1]], [p[2], p[3]])) > 55) return;
        bd = d; best = j;
      });
      if (best < 0) return;
      const sid = owner[best], s = st[sid], mid = SC.pieceMid(pieces[s.pieces[Math.floor(s.pieces.length / 2)]]);
      const q = ph.quality || {}, score = (q.ok === false ? -1000 : 0) + Math.min(400, q.sharp || 0) / 4 - SC.dist([ph.lat, ph.lng], mid) * 2 - (q.issues ? q.issues.length * 30 : 0);
      if (!by.has(sid)) by.set(sid, []);
      by.get(sid).push(Object.assign({ score: Math.round(score) }, ph));
    });
    st.forEach(s => { s.photos = (by.get(s.id) || []).sort((a, b) => b.score - a.score).slice(0, 4); });
    return st.filter(s => s.photos.length);
  }
  // 人が確かめた答え（まとまりごと）を区間ごとの行にする（survey_surface の形）
  // ans: { surface:'paved'|'rough'|'unpaved', walkway:'walk'|'sidewalk'|'shared', tactile, step, narrow, unsure, photo }
  function surfaceRows(pieces, st, answers, dayId) {
    const rows = [];
    st.forEach(s => {
      const a = answers[s.id]; if (!a) return;
      s.pieces.forEach(i => {
        const p = pieces[i];
        rows.push({ day_id: dayId, piece: i, lat1: p[0], lng1: p[1], lat2: p[2], lng2: p[3],
          surface: a.unsure ? null : a.surface || null, walkway: a.unsure ? null : a.walkway || null,
          tactile: !!a.tactile, step: !!a.step, narrow: !!a.narrow,
          status: a.unsure ? 'review' : 'checked', photo: a.photo || null, note: a.note || null });
      });
    });
    return rows;
  }

  // ===== 地図の道（OSM）に実測を重ねる =====
  // rows: survey_surface / survey_sound の行（lat1,lng1,lat2,lng2 を持つ）。区間の真ん中の升目で引けるようにする
  function measuredIndex(rows) {
    const pieces = rows.map(r => [r.lat1, r.lng1, r.lat2, r.lng2]);
    const idx = SC.pieceIndex(pieces); idx.rows = rows; return idx;
  }
  // 線分 a→b に沿って約8mごとに、向きの合う近い行を集める
  function rowsAlong(idx, a, b, maxM) {
    maxM = maxM || 10;
    const d = SC.dist(a, b), n = Math.max(1, Math.round(d / 8)), dir = bearing(a, b), hit = new Map();
    for (let k = 0; k <= n; k++) {
      const pt = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n];
      let best = -1, bd = maxM;
      SC.nearPieces(idx, pt[0], pt[1]).forEach(j => {
        const p = idx.pieces[j], dd = SC.distToPiece(pt, p);
        if (dd > bd || angleDiff(dir, bearing([p[0], p[1]], [p[2], p[3]])) > 35) return;
        bd = dd; best = j;
      });
      if (best >= 0) hit.set(best, (hit.get(best) || 0) + 1);
    }
    return { rows: Array.from(hit.keys()).map(j => idx.rows[j]), share: Array.from(hit.values()).reduce((s, v) => s + v, 0) / (n + 1) };
  }

  const api = { OPT, aWeighting, respAt, filterSOS, voiceBand, levels, runStart, groupRuns, trackRows, positionAt, quietWindows, calibOf, secondsOf, markVoice,
    pct, energyMean, hourJST, assignPieces, aggregate, displayDb, DB_STEPS, dbLevel, dbWord, stretches, photosForStretches, surfaceRows, measuredIndex, rowsAlong, bearing, angleDiff };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SurveyProcess = api;
})(typeof self !== 'undefined' ? self : this);
