// 横川 感覚マップ：データの集計・色・デモデータ・道路の形をまとめた部品
// app.html と roads.html から読み込みます。ブラウザでもNode（テスト）でも動きます。
(function (root) {
  'use strict';

  // 地域（中心は駅）。座標は Wikipedia の駅の記事による
  const AREAS = {
    yokogawa: { key: 'yokogawa', name: '横川', sub: '広島市西区', center: [34.40972, 132.45056] },
    mukainada: { key: 'mukainada', name: '向洋', sub: '府中町・広島市南区', center: [34.376583, 132.505889] }
  };
  const AREA_RADIUS = 1600; // m：この中の記録をその地域として扱う
  const CENTER = AREAS.yokogawa.center;
  const distM = (a, b, c, d) => Math.hypot((a - c) * 111000, (b - d) * 92000);
  function areaOf(lat, lng) { for (const k in AREAS) { const c = AREAS[k].center; if (distM(lat, lng, c[0], c[1]) <= AREA_RADIUS) return k; } return null; }
  const LAT = 0.00045, LNG = 0.00055; // 約50mのマス（データベースの snap_cell と同じ）

  // 色：どの項目も同じ3段階（静か・少ない＝青、ふつう＝黄、にぎやか・多い＝赤）。境目は word() と同じ
  const LEVELS = [[52, 120, 214], [238, 166, 40], [222, 60, 60]];
  const levelOf = t => t < .35 ? 0 : t < .65 ? 1 : 2;
  const STOPS = [[0, LEVELS[0]], [0.5, LEVELS[1]], [1, LEVELS[2]]];
  function rgb(t) { return LEVELS[levelOf(Math.max(0, Math.min(1, t)))].slice(); }
  const color = t => 'rgb(' + rgb(t).join(',') + ')';
  const clamp = v => Math.max(0, Math.min(1, v));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // 音は端末の生の値（dBFS）。-75で0、-30で1にする（仮の境目。データが集まったら決め直す）
  const SOUND_LO = -75, SOUND_HI = -30;
  const soundNorm = db => clamp((db - SOUND_LO) / (SOUND_HI - SOUND_LO));
  const M = {
    sound: { name: '音', lo: '静か', loNa: '静かな', hi: 'にぎやか', fmt: v => Math.round(SOUND_LO + v * (SOUND_HI - SOUND_LO)) + ' dBFS', words: ['静か', 'ふつう', 'にぎやか'] },
    crowd: { name: '人混み', lo: '少ない', loNa: '少ない', hi: '多い', fmt: v => (1 + v * 2).toFixed(1) + ' / 3', words: ['少ない', 'ふつう', '多い'] },
    light: { name: 'まぶしさ', lo: '暗め', loNa: '暗めな', hi: 'まぶしい', fmt: v => (1 + v * 2).toFixed(1) + ' / 3', words: ['暗め', 'ふつう', 'まぶしい'] },
    smell: { name: 'におい', lo: '弱い', loNa: '弱い', hi: '強い', fmt: v => (1 + v * 2).toFixed(1) + ' / 3', words: ['弱い', 'ふつう', '強い'] }
  };
  const METRICS = Object.keys(M);
  const word = (m, v) => M[m].words[levelOf(v)];

  const TAG_GROUPS = [
    { label: '聞こえた音', tags: ['s_car', 's_train', 's_tram', 's_construction', 's_music', 's_voices', 's_birds', 's_quiet'] },
    { label: 'におい', tags: ['o_food', 'o_exhaust', 'o_smoke', 'o_sewer', 'o_perfume', 'o_none'] },
    { label: '光', tags: ['l_sign', 'l_flicker', 'l_sun', 'l_dark'] }
  ];
  const TAG_LABEL = {
    s_car: '車', s_train: '電車（JR）', s_tram: '路面電車', s_construction: '工事', s_music: '音楽・放送', s_voices: '人の声', s_birds: '鳥・虫', s_quiet: 'ほぼ無音',
    o_food: '食べ物', o_exhaust: '排気ガス', o_smoke: 'たばこ', o_sewer: '下水・ごみ', o_perfume: '香水・洗剤', o_none: 'ほぼ無臭',
    l_sign: '看板・照明', l_flicker: 'ちらつく光', l_sun: '日差し・照り返し', l_dark: '暗くて見えにくい'
  };

  function snap(lat, lng) {
    return { lat: +(Math.floor(lat / LAT) * LAT + LAT / 2).toFixed(6), lng: +(Math.floor(lng / LNG) * LNG + LNG / 2).toFixed(6) };
  }
  const dayType = wd => (wd === 0 || wd === 6) ? 'we' : 'wd';

  function norm(row, m) {
    if (m === 'sound') return row.avg_dbfs == null ? null : soundNorm(row.avg_dbfs);
    const v = row[m];
    return v == null ? null : (v - 1) / 2;
  }

  function emptyAcc() {
    const a = {};
    METRICS.forEach(m => { a[m] = { wd: [...Array(24)].map(() => [0, 0]), we: [...Array(24)].map(() => [0, 0]) }; });
    return a;
  }
  function addRow(acc, r) {
    const d = dayType(r.weekday), h = r.hour;
    if (h == null || h < 0 || h > 23) return;
    METRICS.forEach(m => { const v = norm(r, m); if (v == null) return; acc[m][d][h][0] += v; acc[m][d][h][1] += 1; });
  }
  function mergeAcc(into, from) {
    METRICS.forEach(m => ['wd', 'we'].forEach(d => { for (let h = 0; h < 24; h++) { into[m][d][h][0] += from[m][d][h][0]; into[m][d][h][1] += from[m][d][h][1]; } }));
  }

  // 近い時間も少しだけ使う（記録が少ないうちの穴埋め）
  const WIN = [[0, 1], [1, .5], [-1, .5], [2, .2], [-2, .2]];
  function windowValue(acc, m, day, hour, strict) {
    const arr = acc[m][day];
    if (strict) { const [s, c] = arr[hour]; return c ? { v: s / c, conf: Math.min(1, c / 4), approx: false, n: c } : { v: null, conf: 0, approx: false, n: 0 }; }
    let s = 0, c = 0;
    WIN.forEach(([d, w]) => { const x = arr[(hour + d + 24) % 24]; s += x[0] * w; c += x[1] * w; });
    if (c < 0.2) return { v: null, conf: 0, approx: false, n: 0 };
    return { v: s / c, conf: Math.min(1, c / 4), approx: arr[hour][1] === 0, n: c };
  }

  function buildModel(rows, area) {
    rows = rows || [];
    if (area) rows = rows.filter(r => r.cell_lat == null || areaOf(+r.cell_lat, +r.cell_lng) === area);
    const cellMap = new Map();
    let withLoc = 0;
    rows.forEach(r => {
      if (r.cell_lat == null || r.cell_lng == null) return;
      withLoc++;
      const key = (+r.cell_lat).toFixed(6) + ',' + (+r.cell_lng).toFixed(6);
      let c = cellMap.get(key);
      if (!c) { c = { key, lat: +r.cell_lat, lng: +r.cell_lng, rows: [], acc: emptyAcc(), names: new Map() }; cellMap.set(key, c); }
      c.rows.push(r); addRow(c.acc, r);
      const nm = (r.place || '').trim();
      if (nm) c.names.set(nm, (c.names.get(nm) || 0) + 1);
    });
    const cells = [...cellMap.values()];
    // 場所＝名前ごとにマスをまとめる。名前のないマスはそれぞれ1つの場所
    const spotMap = new Map();
    let unnamed = 0;
    cells.forEach(c => {
      let best = null, bn = 0; c.names.forEach((n, k) => { if (n > bn) { bn = n; best = k; } });
      const key = best ? 'n:' + best : 'c:' + c.key;
      let s = spotMap.get(key);
      if (!s) { s = { key, name: best || '', named: !!best, cells: [], rows: [], acc: emptyAcc(), n: 0, lat: 0, lng: 0 }; spotMap.set(key, s); }
      s.cells.push(c); c.spot = s;
    });
    // 名前のないマスは、75m以内に名前のある場所があればそこにまとめる
    const namedCells = cells.filter(c => c.spot.named);
    cells.filter(c => !c.spot.named).forEach(c => {
      let best = null, bd = 75;
      namedCells.forEach(o => { const d = Math.hypot((o.lat - c.lat) * 111000, (o.lng - c.lng) * 92000); if (d < bd) { bd = d; best = o.spot; } });
      if (best) { const old = c.spot; old.cells = old.cells.filter(x => x !== c); if (!old.cells.length) spotMap.delete(old.key); best.cells.push(c); c.spot = best; }
    });
    const spots = [...spotMap.values()];
    spots.forEach(s => {
      let wsum = 0;
      s.cells.forEach(c => { const w = c.rows.length; s.lat += c.lat * w; s.lng += c.lng * w; wsum += w; s.rows.push(...c.rows); mergeAcc(s.acc, c.acc); });
      s.lat /= wsum; s.lng /= wsum; s.n = s.rows.length;
    });
    spots.sort((a, b) => b.n - a.n);
    spots.forEach(s => { if (!s.named) s.name = '名前のない地点 ' + (++unnamed); });
    const areaAcc = emptyAcc(); cells.forEach(c => mergeAcc(areaAcc, c.acc));
    let bounds = null;
    if (cells.length) {
      const la = cells.map(c => c.lat), ln = cells.map(c => c.lng);
      bounds = [[Math.min(...la) - LAT, Math.min(...ln) - LNG], [Math.max(...la) + LAT, Math.max(...ln) + LNG]];
    }
    return { cells, spots, area: areaAcc, bounds, rowsTotal: rows.length, rowsWithLoc: withLoc };
  }

  const cellValue = (c, m, day, hour, strict) => windowValue(c.acc, m, day, hour, strict);
  const spotValue = (s, m, day, hour, strict) => windowValue(s.acc, m, day, hour, strict);
  const areaValue = (model, m, day, hour) => windowValue(model.area, m, day, hour).v;
  const BANDS = [{ key: 'morning', name: '朝', from: 6, to: 9 }, { key: 'noon', name: '昼', from: 11, to: 14 }, { key: 'evening', name: '夕方', from: 16, to: 19 }, { key: 'night', name: '夜', from: 20, to: 23 }];
  function bandValue(acc, m, day, band) {
    let s = 0, c = 0; for (let h = band.from; h <= band.to; h++) { const x = acc[m][day][h]; s += x[0]; c += x[1]; }
    return c ? { v: s / c, n: c } : { v: null, n: 0 };
  }
  function quietest(acc, m, day) {
    let best = null, bv = 9; for (let h = 6; h <= 23; h++) { const r = windowValue(acc, m, day, h); if (r.v != null && r.v < bv) { bv = r.v; best = h; } } return best;
  }
  // ある日の記録と、いつもの同じ曜日の種類・同じ時間帯とを比べる
  function localDate(iso) { const d = new Date(iso); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function dayCompare(rows, dateStr, area) {
    rows = (rows || []).filter(r => r.recorded_at && (!area || r.cell_lat == null || areaOf(+r.cell_lat, +r.cell_lng) === area));
    const on = rows.filter(r => localDate(r.recorded_at) === dateStr);
    if (!on.length) return { n: 0 };
    const hours = new Set(on.map(r => r.hour)), dt = on[0].weekday === 0 || on[0].weekday === 6 ? 'we' : 'wd';
    const usual = rows.filter(r => localDate(r.recorded_at) !== dateStr && dayType(r.weekday) === dt && hours.has(r.hour));
    const avg = (rs, m) => { const v = rs.map(r => norm(r, m)).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const out = { n: on.length, usualN: usual.length, day: dt, hours: [...hours].sort((a, b) => a - b), m: {} };
    METRICS.forEach(m => { out.m[m] = { on: avg(on, m), usual: avg(usual, m) }; });
    return out;
  }
  function spotDayAvg(s, m, day) { let a = 0, c = 0; s.acc[m][day].forEach(x => { a += x[0]; c += x[1]; }); return c ? a / c : null; }
  function nearestSpot(model, lat, lng, maxM) {
    let best = null, bd = maxM;
    model.cells.forEach(c => { const d = Math.hypot((c.lat - lat) * 111000, (c.lng - lng) * 92000); if (d < bd) { bd = d; best = c.spot; } });
    return best;
  }
  function tagCounts(rows) {
    const m = new Map(); rows.forEach(r => (r.tags || []).forEach(t => m.set(t, (m.get(t) || 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }

  // ===== 予測：曜日・時間・イベントを加味した、その日の様子の目安 =====
  const dateOf = s => new Date(s + 'T00:00:00');
  const dayTypeOfDate = s => dayType(dateOf(s).getDay());
  function eventsOn(events, area, dateStr) { return (events || []).filter(e => (!area || e.area === area) && e.start <= dateStr && (e.end || e.start) >= dateStr); }
  const eventSpan = e => (e.span && e.span.length === 2) ? e.span : [10, 21];
  const eventActive = (e, hour) => { const sp = eventSpan(e); return hour >= sp[0] && hour <= sp[1]; };
  // その日・その時間の点の値。イベントの会場のまわりは、記録がなくても目安の値を置く
  function predictCells(model, metric, dateStr, hour, events, area) {
    const day = dayTypeOfDate(dateStr);
    const vals = model.cells.map(c => { const r = windowValue(c.acc, metric, day, hour); return { lat: c.lat, lng: c.lng, v: r.v, conf: r.conf }; });
    const act = eventsOn(events, area, dateStr).filter(e => e.lat != null && eventActive(e, hour));
    act.forEach(e => {
      const tgt = (e.effect || {})[metric]; if (tgt == null) return;
      const R = e.radius || 300;
      vals.forEach(c => { const d = distM(c.lat, c.lng, e.lat, e.lng); if (d >= R) return; const w = 1 - d / R * .5;
        if (c.v == null) { c.v = tgt; c.conf = .5 * w; } else if (tgt > c.v) c.v = c.v + (tgt - c.v) * w; c.ev = true; });
      const ni = Math.ceil(R / 50);
      for (let i = -ni; i <= ni; i++) for (let j = -ni; j <= ni; j++) {
        const p = snap(e.lat + i * LAT, e.lng + j * LNG), d = distM(p.lat, p.lng, e.lat, e.lng);
        if (d >= R || vals.some(c => Math.abs(c.lat - p.lat) < 1e-6 && Math.abs(c.lng - p.lng) < 1e-6)) continue;
        vals.push({ lat: p.lat, lng: p.lng, v: tgt, conf: .2 + .3 * (1 - d / R), ev: true });
      }
    });
    return vals;
  }
  function predictArea(model, metric, dateStr, hour, events, area) {
    const vals = predictCells(model, metric, dateStr, hour, events, area);
    let s = 0, w = 0; vals.forEach(c => { if (c.v != null) { s += c.v * c.conf; w += c.conf; } });
    return w ? s / w : null;
  }
  // 1日の目安（10〜20時でいちばん強い時間の値）。カレンダーの色に使う
  function predictDay(model, metric, dateStr, events, area) {
    let best = null; for (let h = 10; h <= 20; h += 2) { const v = predictArea(model, metric, dateStr, h, events, area); if (v != null && (best == null || v > best)) best = v; }
    return best;
  }

  // ===== デモ用の作り物データ（本物と同じ形の行を作る） =====
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const DEMO_SPOTS_MUKAINADA = [
    { name: '向洋駅前', di: 0, dj: 0, r: 2, base: { sound: .72, crowd: .78, light: .55, smell: .3 }, n: 130, tags: ['s_train', 's_car', 's_voices', 'o_exhaust', 'l_sign'] },
    { name: '駅北の大通り', di: 3, dj: -2, r: 2, base: { sound: .84, crowd: .5, light: .5, smell: .45 }, n: 100, tags: ['s_car', 'o_exhaust', 'l_sun'] },
    { name: '駅前の交差点', di: -2, dj: 3, r: 1.5, base: { sound: .76, crowd: .62, light: .52, smell: .4 }, n: 80, tags: ['s_car', 's_voices', 'o_exhaust', 'l_sign'] },
    { name: '線路沿いの道', di: -1, dj: -5, r: 2, base: { sound: .66, crowd: .25, light: .35, smell: .3 }, n: 55, tags: ['s_train', 'l_dark'] },
    { name: '住宅地の路地', di: 7, dj: 3, r: 2.5, base: { sound: .2, crowd: .15, light: .28, smell: .2 }, n: 55, tags: ['s_birds', 's_quiet', 'o_none', 'l_dark'] },
    { name: '川沿いの道', di: -7, dj: -2, r: 2.5, base: { sound: .2, crowd: .14, light: .3, smell: .25 }, n: 45, tags: ['s_birds', 's_quiet', 'o_none', 'l_sun'] },
    { name: '公園', di: 5, dj: 7, r: 2, base: { sound: .3, crowd: .3, light: .34, smell: .22 }, n: 40, tags: ['s_birds', 's_voices', 'o_none'] }
  ];
  const DEMO_SPOTS = [
    { name: '横川駅前', di: -1, dj: 0, r: 2, base: { sound: .78, crowd: .82, light: .62, smell: .35 }, n: 150, tags: ['s_car', 's_train', 's_voices', 's_music', 'o_exhaust', 'l_sign'] },
    { name: '駅前の交差点', di: 1, dj: -3, r: 1.5, base: { sound: .82, crowd: .6, light: .55, smell: .45 }, n: 90, tags: ['s_car', 's_tram', 'o_exhaust', 'l_sign', 'l_sun'] },
    { name: '商店街の入口', di: 2, dj: 2, r: 1.5, base: { sound: .62, crowd: .66, light: .58, smell: .6 }, n: 110, tags: ['s_voices', 's_music', 'o_food', 'l_sign', 'l_flicker'] },
    { name: '商店街の中ほど', di: 5, dj: 3, r: 2, base: { sound: .48, crowd: .56, light: .46, smell: .74 }, n: 120, tags: ['s_voices', 'o_food', 'o_smoke', 'l_sign'] },
    { name: '電停のあたり', di: -2, dj: 4, r: 1.5, base: { sound: .7, crowd: .55, light: .5, smell: .32 }, n: 70, tags: ['s_tram', 's_car', 'o_exhaust'] },
    { name: '高架下の道', di: -3, dj: -2, r: 2, base: { sound: .74, crowd: .3, light: .28, smell: .55 }, n: 60, tags: ['s_train', 's_car', 'o_sewer', 'l_dark', 'l_flicker'] },
    { name: '工事中の区画', di: 4, dj: -4, r: 1, base: { sound: .86, crowd: .2, light: .4, smell: .42 }, n: 35, tags: ['s_construction', 's_car', 'o_exhaust'] },
    { name: '住宅地の路地', di: 8, dj: 0, r: 2.5, base: { sound: .22, crowd: .16, light: .3, smell: .2 }, n: 50, tags: ['s_birds', 's_quiet', 'o_none', 'l_dark'] },
    { name: '川沿いの道', di: 9, dj: -6, r: 2.5, base: { sound: .18, crowd: .14, light: .3, smell: .22 }, n: 40, tags: ['s_birds', 's_quiet', 'o_none', 'l_sun'] },
    { name: '公園', di: -6, dj: 5, r: 2, base: { sound: .28, crowd: .32, light: .34, smell: .25 }, n: 45, tags: ['s_birds', 's_voices', 'o_none', 'l_sun'] }
  ];
  function rush(h, d) {
    if (d === 'we') return h < 9 ? .25 : h < 12 ? .65 : h < 18 ? .9 : h < 21 ? .6 : .2;
    return h < 6 ? .1 : h < 7 ? .45 : h < 9 ? 1 : h < 12 ? .55 : h < 14 ? .8 : h < 17 ? .55 : h < 19 ? .95 : h < 22 ? .5 : .2;
  }
  function demoVal(base, m, h, d) {
    const f = m === 'light' ? (h >= 17 || h < 6 ? 1.25 : .8) : m === 'smell' ? ((h >= 11 && h <= 13) || (h >= 17 && h <= 20) ? 1.3 : .75) : (.4 + rush(h, d) * .75);
    return clamp(base[m] * f);
  }
  const demoCache = {};
  // デモのイベント当日（作り物）。events.json の日付と合わせてある
  const DEMO_EVENT_DAYS = { yokogawa: [{ date: [2026, 7, 8], spot: '川沿いの道', from: 14, to: 21 }] };
  function demoRows(area) {
    area = area || 'yokogawa';
    if (demoCache[area]) return demoCache[area];
    const rnd = mulberry32(area === 'yokogawa' ? 20261213 : 20261214), out = [];
    const now = Date.now(), C0 = AREAS[area].center, SP = area === 'yokogawa' ? DEMO_SPOTS : DEMO_SPOTS_MUKAINADA;
    (DEMO_EVENT_DAYS[area] || []).forEach((ev, ei) => {
      const s = SP.find(x => x.name === ev.spot);
      for (let n = 0; n < 40; n++) {
        const hour = ev.from + Math.floor(rnd() * (ev.to - ev.from + 1));
        const t = new Date(ev.date[0], ev.date[1], ev.date[2], hour, Math.floor(rnd() * 60));
        const i = Math.round((rnd() - .5) * 4), j = Math.round((rnd() - .5) * 4);
        const p = snap(C0[0] + (s.di + i) * LAT, C0[1] + (s.dj + j) * LNG);
        const hi = () => Math.min(3, 2 + Math.round(rnd() * 1.2));
        out.push({ id: 'demo-ev' + ei + '-' + n, place: s.name, recorded_at: t.toISOString(), weekday: t.getDay(), hour,
          avg_dbfs: +(-48 + rnd() * 12).toFixed(1), est_avg_db: null, crowd: hi(), light: hour >= 18 ? 3 : 2, smell: hi(), feel: hi(), audio_path: null,
          cell_lat: p.lat, cell_lng: p.lng, tags: ['s_music', 's_voices', 'o_food'].filter(() => rnd() < .6) });
      }
    });
    SP.forEach((s, si) => {
      const cells = [];
      for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) { const d = Math.hypot(i, j); if (d <= s.r) cells.push({ i, j, k: 1 - d / (s.r + 1.2) }); }
      for (let n = 0; n < s.n; n++) {
        const c = cells[Math.floor(rnd() * cells.length)];
        const we = rnd() < .32, wdNum = we ? (rnd() < .5 ? 0 : 6) : 1 + Math.floor(rnd() * 5);
        const hour = Math.min(23, 6 + Math.floor(Math.pow(rnd(), .9) * 18));
        const dType = we ? 'we' : 'wd';
        const daysAgo = Math.floor(rnd() * 8) * 7 + ((new Date(now).getDay() - wdNum + 7) % 7);
        const t = new Date(now - daysAgo * 864e5); t.setHours(hour, Math.floor(rnd() * 60), 0, 0);
        const v = m => clamp(demoVal(s.base, m, hour, dType) * (.55 + .45 * c.k) + (rnd() - .5) * .18);
        const p = snap(C0[0] + (s.di + c.i) * LAT, C0[1] + (s.dj + c.j) * LNG);
        const lvl = x => Math.max(1, Math.min(3, Math.round(1 + x * 2 + (rnd() - .5) * .6)));
        const tags = s.tags.filter(() => rnd() < .35);
        out.push({
          id: 'demo-' + area + si + '-' + n, place: rnd() < .85 ? s.name : null, recorded_at: t.toISOString(), weekday: wdNum, hour,
          avg_dbfs: +(SOUND_LO + v('sound') * (SOUND_HI - SOUND_LO) + (rnd() - .5) * 3).toFixed(1), est_avg_db: null,
          crowd: lvl(v('crowd')), light: lvl(v('light')), smell: lvl(v('smell')), feel: lvl(v('sound') - .1), audio_path: null,
          cell_lat: p.lat, cell_lng: p.lng, tags: tags.length ? tags : null
        });
      }
    });
    demoCache[area] = out;
    return out;
  }

  // ===== 道路の形（OpenStreetMap / Overpass） =====
  const ROAD_W = { trunk: 8, primary: 7, secondary: 6, tertiary: 5, unclassified: 4, residential: 4, living_street: 3.5, pedestrian: 4, service: 2.5, footway: 2.5, path: 2.5, cycleway: 2.5, steps: 2 };
  const roadBbox = c => [c[0] - 0.0075, c[1] - 0.0095, c[0] + 0.0075, c[1] + 0.0095];
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  function parseOverpass(json) {
    return (json.elements || []).filter(e => e.type === 'way' && e.geometry && e.geometry.length > 1)
      .map(e => ({ w: ROAD_W[e.tags && e.tags.highway] || 2, pts: e.geometry.map(g => [+g.lat.toFixed(6), +g.lon.toFixed(6)]) }));
  }
  async function loadRoads(area) {
    area = area || 'yokogawa';
    const ROAD_KEY = 'ysm.roads.v2.' + area;
    try {
      const c = JSON.parse(localStorage.getItem(ROAD_KEY) || 'null');
      if (c && Date.now() - c.t < 30 * 864e5 && c.ways && c.ways.length) return c.ways;
    } catch (e) { /* 壊れていたら取り直す */ }
    const [s, w, n, e] = roadBbox(AREAS[area].center);
    const q = '[out:json][timeout:25];way["highway"~"^(' + Object.keys(ROAD_W).join('|') + ')$"](' + [s, w, n, e].join(',') + ');out geom;';
    let lastErr = null;
    for (const ep of OVERPASS) {
      try {
        const res = await fetch(ep, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const ways = parseOverpass(await res.json());
        if (!ways.length) throw new Error('道路が0本');
        try { localStorage.setItem(ROAD_KEY, JSON.stringify({ t: Date.now(), ways })); } catch (err) { /* 容量不足は無視 */ }
        return ways;
      } catch (err) { lastErr = err; }
    }
    throw lastErr || new Error('道路を読み込めませんでした');
  }

  // 道を約20mごとに区切り、近くのマスの値で色を決める
  function buildSegments(ways) {
    const segs = [];
    ways.forEach(way => {
      for (let i = 1; i < way.pts.length; i++) {
        const a = way.pts[i - 1], b = way.pts[i];
        const len = Math.hypot((b[0] - a[0]) * 111000, (b[1] - a[1]) * 92000);
        const k = Math.max(1, Math.ceil(len / 20));
        for (let j = 0; j < k; j++) {
          const p = [a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k], q = [a[0] + (b[0] - a[0]) * (j + 1) / k, a[1] + (b[1] - a[1]) * (j + 1) / k];
          segs.push({ a: p, b: q, mlat: (p[0] + q[0]) / 2, mlng: (p[1] + q[1]) / 2, w: way.w, v: null, al: 0 });
        }
      }
    });
    const G = 0.002, grid = new Map();
    segs.forEach((s, i) => { const k = Math.floor(s.mlat / G) + ':' + Math.floor(s.mlng / G); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
    return {
      segs,
      query(s, w, n, e) {
        const out = [];
        for (let y = Math.floor(s / G); y <= Math.floor(n / G); y++) for (let x = Math.floor(w / G); x <= Math.floor(e / G); x++) { const l = grid.get(y + ':' + x); if (l) l.forEach(i => out.push(segs[i])); }
        return out;
      }
    };
  }
  function colorSegments(ways, cellVals, index) {
    index = index && index._ways === ways ? index : Object.assign(buildSegments(ways), { _ways: ways });
    const R = 60, cv = cellVals.filter(c => c.v != null);
    index.segs.forEach(s => {
      let ws = 0, vs = 0, dmin = 1e9, conf = 0;
      for (let i = 0; i < cv.length; i++) {
        const c = cv[i], dy = (s.mlat - c.lat) * 111000; if (dy > R || dy < -R) continue;
        const dx = (s.mlng - c.lng) * 92000; if (dx > R || dx < -R) continue;
        const d = Math.sqrt(dx * dx + dy * dy); if (d > R) continue;
        if (d < dmin) { dmin = d; conf = c.conf; }
        const w = c.conf / (d * d + 100); ws += w; vs += w * c.v;
      }
      s.v = ws ? vs / ws : null;
      s.al = ws ? Math.max(0, 1 - dmin / R) * (.5 + .5 * conf) : 0;
    });
    return index;
  }

  const api = { LEVELS, levelOf, predictCells, predictArea, predictDay, eventsOn, eventActive, eventSpan, dayTypeOfDate, distM, AREAS, AREA_RADIUS, areaOf, BANDS, bandValue, quietest, dayCompare, localDate, CENTER, LAT, LNG, STOPS, rgb, color, clamp, esc, M, METRICS, word, TAG_GROUPS, TAG_LABEL, snap, dayType, soundNorm, norm,
    buildModel, cellValue, spotValue, areaValue, spotDayAvg, nearestSpot, tagCounts, demoRows, DEMO_SPOTS, loadRoads, parseOverpass, buildSegments, colorSegments, roadBbox };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SensoryCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
