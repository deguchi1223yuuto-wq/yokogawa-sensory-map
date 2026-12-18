// 道案内の中身：OpenStreetMap の道のつながり、国土地理院の標高から出す坂、条件に合わせた道選び
// ブラウザでも node でも動く（node では fetch と画像の読み込みを外から渡す）
(function (root) {
  'use strict';

  // ===== 条件（プロフィール） =====
  // speed: m/秒、slopeOk: これ以下はふつう、slopeHard: これを超えると大きく避ける、slopeMax: これを超えると通らない（%）
  const PROFILES = {
    wheelchair: { name: '車椅子（手動）', short: '車椅子', speed: 0.9, steps: 'no', slopeOk: 5, slopeHard: 8, slopeMax: 12, surface: 4, kerb: 'no' },
    ewheelchair: { name: '車椅子（電動）', short: '電動車椅子', speed: 1.1, steps: 'no', slopeOk: 8, slopeHard: 10, slopeMax: 15, surface: 3, kerb: 'no' },
    stroller: { name: 'ベビーカー', short: 'ベビーカー', speed: 1.0, steps: 'avoid', slopeOk: 6, slopeHard: 10, slopeMax: 99, surface: 2.5, kerb: 'avoid' },
    cane: { name: 'つえ・ゆっくり歩く', short: 'ゆっくり', speed: 0.8, steps: 'avoid', slopeOk: 6, slopeHard: 10, slopeMax: 99, surface: 2, kerb: 'ok' },
    vision: { name: '目が見えにくい', short: '目', speed: 1.0, steps: 'ok', slopeOk: 99, slopeHard: 99, slopeMax: 99, surface: 1.5, kerb: 'ok', tactile: true },
    sensory: { name: '音や人混みがつらい', short: '感覚', speed: 1.1, steps: 'ok', slopeOk: 99, slopeHard: 99, slopeMax: 99, surface: 1, kerb: 'ok', sensory: true },
    none: { name: 'とくになし', short: 'ふつう', speed: 1.2, steps: 'ok', slopeOk: 99, slopeHard: 99, slopeMax: 99, surface: 1, kerb: 'ok' }
  };
  // いくつか選んだときは、いちばん厳しい条件にそろえる
  function mergeProfiles(keys) {
    keys = (keys || []).filter(k => PROFILES[k] && k !== 'none');
    if (!keys.length) return Object.assign({ keys: ['none'] }, PROFILES.none);
    const order = { ok: 0, avoid: 1, no: 2 };
    const ps = keys.map(k => PROFILES[k]);
    const pick = (f, worst) => ps.reduce((a, p) => worst(a, p[f]), ps[0][f]);
    const stricter = (a, b) => order[b] > order[a] ? b : a;
    return {
      keys, name: ps.map(p => p.short).join('・'),
      speed: Math.min(...ps.map(p => p.speed)),
      steps: pick('steps', stricter), kerb: pick('kerb', stricter),
      slopeOk: Math.min(...ps.map(p => p.slopeOk)), slopeHard: Math.min(...ps.map(p => p.slopeHard)), slopeMax: Math.min(...ps.map(p => p.slopeMax)),
      surface: Math.max(...ps.map(p => p.surface)), tactile: ps.some(p => p.tactile), sensory: ps.some(p => p.sensory)
    };
  }

  // ===== 距離など =====
  const R_EARTH = 6371000, rad = d => d * Math.PI / 180;
  function dist(a, b) { // [lat,lng]
    const x = rad(b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2)), y = rad(b[0] - a[0]);
    return Math.sqrt(x * x + y * y) * R_EARTH;
  }

  // ===== OpenStreetMap から道のつながりを読む =====
  const WALK_HW = ['footway', 'pedestrian', 'path', 'steps', 'living_street', 'residential', 'service', 'unclassified', 'tertiary', 'secondary', 'primary', 'trunk',
    'tertiary_link', 'secondary_link', 'primary_link', 'trunk_link', 'track', 'cycleway', 'corridor', 'elevator', 'platform', 'road'];
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  function bboxOf(center, r) { const dLat = r / 111000, dLng = r / (111000 * Math.cos(rad(center[0]))); return [center[0] - dLat, center[1] - dLng, center[0] + dLat, center[1] + dLng]; }
  function graphQuery(bb) {
    const b = bb.map(v => v.toFixed(5)).join(',');
    return '[out:json][timeout:90];(way["highway"~"^(' + WALK_HW.join('|') + ')$"](' + b + ');)->.w;.w out body;node(w.w);out body;'
      + '(nwr["wheelchair"](' + b + ');nwr["amenity"="toilets"](' + b + ');nwr["railway"~"^(station|tram_stop|halt)$"](' + b + ');nwr["highway"="elevator"](' + b + ');'
      + ['amenity', 'shop', 'tourism', 'leisure', 'healthcare', 'office', 'craft', 'building'].map(k => 'nwr["name"]["' + k + '"](' + b + ');').join('') + ');out center tags;';
  }
  async function overpass(q, fetchFn) {
    fetchFn = fetchFn || root.fetch.bind(root);
    let lastErr = null;
    for (const ep of OVERPASS) {
      try {
        // つながらない配信元で長く待たないよう、40秒で次へ
        const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, timer = ctl ? setTimeout(() => ctl.abort(), 40000) : null;
        let res;
        try { res = await fetchFn(ep, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl ? ctl.signal : undefined }); }
        finally { if (timer) clearTimeout(timer); }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const js = JSON.parse(await res.text());
        if (js.remark && /error/i.test(js.remark)) throw new Error(js.remark);
        return js;
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('地図のデータを読み込めませんでした');
  }

  // Overpass の結果から、道のつながり（節点と辺）と、地図に出す場所を作る
  function buildGraph(json) {
    const nodes = new Map(), ways = [], pois = [];
    (json.elements || []).forEach(e => {
      if (e.type === 'node' && e.lat != null) {
        const old = nodes.get(e.id);
        nodes.set(e.id, { id: e.id, lat: e.lat, lng: e.lon, tags: Object.assign({}, old && old.tags, e.tags || {}) });
      }
    });
    (json.elements || []).forEach(e => {
      if (e.type === 'way' && e.nodes && e.tags && e.tags.highway && !e.center) ways.push(e);
      const t = e.tags || {};
      if ((e.center || (e.type === 'node' && e.lat != null)) && (t.wheelchair || t.amenity === 'toilets' || t.railway || t.highway === 'elevator' || t.name)) {
        const c = e.center || { lat: e.lat, lon: e.lon };
        if (!t.highway || t.highway === 'elevator' || t.railway) pois.push({ id: e.type + e.id, lat: c.lat, lng: c.lon, tags: t });
      }
    });
    const seenPoi = new Set(); const poiList = pois.filter(p => !seenPoi.has(p.id) && seenPoi.add(p.id));
    const edges = [], adj = new Map();
    const addAdj = (a, i) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push(i); };
    ways.forEach(w => {
      const t = w.tags;
      if (t.access === 'private' || t.access === 'no' || t.foot === 'no' || t.area === 'yes') return;
      const oneway = false; // 歩く人には一方通行はない
      for (let i = 1; i < w.nodes.length; i++) {
        const a = nodes.get(w.nodes[i - 1]), b = nodes.get(w.nodes[i]);
        if (!a || !b) continue;
        const len = dist([a.lat, a.lng], [b.lat, b.lng]);
        if (len < 0.01) continue;
        const idx = edges.length;
        edges.push({ a: a.id, b: b.id, len, way: w.id, tags: t, grade: null, gradeSrc: null, rise: 0 });
        addAdj(a.id, idx); if (!oneway) addAdj(b.id, idx);
      }
    });
    return { nodes, edges, adj, pois: poiList };
  }

  // ===== 国土地理院の標高タイル（PNG） =====
  // https://maps.gsi.go.jp/development/demtile.html の決まりで値を読む
  const DEM = [{ id: 'dem5a_png', z: 15 }, { id: 'dem5b_png', z: 15 }, { id: 'dem_png', z: 14 }];
  function demUrl(src, x, y) { return 'https://cyberjapandata.gsi.go.jp/xyz/' + src.id + '/' + src.z + '/' + x + '/' + y + '.png'; }
  function decodeDem(r, g, b) {
    const x = r * 65536 + g * 256 + b;
    if (x === 8388608) return null; // 値なし
    return (x < 8388608 ? x : x - 16777216) * 0.01;
  }
  function tileXY(lat, lng, z) {
    const n = Math.pow(2, z), x = (lng + 180) / 360 * n;
    const s = Math.sin(rad(lat)), y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
    return { x, y };
  }
  // loadTile(url) は 256x256 の RGBA（Uint8ClampedArray）か null を返す関数
  function makeDemSampler(loadTile) {
    const cache = new Map();
    async function tile(src, x, y) {
      const k = src.id + '/' + x + '/' + y;
      if (!cache.has(k)) cache.set(k, loadTile(demUrl(src, x, y)).catch(() => null));
      return cache.get(k);
    }
    async function sample(lat, lng) {
      for (const src of DEM) {
        const p = tileXY(lat, lng, src.z), tx = Math.floor(p.x), ty = Math.floor(p.y);
        const data = await tile(src, tx, ty);
        if (!data) continue;
        const px = Math.min(255, Math.floor((p.x - tx) * 256)), py = Math.min(255, Math.floor((p.y - ty) * 256)), o = (py * 256 + px) * 4;
        const h = decodeDem(data[o], data[o + 1], data[o + 2]);
        if (h != null) return h;
      }
      return null;
    }
    return { sample, cache };
  }

  // 辺ごとの坂（%）を出す。短い辺は標高の細かい揺れで大きく出やすいので、同じ道の前後を合わせて20m以上で見る
  const isBridge = t => t.bridge && t.bridge !== 'no' || t.tunnel && t.tunnel !== 'no' || t.covered === 'yes' || t.highway === 'elevator' || t.highway === 'corridor' || (t.layer && +t.layer !== 0);
  function parseIncline(v) {
    if (!v) return null;
    const m = String(v).match(/-?\d+(\.\d+)?/);
    if (m && /%|°/.test(v)) return Math.abs(/°/.test(v) ? Math.tan(rad(+m[0])) * 100 : +m[0]);
    if (m) return Math.abs(+m[0]);
    return null; // up/down だけでは角度がわからない
  }
  async function computeGrades(graph, sampler, onProgress) {
    const { nodes, edges } = graph;
    const ids = [...new Set(edges.flatMap(e => [e.a, e.b]))];
    let done = 0;
    // 同じタイルを順に読むので、まとめて待つ
    await Promise.all(ids.map(async id => {
      const n = nodes.get(id); n.h = await sampler.sample(n.lat, n.lng);
      if (onProgress && ++done % 500 === 0) onProgress(done / ids.length);
    }));
    // 道ごとに並べる
    const byWay = new Map();
    edges.forEach((e, i) => { if (!byWay.has(e.way)) byWay.set(e.way, []); byWay.get(e.way).push(i); });
    byWay.forEach(list => {
      const t = edges[list[0]].tags;
      const inc = parseIncline(t.incline);
      if (inc != null) { list.forEach(i => { edges[i].grade = inc; edges[i].gradeSrc = 'osm'; }); return; }
      if (isBridge(t)) {
        // 橋・地下道・屋内：地面の標高は使えないので、両端の差を全長でならす
        const first = nodes.get(edges[list[0]].a), last = nodes.get(edges[list[list.length - 1]].b);
        const L = list.reduce((s, i) => s + edges[i].len, 0);
        const g = first.h != null && last.h != null && L > 0 ? Math.abs(last.h - first.h) / L * 100 : null;
        list.forEach(i => { edges[i].grade = g == null ? null : Math.min(g, 15); edges[i].gradeSrc = 'bridge'; });
        return;
      }
      // 道に沿った距離と標高の並び
      const pts = [{ d: 0, h: nodes.get(edges[list[0]].a).h }];
      let d = 0; list.forEach(i => { d += edges[i].len; pts.push({ d, h: nodes.get(edges[i].b).h }); });
      const hAt = x => { // 直線でつないだ標高
        for (let k = 1; k < pts.length; k++) if (x <= pts[k].d || k === pts.length - 1) {
          const a = pts[k - 1], b = pts[k]; if (a.h == null || b.h == null) return a.h != null ? a.h : b.h;
          const f = b.d > a.d ? (x - a.d) / (b.d - a.d) : 0; return a.h + (b.h - a.h) * Math.max(0, Math.min(1, f));
        }
        return null;
      };
      const W = 20, total = d;
      let pos = 0;
      list.forEach((i, k) => {
        const e = edges[i], s = pos, t2 = pos + e.len; pos = t2;
        const mid = (s + t2) / 2, half = Math.max(e.len, W) / 2;
        const x0 = Math.max(0, mid - half), x1 = Math.min(total, mid + half);
        const h0 = hAt(x0), h1 = hAt(x1);
        if (h0 == null || h1 == null || x1 - x0 < 5) { e.grade = null; e.gradeSrc = null; return; }
        e.grade = Math.min(30, Math.abs(h1 - h0) / (x1 - x0) * 100); e.gradeSrc = 'dem';
      });
    });
    return graph;
  }

  // ===== 道の評価 =====
  const BAD_SURFACE = { gravel: 3, fine_gravel: 2, unpaved: 3, dirt: 4, ground: 4, grass: 5, sand: 5, mud: 6, cobblestone: 2.5, sett: 2, pebblestone: 4, woodchips: 4, wood: 1.3 };
  const BAD_SMOOTH = { bad: 2, very_bad: 3, horrible: 5, very_horrible: 8, impassable: 99 };
  // 路面：OpenStreetMap に書いてあればそれ、なければ道の種類から推定（日本の街なかの道はほぼ舗装）
  const PAVED = { asphalt: 1, concrete: 1, 'concrete:plates': 1, 'concrete:lanes': 1, paved: 1, paving_stones: 1, metal: 1, rubber: 1, tartan: 1, artificial_turf: 1, chipseal: 1 };
  const ROUGH = { sett: 1, cobblestone: 1, unhewn_cobblestone: 1, wood: 1, fine_gravel: 1, compacted: 1, grass_paver: 1 };
  function surfaceOf(t) {
    if (t.surface) {
      const v = String(t.surface).split(';')[0];
      return { cls: PAVED[v] ? 'paved' : ROUGH[v] ? 'rough' : BAD_SURFACE[v] ? 'unpaved' : 'paved', src: 'osm' };
    }
    if (t.highway === 'track' || t.highway === 'path' || t.highway === 'bridleway') return { cls: 'unpaved', src: 'est' };
    return { cls: 'paved', src: 'est' };
  }
  // 歩く場所：歩行者の道／歩道あり／車と同じ道。書いていなければ道の種類から推定
  const WALKONLY = { footway: 1, pedestrian: 1, path: 1, steps: 1, corridor: 1, elevator: 1, platform: 1, cycleway: 1, living_street: 0 };
  function walkwayOf(t) {
    if (WALKONLY[t.highway]) return { cls: 'walk', src: 'osm' };
    const sw = t.sidewalk || t['sidewalk:both'] || t['sidewalk:left'] || t['sidewalk:right'];
    if (sw) return { cls: /^(no|none)$/.test(sw) ? 'shared' : 'sidewalk', src: 'osm' };
    if (/^(primary|secondary|trunk|tertiary)/.test(t.highway)) return { cls: 'sidewalk', src: 'est' };
    return { cls: 'shared', src: 'est' };
  }
  // 辺ごとの「通りにくさ」。Infinity は通れない。warn は道のカードに出す注意
  // ===== まち歩き調査の結果（実測）を道に重ねる =====
  // surf: survey_surface の行、snd: survey_sound の行（どちらも lat1,lng1,lat2,lng2 を持つ約10mの区間）
  // 辺に沿って約8mごとに、向きの合う10m以内の区間を探し、辺の半分以上が重なれば e.meas に入れる
  function applyMeasured(graph, surf, snd) {
    const cell = 0.0005, grid = new Map();
    const put = (r, kind) => { const m = [(r.lat1 + r.lat2) / 2, (r.lng1 + r.lng2) / 2], k = Math.floor(m[0] / cell) + ':' + Math.floor(m[1] / cell); if (!grid.has(k)) grid.set(k, []); grid.get(k).push({ r, kind }); };
    (surf || []).forEach(r => { if (r.status === 'checked' && r.surface) put(r, 's'); });
    (snd || []).forEach(r => put(r, 'n'));
    if (!grid.size) return 0;
    const brg = (a, b) => Math.atan2(rad(b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2)), rad(b[0] - a[0])) * 180 / Math.PI;
    const adiff = (x, y) => { let d = Math.abs(x - y) % 180; return d > 90 ? 180 - d : d; };
    const dseg = (pt, r) => { const cs = Math.cos(rad(pt[0])), ax = r.lng1 * cs, ay = r.lat1, bx = r.lng2 * cs, by = r.lat2, px = pt[1] * cs, py = pt[0], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      const u = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0; return dist(pt, [ay + u * dy, (ax + u * dx) / cs]); };
    let n = 0;
    graph.edges.forEach(e => {
      const A = graph.nodes.get(e.a), B = graph.nodes.get(e.b), a = [A.lat, A.lng], b = [B.lat, B.lng], dir = brg(a, b);
      const k = Math.max(1, Math.round(e.len / 8)); let hitS = 0, hitN = 0; const vS = {}, vW = {}, fl = { tactile: 0, step: 0, narrow: 0 }, dbs = []; let peaks = 0;
      for (let i = 0; i <= k; i++) {
        const pt = [a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k], gy = Math.floor(pt[0] / cell), gx = Math.floor(pt[1] / cell);
        let bs = null, bn = null, ds = 10, dn = 10;
        for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) (grid.get((gy + y) + ':' + (gx + x)) || []).forEach(o => {
          const d = dseg(pt, o.r); if (d > (o.kind === 's' ? ds : dn) || adiff(dir, brg([o.r.lat1, o.r.lng1], [o.r.lat2, o.r.lng2])) > 35) return;
          if (o.kind === 's') { ds = d; bs = o.r; } else { dn = d; bn = o.r; }
        });
        if (bs) { hitS++; vS[bs.surface] = (vS[bs.surface] || 0) + 1; if (bs.walkway) vW[bs.walkway] = (vW[bs.walkway] || 0) + 1; if (bs.tactile) fl.tactile++; if (bs.step) fl.step++; if (bs.narrow) fl.narrow++; }
        if (bn) { hitN++; const v = bn.quiet_seconds >= 10 && bn.quiet_laeq != null ? bn.quiet_laeq : bn.l50 != null ? bn.l50 : bn.laeq; if (v != null) dbs.push(v); peaks = Math.max(peaks, bn.peaks || 0); }
      }
      const top = o => Object.keys(o).sort((x, y) => o[y] - o[x])[0] || null, m = {};
      if (hitS / (k + 1) >= 0.5) Object.assign(m, { surface: top(vS), walkway: top(vW), tactile: fl.tactile / hitS >= 0.5, step: fl.step > 0, narrow: fl.narrow / hitS >= 0.34 });
      if (hitN / (k + 1) >= 0.5 && dbs.length) { m.db = 10 * Math.log10(dbs.reduce((s, v) => s + Math.pow(10, v / 10), 0) / dbs.length); m.peaks = peaks; }
      if (Object.keys(m).length) { e.meas = m; n++; } else delete e.meas;
    });
    return n;
  }
  // 実測の音（dB）を 0〜1 のにぎやかさにする（50dB で 0、80dB で 1）
  const measNoise = db => Math.max(0, Math.min(1, (db - 50) / 30));

  function edgeCost(e, prof, ctx) {
    const t = e.tags, warn = [];
    let f = 1;
    if (t.wheelchair === 'no' && prof.steps === 'no') return { cost: Infinity, warn: ['車椅子では通れない'] };
    if (t.highway === 'steps') {
      const ramp = t.ramp === 'yes' || t['ramp:wheelchair'] === 'yes' || t['ramp:stroller'] === 'yes';
      if (prof.steps === 'no' && !ramp) return { cost: Infinity, warn: ['階段'] };
      if (prof.steps === 'avoid') { f *= 6; warn.push('階段'); }
      else if (prof.steps === 'no' && ramp) { f *= 2; warn.push('階段のスロープ'); }
      else warn.push('階段');
    }
    if (t.highway === 'elevator') f *= 1.5;
    // 坂
    if (e.grade != null && prof.slopeOk < 99) {
      if (e.grade > prof.slopeMax) { if (prof.steps === 'no') return { cost: Infinity, warn: ['急な坂'] }; f *= 20; warn.push('急な坂'); }
      else if (e.grade > prof.slopeHard) { f *= 6; warn.push('急な坂'); }
      else if (e.grade > prof.slopeOk) { f *= 1 + (e.grade - prof.slopeOk) / (prof.slopeHard - prof.slopeOk) * 2; warn.push('坂'); }
    }
    // 路面
    const M = e.meas || {};
    if (M.surface) {
      // まち歩き調査で写真を見て確かめた路面
      const bad = M.surface === 'unpaved' ? 3.5 : M.surface === 'rough' ? 2 : 1;
      if (bad > 1) { f *= 1 + (bad - 1) * (prof.surface - 1) / 3; if (prof.surface > 1.5) warn.push('路面が悪い'); }
      if (M.step && prof.kerb !== 'ok') { f *= prof.kerb === 'no' ? 4 : 2; warn.push('段差'); }
      if (M.narrow && prof.steps !== 'ok') { f *= 2; warn.push('道がせまい'); }
      if (prof.tactile && M.tactile) f *= 0.7;
    } else {
      const sf = BAD_SURFACE[t.surface] || 1, sm = BAD_SMOOTH[t.smoothness] || 1;
      if (sf > 1 || sm > 1) { f *= 1 + (Math.max(sf, sm) - 1) * (prof.surface - 1) / 3; if (prof.surface > 1.5) warn.push('路面が悪い'); }
      if (prof.surface > 1.5 && (t.highway === 'track' || t.highway === 'path') && !t.surface) f *= 1.5;
    }
    // 車の多い道で歩道がないとき
    if (/^(primary|secondary|trunk)/.test(t.highway) && t.sidewalk === 'no' && t.footway !== 'sidewalk') { f *= 1.8; warn.push('歩道がない'); }
    if (t.highway === 'trunk' || t.highway === 'trunk_link') f *= 1.3;
    // 点字ブロック
    if (prof.tactile && !M.surface) { if (t.tactile_paving === 'yes') f *= 0.7; else if (t.tactile_paving === 'no') f *= 1.3; }
    // 報告（承認済み）
    if (ctx && ctx.reportPenalty) { const r = ctx.reportPenalty(e, prof); if (r) { if (r.block) return { cost: Infinity, warn: [r.label] }; f *= r.f; warn.push(r.label); } }
    // 音・人混み
    if (prof.sensory && M.db != null) { const v = measNoise(M.db); f *= 1 + Math.max(0, v - 0.35) * 3; if (v > 0.65) warn.push('にぎやか'); }
    else if (prof.sensory && ctx && ctx.sensoryAt) { const v = ctx.sensoryAt(e); if (v != null) { f *= 1 + Math.max(0, v - 0.35) * 3; if (v > 0.65) warn.push('にぎやか'); } }
    return { cost: e.len * f, warn };
  }
  // 節点の段差（縁石など）
  function nodeBlocked(n, prof) {
    const t = n.tags || {};
    if (prof.kerb === 'ok') return 0;
    const raised = t.kerb === 'raised' || (t['kerb:height'] && parseFloat(t['kerb:height']) > (t['kerb:height'].includes('cm') ? 3 : 0.03));
    if (t.barrier === 'kerb' && !t.kerb) return prof.kerb === 'no' ? 3 : 1.5;
    if (raised) return prof.kerb === 'no' ? Infinity : 3;
    if (t.wheelchair === 'no' && prof.kerb === 'no') return Infinity;
    return 0;
  }

  // ===== 道選び（ダイクストラ法） =====
  function nearestNode(graph, lat, lng, maxM) {
    let best = null, bd = maxM || 300;
    graph.adj.forEach((list, id) => { const n = graph.nodes.get(id); const d = dist([lat, lng], [n.lat, n.lng]); if (d < bd) { bd = d; best = n; } });
    return best;
  }
  function route(graph, from, to, prof, ctx) {
    const s = nearestNode(graph, from[0], from[1]), g = nearestNode(graph, to[0], to[1]);
    if (!s || !g) return { error: s ? '行き先の近くに道が見つかりません' : '出発地の近くに道が見つかりません' };
    const { edges, adj, nodes } = graph;
    const costCache = new Array(edges.length);
    const ec = i => costCache[i] || (costCache[i] = edgeCost(edges[i], prof, ctx));
    const D = new Map([[s.id, 0]]), prev = new Map(), done = new Set();
    // 小さな二分ヒープ
    const heap = [[0, s.id]];
    const push = x => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) {
      const [d, u] = pop();
      if (done.has(u)) continue; done.add(u);
      if (u === g.id) break;
      (adj.get(u) || []).forEach(i => {
        const e = edges[i], v = e.a === u ? e.b : e.a, c = ec(i).cost;
        if (!isFinite(c)) return;
        const nb = nodeBlocked(nodes.get(v), prof); if (!isFinite(nb)) return;
        const nd = d + c + nb * 10;
        if (nd < (D.has(v) ? D.get(v) : Infinity)) { D.set(v, nd); prev.set(v, [u, i]); push([nd, v]); }
      });
    }
    if (!D.has(g.id)) return { error: 'この条件で通れる道が見つかりませんでした', start: s, goal: g };
    const path = []; let cur = g.id;
    while (cur !== s.id) { const [p, i] = prev.get(cur); path.push({ edge: edges[i], i, from: p, to: cur }); cur = p; }
    path.reverse();
    return summarize(graph, path, prof, ctx, s, g, from, to);
  }
  function summarize(graph, path, prof, ctx, s, g, from, to) {
    const { nodes } = graph;
    let len = 0, maxGrade = 0, unknownGrade = 0, unknownSurface = 0, steps = 0, elevators = 0, climb = 0, descent = 0;
    const warnCount = {}, segs = [];
    const P = prof && prof.slopeOk < 99 ? prof : PROFILES.wheelchair;
    const slopeBins = [0, 0, 0, 0]; // 平ら(2%まで) / ゆるい / 少しきつい / きつい
    const surface = { paved: [0, 0], rough: [0, 0], unpaved: [0, 0] }; // [書いてある, 推定]
    const walkway = { walk: [0, 0], sidewalk: [0, 0], shared: [0, 0] };
    const measured = { surface: 0, walkway: 0, sound: 0, dbE: 0, peaks: 0 }; // まち歩き調査で確かめた長さ
    let crossings = 0, signals = 0, kerbs = 0, tactile = 0; const bridges = new Set(), tunnels = new Set();
    const prof2 = []; let d = 0; // 標高の並び [距離m, 高さm]
    const pushH = (x, h) => { if (h != null) prof2.push([Math.round(x), Math.round(h * 10) / 10]); };
    if (path.length) pushH(0, nodes.get(path[0].from).h);
    path.forEach((p, k) => {
      const e = p.edge, a = nodes.get(p.from), b = nodes.get(p.to), r = edgeCost(e, prof, ctx), t = e.tags;
      len += e.len;
      if (e.grade == null) unknownGrade += e.len;
      else {
        if (e.grade > maxGrade) maxGrade = e.grade;
        slopeBins[e.grade <= 2 ? 0 : e.grade <= P.slopeOk ? 1 : e.grade <= P.slopeHard ? 2 : 3] += e.len;
      }
      if (!t.surface) unknownSurface += e.len;
      const M = e.meas || {};
      const sf = M.surface ? { cls: M.surface, src: 'meas' } : surfaceOf(t); surface[sf.cls][sf.src === 'est' ? 1 : 0] += e.len;
      const ww = M.walkway ? { cls: M.walkway, src: 'meas' } : walkwayOf(t); walkway[ww.cls][ww.src === 'est' ? 1 : 0] += e.len;
      if (M.surface) measured.surface += e.len;
      if (M.walkway) measured.walkway += e.len;
      if (M.db != null) { measured.sound += e.len; measured.dbE += e.len * Math.pow(10, M.db / 10); measured.peaks += M.peaks || 0; }
      if (M.tactile) tactile += e.len;
      if (!M.surface && t.tactile_paving && t.tactile_paving !== 'no') tactile += e.len;
      if (t.highway === 'steps') steps++;
      if (t.highway === 'elevator') elevators++;
      if (t.bridge && t.bridge !== 'no') bridges.add(e.way);
      if ((t.tunnel && t.tunnel !== 'no') || t.covered === 'yes') tunnels.add(e.way);
      // 橋・地下道の上では地面の標高は使わない（両端の高さでつなぐ）
      const over = isBridge(t);
      if (!over && a.h != null && b.h != null) { if (b.h > a.h) climb += b.h - a.h; else descent += a.h - b.h; }
      d += e.len;
      const nextOver = k + 1 < path.length && isBridge(path[k + 1].edge.tags);
      if (!(over && nextOver)) pushH(d, b.h);
      const bt = b.tags || {};
      if (bt.highway === 'crossing' || bt.crossing || bt.highway === 'traffic_signals') { crossings++; if (bt.highway === 'traffic_signals' || bt.crossing === 'traffic_signals' || bt['crossing:signals'] === 'yes') signals++; }
      if (bt.kerb || bt.barrier === 'kerb') kerbs++;
      r.warn.forEach(w => { warnCount[w] = (warnCount[w] || 0) + e.len; });
      segs.push({ a: [a.lat, a.lng], b: [b.lat, b.lng], grade: e.grade, level: gradeLevel(e.grade, prof), warn: r.warn, tags: t });
    });
    path.forEach(p => { const n = nodes.get(p.to); if (n.tags && n.tags.highway === 'elevator') elevators++; });
    // 標高の並びは多すぎると重いので間引く
    let elev = prof2;
    if (elev.length > 120) { const st = elev.length / 120; elev = Array.from({ length: 120 }, (_, i) => prof2[Math.floor(i * st)]).concat([prof2[prof2.length - 1]]); }
    const walkFrom = dist(from, [s.lat, s.lng]), walkTo = dist(to, [g.lat, g.lng]);
    const total = len + walkFrom + walkTo;
    return { segs, len: total, minutes: Math.max(1, Math.round(total / prof.speed / 60)), maxGrade, climb, descent, steps, elevators,
      unknownGradeRatio: len ? unknownGrade / len : 0, unknownSurfaceRatio: len ? unknownSurface / len : 0, warnCount, start: s, goal: g,
      roadLen: len, slopeBins, slopeLimits: [2, P.slopeOk, P.slopeHard], surface, walkway, crossings, signals, kerbs, tactile,
      bridges: bridges.size, tunnels: tunnels.size, elev,
      measured: { surface: measured.surface, walkway: measured.walkway, sound: measured.sound, peaks: measured.peaks, db: measured.sound ? 10 * Math.log10(measured.dbE / measured.sound) : null } };
  }
  // 坂の色：0=青（ふつう）1=黄（少しきつい）2=赤（きつい・避けたい）
  function gradeLevel(gr, prof) {
    if (gr == null) return null;
    const ok = prof && prof.slopeOk < 99 ? prof.slopeOk : 5, hard = prof && prof.slopeHard < 99 ? prof.slopeHard : 8;
    return gr <= ok ? 0 : gr <= hard ? 1 : 2;
  }
  // 地図に何がどれだけ入っているか（データの量を確かめる用）
  function coverage(graph) {
    const { edges, nodes, pois } = graph;
    let len = 0, surf = 0, sidewalk = 0, tactile = 0, incline = 0, dem = 0, steps = 0, elev = 0, kerb = 0;
    edges.forEach(e => { len += e.len; if (e.tags.surface) surf += e.len; if (e.tags.footway === 'sidewalk' || e.tags.sidewalk) sidewalk += e.len;
      if (e.tags.tactile_paving) tactile += e.len; if (e.tags.incline) incline += e.len; if (e.grade != null) dem += e.len; });
    const ways = new Set(); edges.forEach(e => { if (e.tags.highway === 'steps' && !ways.has(e.way)) { ways.add(e.way); steps++; } });
    nodes.forEach(n => { const t = n.tags || {}; if (t.highway === 'elevator') elev++; if (t.kerb || t.barrier === 'kerb') kerb++; });
    const wc = pois.filter(p => p.tags.wheelchair && !p.tags.railway && p.tags.highway !== 'elevator').length;
    const named = pois.filter(p => p.tags.name && !p.tags.railway).length;
    let walkKnown = 0; edges.forEach(e => { if (walkwayOf(e.tags).src === 'osm') walkKnown += e.len; });
    return { named, km: len / 1000, edges: edges.length, walkKnown: walkKnown / len, surface: surf / len, sidewalk: sidewalk / len, tactile: tactile / len, incline: incline / len, grade: dem / len, steps, elevators: elev, kerbs: kerb, wheelchairPlaces: wc };
  }


  // tools/build-osm.js が作った小さなデータ（data/osm-*.json）から、坂の入った道のつながりを作る
  function fromCompact(c) {
    const elements = [];
    c.nodes.forEach(n => elements.push({ type: 'node', id: n[0], lat: n[1], lon: n[2], tags: n[3] }));
    c.ways.forEach(w => elements.push({ type: 'way', id: w[0], nodes: w[1], tags: w[2] || {} }));
    const g = buildGraph({ elements });
    const pos = new Map();
    g.edges.forEach(e => { const list = c.grades && c.grades[e.way]; if (!list) return; const k = pos.get(e.way) || 0; pos.set(e.way, k + 1);
      const v = list[k]; if (v != null) { e.grade = v; e.gradeSrc = e.tags.incline ? 'osm' : 'dem'; } });
    g.pois = (c.pois || []).map((p, i) => ({ id: 'p' + i, lat: p[0], lng: p[1], tags: p[2] || {} }));
    g.built = c.built;
    return g;
  }

  const api = { PROFILES, fromCompact, mergeProfiles, dist, bboxOf, graphQuery, overpass, buildGraph, decodeDem, tileXY, demUrl, makeDemSampler, computeGrades, parseIncline,
    edgeCost, nodeBlocked, nearestNode, route, gradeLevel, coverage, surfaceOf, walkwayOf, WALK_HW, applyMeasured, measNoise };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RouteCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
