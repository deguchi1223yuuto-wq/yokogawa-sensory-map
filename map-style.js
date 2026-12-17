// 背景の地図の見た目（MapLibre 用のスタイル）
// データ：OpenFreeMap（OpenMapTiles の形式、OpenStreetMap のデータ）。鍵はいらない。
// 目標：Appleマップのように静かで、道案内の線や印がいちばん目立つこと。
(function () {
  const NAME = ['coalesce', ['get', 'name:ja'], ['get', 'name']];
  const FONT = ['Noto Sans Regular'];
  const ATTR = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> '
    + '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">&copy; OpenMapTiles</a> '
    + '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">&copy; OpenStreetMap 協力者</a>';

  const PAL = {
    light: {
      bg: '#f6f5f2', park: '#d7ecd0', wood: '#d3e8c9', water: '#a9d3f3', waterLine: '#a9d3f3',
      hospital: '#fbe9e8', school: '#f4efdf', sand: '#f1ecdc',
      building: '#e9e6e1', buildingLine: '#dcd8d1',
      casing: '#d8d4cc', road: '#ffffff', major: '#ffffff', majorCasing: '#cfcac0',
      motorway: '#fbd98c', motorwayCasing: '#e3b95c', path: '#dcd8d0', rail: '#c4c0b8',
      text: '#5f6368', textStrong: '#3c4043', halo: '#ffffff', waterText: '#4a84b5', station: '#2f63b0', poi: '#8a857e'
    },
    dark: {
      bg: '#1c1d1f', park: '#1f2b22', wood: '#1f2a21', water: '#1d3147', waterLine: '#1d3147',
      hospital: '#2a2223', school: '#29271f', sand: '#29271f',
      building: '#2a2b2e', buildingLine: '#323337',
      casing: '#2b2c2f', road: '#3b3c40', major: '#46474c', majorCasing: '#2b2c2f',
      motorway: '#5c4e2e', motorwayCasing: '#3c3424', path: '#34353a', rail: '#45464b',
      text: '#a7abb0', textStrong: '#d3d5d8', halo: '#1c1d1f', waterText: '#6f9fc8', station: '#7fa8e8', poi: '#8d9095'
    }
  };

  // ズームに合わせた線の太さ（z12 → z20）
  const w = (a, b) => ['interpolate', ['exponential', 1.6], ['zoom'], 12, a, 20, b];
  const MAJOR = ['motorway', 'trunk', 'primary'];
  const MID = ['secondary', 'tertiary'];
  const MINOR = ['minor', 'service'];

  function style(dark) {
    const c = dark ? PAL.dark : PAL.light;
    const roadLayers = [];
    // 橋・ふつう・トンネルを順に。トンネルは薄く。
    [['tunnel', 0.5], ['', 1], ['bridge', 1]].forEach(([br, op]) => {
      const brf = br ? ['==', ['get', 'brunnel'], br] : ['!', ['in', ['get', 'brunnel'], ['literal', ['bridge', 'tunnel']]]];
      const id = br || 'road';
      const f = cls => ['all', brf, ['in', ['get', 'class'], ['literal', cls]]];
      roadLayers.push(
        { id: id + '-path', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 15, filter: f(['path', 'track']),
          layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.path, 'line-width': w(0.5, 2.5), 'line-opacity': op } },
        { id: id + '-minor-case', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 13, filter: f(MINOR),
          layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.casing, 'line-width': w(1, 16), 'line-opacity': op } },
        { id: id + '-mid-case', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: f(MID),
          layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.majorCasing, 'line-width': w(2, 24), 'line-opacity': op } },
        { id: id + '-major-case', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: f(['trunk', 'primary']),
          layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.majorCasing, 'line-width': w(3, 30), 'line-opacity': op } },
        { id: id + '-mw-case', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: f(['motorway']),
          layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.motorwayCasing, 'line-width': w(3, 30), 'line-opacity': op } },
        { id: id + '-minor', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 13, filter: f(MINOR),
          layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.road, 'line-width': w(0.5, 13), 'line-opacity': op } },
        { id: id + '-mid', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: f(MID),
          layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.major, 'line-width': w(1.2, 20), 'line-opacity': op } },
        { id: id + '-major', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: f(['trunk', 'primary']),
          layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.major, 'line-width': w(2, 26), 'line-opacity': op } },
        { id: id + '-mw', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: f(['motorway']),
          layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.motorway, 'line-width': w(2, 26), 'line-opacity': op } }
      );
    });
    return {
      version: 8,
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: { omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: ATTR } },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': c.bg } },
        { id: 'wood', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest', 'grass', 'farmland']]], paint: { 'fill-color': c.wood, 'fill-opacity': 0.8 } },
        { id: 'sand', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'sand'], paint: { 'fill-color': c.sand } },
        { id: 'landuse-hospital', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: ['==', ['get', 'class'], 'hospital'], paint: { 'fill-color': c.hospital } },
        { id: 'landuse-school', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: ['in', ['get', 'class'], ['literal', ['school', 'university', 'college', 'kindergarten']]], paint: { 'fill-color': c.school } },
        { id: 'landuse-park', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: ['in', ['get', 'class'], ['literal', ['park', 'cemetery', 'pitch', 'playground', 'garden']]], paint: { 'fill-color': c.park } },
        { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: { 'fill-color': c.park } },
        { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': c.water, 'fill-antialias': true } },
        { id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', filter: ['!=', ['get', 'brunnel'], 'tunnel'],
          layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.waterLine, 'line-width': w(0.8, 8) } },
        { id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 14,
          paint: { 'fill-color': c.building, 'fill-outline-color': c.buildingLine, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } },
        ...roadLayers,
        { id: 'rail', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: ['all', ['==', ['get', 'class'], 'rail'], ['!=', ['get', 'brunnel'], 'tunnel']],
          paint: { 'line-color': c.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 18, 3] } },
        { id: 'rail-dash', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 15, filter: ['all', ['==', ['get', 'class'], 'rail'], ['!=', ['get', 'brunnel'], 'tunnel']],
          paint: { 'line-color': c.bg, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 1, 18, 1.8], 'line-dasharray': [3, 3] } },
        { id: 'water-name', type: 'symbol', source: 'omt', 'source-layer': 'water_name', minzoom: 13,
          layout: { 'text-field': NAME, 'text-font': FONT, 'text-size': 12, 'symbol-placement': 'point' },
          paint: { 'text-color': c.waterText, 'text-halo-color': c.halo, 'text-halo-width': 1.2 } },
        { id: 'waterway-name', type: 'symbol', source: 'omt', 'source-layer': 'waterway', minzoom: 14, filter: ['has', 'name'],
          layout: { 'text-field': NAME, 'text-font': FONT, 'text-size': 12, 'symbol-placement': 'line', 'symbol-spacing': 400 },
          paint: { 'text-color': c.waterText, 'text-halo-color': c.halo, 'text-halo-width': 1.2 } },
        { id: 'road-name', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 15,
          filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']]],
          layout: { 'text-field': NAME, 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 15, 10, 18, 12], 'symbol-placement': 'line', 'symbol-spacing': 350, 'text-pitch-alignment': 'viewport' },
          paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.5 } },
        { id: 'poi', type: 'symbol', source: 'omt', 'source-layer': 'poi', minzoom: 16,
          filter: ['all', ['has', 'name'], ['!=', ['get', 'class'], 'railway'], ['<=', ['get', 'rank'], 25]],
          layout: { 'text-field': NAME, 'text-font': FONT, 'text-size': 11, 'text-max-width': 8, 'text-padding': 6 },
          paint: { 'text-color': c.poi, 'text-halo-color': c.halo, 'text-halo-width': 1.2 } },
        { id: 'station', type: 'symbol', source: 'omt', 'source-layer': 'poi', minzoom: 13,
          filter: ['all', ['==', ['get', 'class'], 'railway'], ['has', 'name']],
          layout: { 'text-field': NAME, 'text-font': FONT, 'text-size': 12, 'text-max-width': 8 },
          paint: { 'text-color': c.station, 'text-halo-color': c.halo, 'text-halo-width': 1.5 } },
        { id: 'place', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 11,
          filter: ['in', ['get', 'class'], ['literal', ['suburb', 'quarter', 'neighbourhood', 'town', 'village', 'city']]],
          layout: { 'text-field': NAME, 'text-font': FONT, 'text-size': ['match', ['get', 'class'], 'city', 16, 'town', 14, 'suburb', 14, 13], 'text-max-width': 7, 'text-padding': 8 },
          paint: { 'text-color': c.textStrong, 'text-halo-color': c.halo, 'text-halo-width': 1.5, 'text-opacity': 0.85 } }
      ]
    };
  }
  window.QuietMap = { style, attribution: ATTR };
})();
