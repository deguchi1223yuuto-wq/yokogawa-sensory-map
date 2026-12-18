// まち歩き調査の「見本データ」を作る（画面なし。ブラウザでも node でも動く）
// 本物の調査がまだないので、あと処理と地図の表示を試すために、それらしい歩き方・音・写真の情報を作る。
// 作るのはすべて架空の値。保存するときは sample=true の印をつける。
(function (root) {
  'use strict';
  const SC = root.SurveyCore || (typeof require === 'function' ? require('./survey-core.js') : null);
  const rad = d => d * Math.PI / 180;

  // 決まった種から同じ乱数を出す（何度作っても同じ見本になる）
  function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

  // ===== 音の場（どこがどれだけうるさいか） =====
  // 区間のいくつかを「音の出どころ」（大きな道・線路・にぎやかな店）にして、距離で弱まる音を足し合わせる
  function noiseField(pieces, r) {
    const src = [], n = pieces.length;
    const kinds = [{ name: '大きな道', db: 74, k: Math.max(2, Math.round(n / 500)), len: 16 }, { name: '線路', db: 70, k: 1, len: 30 }, { name: '店の多い通り', db: 66, k: Math.max(1, Math.round(n / 800)), len: 8 }];
    kinds.forEach(kd => {
      for (let j = 0; j < kd.k; j++) {
        // つながった区間を len 個ほど音の出どころにする
        let i = Math.floor(r() * n);
        for (let m = 0; m < kd.len && i < n; m++, i++) src.push({ mid: SC.pieceMid(pieces[i]), db: kd.db + gauss(r) * 1.5, kind: kd.name });
      }
    });
    const base = 44;
    return {
      src,
      at(lat, lng) {
        let e = Math.pow(10, base / 10);
        src.forEach(s => { const d = Math.max(8, SC.dist([lat, lng], s.mid)); e += Math.pow(10, (s.db - 20 * Math.log10(d / 8)) / 10); });
        return 10 * Math.log10(e);
      }
    };
  }

  // ===== 路面の正解（見本の写真に描くもの） =====
  function truthSurface(pieces, r) {
    const out = new Array(pieces.length);
    let cur = null, left = 0;
    for (let i = 0; i < pieces.length; i++) {
      if (left <= 0) {
        const x = r();
        cur = { surface: x < 0.72 ? 'paved' : x < 0.92 ? 'rough' : 'unpaved', walkway: r() < 0.45 ? 'sidewalk' : r() < 0.2 ? 'walk' : 'shared', tactile: r() < 0.15, step: r() < 0.05, narrow: r() < 0.08 };
        left = 3 + Math.floor(r() * 15);
      }
      out[i] = cur; left--;
    }
    return out;
  }

  // ===== 歩き方 =====
  // 区間の端を節点にした道のつながりを作り、まだ歩いていない区間をなるべく通るように歩く
  function walkGraph(pieces, ids) {
    const key = (a, b) => a.toFixed(6) + ',' + b.toFixed(6), adj = new Map();
    const add = (k, e) => { if (!adj.has(k)) adj.set(k, []); adj.get(k).push(e); };
    ids.forEach(i => { const p = pieces[i], a = key(p[0], p[1]), b = key(p[2], p[3]); add(a, { i, to: b, fwd: true }); add(b, { i, to: a, fwd: false }); });
    return adj;
  }
  function walkPlan(pieces, ids, minutes, r) {
    const adj = walkGraph(pieces, ids), done = new Set(), path = [];
    const keys = Array.from(adj.keys()); if (!keys.length) return path;
    let at = keys[Math.floor(r() * keys.length)], meters = 0;
    const want = minutes * 60 * 1.15;
    while (meters < want) {
      const es = adj.get(at) || [];
      if (!es.length) break;
      const fresh = es.filter(e => !done.has(e.i));
      // 行き止まりや、すべて歩いたところでは、まだの区間に一番近いところへ飛ぶ（係が送り届けたことにする）
      let e = fresh.length ? fresh[Math.floor(r() * fresh.length)] : null;
      if (!e) {
        const left = ids.filter(i => !done.has(i)); if (!left.length) break;
        if (r() < 0.6) e = es[Math.floor(r() * es.length)];
        else { const j = left[Math.floor(r() * left.length)], p = pieces[j]; at = p[0].toFixed(6) + ',' + p[1].toFixed(6); path.push({ jump: true }); continue; }
      }
      done.add(e.i); path.push({ i: e.i, fwd: e.fwd }); meters += SC.pieceLen(pieces[e.i]); at = e.to;
    }
    return path;
  }

  // ===== 1台の端末の記録を作る =====
  // 返す：manifest（本物と同じ形）と、1秒ごとの音の正解（secs）
  function device(opt) {
    const { pieces, ids, field, truth, t0, minutes, r, dayId, team, dev, calibrated } = opt;
    const plan = walkPlan(pieces, ids, minutes, r);
    const track = [], photos = [], events = [], secs = [];
    let t = t0, lastPhotoM = -99, meters = 0, lastQuiet = t0, quietUntil = 0, qWin = null, chatter = 0;
    const offset = calibrated ? 108 + gauss(r) * 3 : null;
    const trueOffset = offset != null ? offset : 110; // 見本では「補正なし」の端末も 110 のつもりで作る
    events.push({ kind: 'start', t, device: dev, team });
    plan.forEach(step => {
      if (step.jump) { t += 60e3; return; }
      const p = pieces[step.i], a = step.fwd ? [p[0], p[1]] : [p[2], p[3]], b = step.fwd ? [p[2], p[3]] : [p[0], p[1]];
      const len = SC.pieceLen(p), spd = 1.05 + gauss(r) * 0.12, secN = Math.max(1, Math.round(len / spd));
      for (let k = 0; k < secN; k++) {
        const f = (k + 0.5) / secN, lat = a[0] + (b[0] - a[0]) * f, lng = a[1] + (b[1] - a[1]) * f;
        const acc = 4 + Math.abs(gauss(r)) * 3, nLat = lat + gauss(r) * acc * 0.5 / 111000, nLng = lng + gauss(r) * acc * 0.5 / (111000 * Math.cos(rad(lat)));
        track.push([Math.round(t), +nLat.toFixed(7), +nLng.toFixed(7), Math.round(acc * 10) / 10, Math.round(spd * 3.6 * 10) / 10, true, null]);
        // 静かにの合図：5分ごと（100m以上動いていたら）に20秒
        if (!qWin && t - lastQuiet >= 5 * 60e3 && meters > 100) { qWin = { t0: t, t1: t + 20e3, ok: r() < 0.82, lat, lng }; lastQuiet = t; }
        const inQuiet = qWin && t <= qWin.t1;
        // 音：場所の音 + ゆらぎ + 話し声（静かにの間は出さない）+ 時々大きな音
        let db = field.at(lat, lng) + gauss(r) * 2.2, vr = 0.35 + r() * 0.2, fmax = db + 2 + Math.abs(gauss(r)) * 2;
        if (!inQuiet || !qWin.ok) { if (chatter > 0) chatter--; else if (r() < 0.06) chatter = 2 + Math.floor(r() * 8); }
        else chatter = 0;
        if (chatter > 0) { const v = 66 + gauss(r) * 3; db = 10 * Math.log10(Math.pow(10, db / 10) + Math.pow(10, v / 10)); vr = 0.72 + r() * 0.15; fmax = Math.max(fmax, v + 4); }
        if (r() < 0.012) { const pk = 80 + r() * 10; fmax = Math.max(fmax, pk); db = 10 * Math.log10(Math.pow(10, db / 10) + Math.pow(10, (pk - 9) / 10)); }
        secs.push({ t: t + 500, lat, lng, db: Math.round(db * 10) / 10, fmax: Math.round(fmax * 10) / 10, vr: Math.round(vr * 100) / 100, chatter: chatter > 0, quiet: inQuiet ? (qWin.ok ? 2 : 1) : 0, dbfs: Math.round((db - trueOffset) * 10) / 10, fmaxfs: Math.round((fmax - trueOffset) * 10) / 10 });
        if (qWin && t > qWin.t1) { events.push({ kind: 'quiet', t: qWin.t0, t1: qWin.t1, lat: qWin.lat, lng: qWin.lng, verdict: { ok: qWin.ok, voice: !qWin.ok, voiceFrac: qWin.ok ? 0.02 : 0.4, clip: false, wind: false } }); qWin = null; }
        // 写真：5mごと
        meters += spd;
        if (meters - lastPhotoM >= 5) {
          lastPhotoM = meters;
          const bad = r() < 0.08, issues = bad ? [['blur', 'dark', 'shake'][Math.floor(r() * 3)]] : [];
          const n = photos.length + 1, ts = new Date(t).toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
          photos.push({ file: 'photos/' + String(n).padStart(6, '0') + '_' + ts + '.jpg', t: Math.round(t), kind: 'auto', lat: +nLat.toFixed(7), lng: +nLng.toFixed(7), acc: Math.round(acc * 10) / 10, kmh: Math.round(spd * 36) / 10,
            head: Math.round(headOf(a, b)), w: 1200, h: 1600, quality: { mean: bad ? 30 : 120, std: 40, sharp: bad ? 30 : 120 + Math.round(r() * 200), shake: 1, issues, ok: !bad },
            post: { faces: null, plates: null, labels: null }, truth: truth[step.i] });
        }
        if (r() < 0.0015) events.push({ kind: 'caution', t, lat, lng, acc });
        t += 1000;
      }
    });
    events.push({ kind: 'stop', t });
    // 1分ごとの音声のかけら（あと処理は run の最後の時刻と長さから開始時刻を出す）
    const audio = [], runMs = 5 * 60e3;
    for (let s0 = t0, run = 0; s0 < t; s0 += runMs, run++) {
      const s1 = Math.min(t, s0 + runMs), id = (t0 + run).toString(36);
      for (let c = s0, seq = 0; c < s1; c += 60e3, seq++) audio.push({ file: 'audio/' + id + '_' + String(seq).padStart(4, '0') + '.webm', run: id, seq, t1: Math.min(s1, c + 60e3), t0: s0, mime: 'audio/webm;codecs=opus', post: { speechRemoved: null } });
    }
    const manifest = { schema: 'ysm-survey/1', sample: true, day: dayId, team, device: dev, ua: 'sample', screen: [390, 844], settings: SC.DEFAULTS,
      calibration: offset != null ? { offset: Math.round(offset * 10) / 10, slope: 1, spread: 1.5, stages: [] } : null,
      counters: { photos: photos.length }, score: 0, photos, audio, track, trackCols: ['t', 'lat', 'lng', 'acc', 'kmh', 'ok', 'alt'], events, walkedPieces: [] };
    return { manifest, secs, plan };
  }
  function headOf(a, b) { return Math.atan2(rad(b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2)), rad(b[0] - a[0])) * 180 / Math.PI; }

  // ===== 調査日ひとつ分 =====
  // day: { id, roads }。teams: チームの数、perTeam: 1チームの端末の数、minutes: 歩く時間
  function make(day, o) {
    o = Object.assign({ teams: 3, perTeam: 2, minutes: 40, seed: 7, start: Date.UTC(2027, 1, 1, 1, 0, 0) }, o || {});
    const r = rng(o.seed), pieces = day.roads, field = noiseField(pieces, r), truth = truthSurface(pieces, r);
    const parts = SC.partition(pieces, o.teams), devices = [];
    parts.forEach((ids, ti) => {
      const team = 'SMPL' + (ti + 1);
      for (let k = 0; k < o.perTeam; k++) {
        const dev = 'sample' + (ti + 1) + String.fromCharCode(97 + k) + 'xx';
        devices.push(device({ pieces, ids, field, truth, t0: o.start + (ti * 3 + k) * 20e3, minutes: o.minutes, r, dayId: day.id, team, dev, calibrated: k === 0 }));
      }
    });
    return { devices, field, truth };
  }

  const api = { rng, gauss, noiseField, truthSurface, walkPlan, device, make };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SurveySample = api;
})(typeof self !== 'undefined' ? self : this);
