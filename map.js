/* Trip Map: day board + MapLibre/TomTom 3D map + nearby saved places + in-app directions. */
(() => {
  'use strict';

  const CATS = {
    ramen:      { label: 'Ramen',              emoji: '🍜', color: '#ee482d', group: 'eat' },
    sushi:      { label: 'Sushi & Japanese',   emoji: '🍣', color: '#fc702c', group: 'eat' },
    steak:      { label: 'Yakiniku & steak',   emoji: '🥩', color: '#c2410e', group: 'eat' },
    restaurant: { label: 'Restaurants',        emoji: '🍽️', color: '#ff9740', group: 'eat' },
    cafe:       { label: 'Cafés',              emoji: '☕', color: '#aa5c22', group: 'eat' },
    dessert:    { label: 'Desserts',           emoji: '🍰', color: '#f2496d', group: 'eat' },
    bar:        { label: 'Bars & izakaya',     emoji: '🍶', color: '#a752e2', group: 'eat' },
    attraction: { label: 'Attractions',        emoji: '🎡', color: '#6a5ffc', group: 'visit' },
    landmark:   { label: 'Landmarks & views',  emoji: '🗼', color: '#37b2e4', group: 'visit' },
    temple:     { label: 'Temples & shrines',  emoji: '⛩️', color: '#df2823', group: 'visit' },
    shopping:   { label: 'Shopping',           emoji: '🛍️', color: '#59ae4b', group: 'visit' },
    thrift:     { label: 'Thrift & second-hand', emoji: '♻️', color: '#b3c200', group: 'visit' },
    hotel:      { label: 'Stays',              emoji: '🛏️', color: '#96969f', group: 'other' },
  };
  const GROUPS = [
    { id: 'all', label: 'All' },
    { id: 'eat', label: '🍴 Eat' },
    { id: 'visit', label: '📍 Visit & shop' },
  ];
  const RADII = [0.5, 1, 2, 5, 10];
  // Stop kinds, harmonised toward the seed colour (Blend.harmonize from material-color-utilities).
  const KIND_COLOR = { meal: '#e0501b', visit: '#6a5ffc', evening: '#d97a1e', transit: '#4a9a3d' };
  // Short place names for the date chips (falls back to the gate's area).
  const AREA = { 1: 'Shinjuku', 2: 'Nakano', 3: 'Setagaya', 4: 'Kamakura', 5: 'Fuji-Q', 6: 'Hakuba', 7: 'Ski day', 8: 'Ueno', 9: 'East Tokyo', 10: 'Odaiba', 11: 'Narita', 12: 'Fly home' };
  // Expressive shapes for the day badge (polar outlines, same idea as material-design-reference/material/shapes.js).
  const SHAPES = [
    (t) => 0.92 + 0.08 * Math.cos(9 * t),                                  // cookie 9
    (t) => 0.78 + 0.22 * Math.pow(Math.abs(Math.cos(2 * t)), 0.9),         // clover 4
    (t) => 0.92 + 0.08 * Math.cos(8 * t),                                  // sunny
    (t) => 0.88 + 0.12 * Math.cos(6 * t),                                  // flower
    (t) => 0.9 + 0.1 * Math.cos(4 * t),                                    // cookie 4
  ];
  function shapePath(f, size = 56, n = 96) {
    const r = size / 2, pts = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * 2 * Math.PI, k = f(t);
      pts.push(`${(r + r * k * Math.sin(t)).toFixed(2)},${(r - r * k * Math.cos(t)).toFixed(2)}`);
    }
    return `M${pts.join('L')}Z`;
  }
  const Motion = window.M3Motion || { reduced: true, spring: () => ({ easing: 'ease', duration: 1 }), animate: () => null };
  const EMPH_DEC = 'cubic-bezier(.05, .7, .1, 1)';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wide = window.matchMedia('(min-width: 840px)');

  const state = {
    days: [],
    places: [],
    dayIdx: 0,
    tab: 'plan',
    center: 'day',
    radius: null,
    cat: 'all',
    me: null,
    activeKey: null,
  };

  let map, meMarker, meWatch;
  const markerByKey = new Map();

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  function km(a, b) {
    const R = 6371, p = Math.PI / 180;
    const x = Math.sin((b.lat - a.lat) * p / 2) ** 2 + Math.cos(a.lat * p) * Math.cos(b.lat * p) * Math.sin((b.lng - a.lng) * p / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  const fmtDist = (d) => (d < 1 ? `${Math.round(d * 1000 / 10) * 10} m` : `${d.toFixed(d < 10 ? 1 : 0)} km`);
  const fmtRadius = (r) => (r < 1 ? `${r * 1000} m` : `${r} km`);
  const hasGeo = (o) => o && typeof o.lat === 'number' && typeof o.lng === 'number';
  const dirUrl = (o) => `https://www.google.com/maps/dir/?api=1&destination=${o.lat},${o.lng}`;
  const searchUrl = (p) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([p.name, p.addr].filter(Boolean).join(' '))}`;

  function jstToday() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }

  function dayLabel(d) {
    const dt = new Date(`${d.date}T00:00:00+09:00`);
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', weekday: 'short', day: 'numeric', month: 'short' }).format(dt);
  }

  const pad2 = (n) => String(n).padStart(2, '0');

  let toastTimer;
  function toast(msg) {
    const el = $('tm-toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  /** Points that describe where a day happens: its mapped stops, plus the stay. */
  function dayAnchors(i) {
    const d = state.days[i];
    const pts = d.stops.filter(hasGeo).map((s) => ({ lat: s.lat, lng: s.lng, name: s.name }));
    if (hasGeo(d.stay)) pts.push({ lat: d.stay.lat, lng: d.stay.lng, name: d.stay.name });
    if (pts.length) return pts;
    // Days with nothing mapped (ski day, flight home): borrow the previous day's area.
    for (let j = i - 1; j >= 0; j--) {
      const prev = state.days[j];
      if (hasGeo(prev.stay)) return [{ lat: prev.stay.lat, lng: prev.stay.lng, name: prev.stay.name }];
      const ps = prev.stops.filter(hasGeo);
      if (ps.length) return ps.map((s) => ({ lat: s.lat, lng: s.lng, name: s.name }));
    }
    return [];
  }

  function stayFor(i) {
    const d = state.days[i];
    if (!d.stay) return null;
    if (hasGeo(d.stay)) return d.stay;
    // "Fuji" / "Hakuba" without a link: reuse the last mapped stay in the same area if the name matches.
    for (let j = i - 1; j >= 0; j--) {
      const s = state.days[j].stay;
      if (hasGeo(s) && s.name.toLowerCase().includes(d.stay.name.toLowerCase())) return { ...s, name: s.name };
    }
    return d.stay;
  }

  // ---------------------------------------------------------------------------
  // Map setup: MapLibre GL with TomTom Orbis vector maps (tilts in 3D).
  // With no TomTom key, or if TomTom refuses it, OpenFreeMap tiles stand in.
  // ---------------------------------------------------------------------------
  const CFG = window.TRIP_MAP_CONFIG || {};
  const TT_KEY = String(CFG.tomtomKey || '').trim();
  const TT = 'https://api.tomtom.com';
  let useTomTom = !!TT_KEY;
  let basemapTheme = null;
  let popup = null;
  let tilted = false;
  const EMPTY = { type: 'FeatureCollection', features: [] };
  const geo = { 'tm-day-line': EMPTY, 'tm-rings': EMPTY, 'tm-route': EMPTY };
  // OpenMapTiles' name_en falls back to the local name, so the romaji (name:latin) goes before it.
  // TomTom tiles carry name_en where there is an English name and name_ngt-Latn (romanised) for the rest.
  const EN_NAME = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name_en'], ['get', 'name_ngt-Latn'], ['get', 'name']];

  const themeNow = () => (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  const cssVar = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

  function styleUrl(theme) {
    if (useTomTom) {
      const u = new URL(`${TT}/maps/orbis/assets/styles/0.6.0-0/style.json`);
      u.searchParams.set('apiVersion', '1');
      u.searchParams.set('key', TT_KEY);
      u.searchParams.set('map', theme === 'dark' ? 'basic_mono-dark' : 'basic_mono-light');
      return u.toString();
    }
    return `https://tiles.openfreemap.org/styles/${theme === 'dark' ? 'dark' : 'positron'}`;
  }

  /** Tiles, sprites and fonts that the TomTom style points at need the key as well. */
  function transformRequest(url) {
    if (useTomTom && url.startsWith(TT) && !/[?&]key=/.test(url)) {
      return { url: `${url}${url.includes('?') ? '&' : '?'}key=${encodeURIComponent(TT_KEY)}` };
    }
    return undefined;
  }

  function setBasemap() {
    if (!map) return;
    const t = themeNow();
    if (t === basemapTheme) return;
    basemapTheme = t;
    map.setStyle(styleUrl(t), { diff: false });
  }

  function firstSymbolId() {
    const l = map.getStyle().layers.find((x) => x.type === 'symbol');
    return l && l.id;
  }

  /** Labels in English where the tiles have it (romaji otherwise), on every label layer. */
  function englishLabels() {
    for (const l of map.getStyle().layers) {
      const tf = l.type === 'symbol' && l.layout && l.layout['text-field'];
      if (!tf || !/"name|\{name/.test(JSON.stringify(tf))) continue;
      try { map.setLayoutProperty(l.id, 'text-field', EN_NAME); } catch (e) { /* keep the style's own */ }
    }
  }

  /** Raise buildings so the tilted view has depth: TomTom ships its 3D layer switched off,
      OpenFreeMap's grey styles have none, so one is added from its building tiles. */
  function add3dBuildings(before) {
    const layers = map.getStyle().layers;
    const ext = layers.filter((l) => l.type === 'fill-extrusion');
    ext.forEach((l) => map.setLayoutProperty(l.id, 'visibility', 'visible'));
    if (ext.length || !map.getSource('openmaptiles')) return;
    const dark = themeNow() === 'dark';
    map.addLayer({
      id: 'tm-buildings-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14,
      paint: {
        'fill-extrusion-color': dark ? '#3a3633' : '#e4ddd9',
        'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 15.5, ['coalesce', ['get', 'render_height'], 8]],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': 0.85,
      },
    }, before);
  }

  function gradientStops(c1, c2, p) {
    if (p >= 1) return ['interpolate', ['linear'], ['line-progress'], 0, c1, 1, c2];
    const q = Math.max(0.0005, Math.min(0.998, p));
    return ['interpolate', ['linear'], ['line-progress'], 0, c1, q, mixHex(c1, c2, q), q + 0.001, 'rgba(0,0,0,0)', 1, 'rgba(0,0,0,0)'];
  }

  /** Our own layers: day line and rings under the labels, the route on top. Re-added after every style swap. */
  function ensureLayers() {
    const before = firstSymbolId();
    const primary = cssVar('--md-sys-color-primary', '#ad3300');
    add3dBuildings(before);
    if (!map.getSource('tm-rings')) map.addSource('tm-rings', { type: 'geojson', data: geo['tm-rings'] });
    if (!map.getSource('tm-day-line')) map.addSource('tm-day-line', { type: 'geojson', data: geo['tm-day-line'] });
    if (!map.getSource('tm-route')) map.addSource('tm-route', { type: 'geojson', data: geo['tm-route'], lineMetrics: true });
    if (!map.getLayer('tm-rings-fill')) map.addLayer({ id: 'tm-rings-fill', type: 'fill', source: 'tm-rings', paint: { 'fill-color': primary, 'fill-opacity': 0.05 } }, before);
    if (!map.getLayer('tm-rings-line')) map.addLayer({ id: 'tm-rings-line', type: 'line', source: 'tm-rings', paint: { 'line-color': primary, 'line-opacity': 0.4, 'line-width': 1 } }, before);
    if (!map.getLayer('tm-day-line')) {
      map.addLayer({
        id: 'tm-day-line', type: 'line', source: 'tm-day-line', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': primary, 'line-width': 3, 'line-opacity': dayLineOpacity, 'line-dasharray': [2, 2.6] },
      }, before);
    }
    if (!map.getLayer('tm-route-glow')) {
      map.addLayer({ id: 'tm-route-glow', type: 'line', source: 'tm-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 18, 'line-blur': 10, 'line-opacity': 0.45, 'line-gradient': gradientStops(primary, primary, 0) } });
      map.addLayer({ id: 'tm-route-casing', type: 'line', source: 'tm-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 10, 'line-gradient': gradientStops('#ffffff', '#ffffff', 0) } });
      map.addLayer({ id: 'tm-route-line', type: 'line', source: 'tm-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 6, 'line-gradient': gradientStops(primary, primary, 0) } });
    }
    setRouteProgress(routeProgress);
    setDayLineVisible(!route.active);
  }

  function setSource(id, data) {
    geo[id] = data;
    const src = map && map.getSource(id);
    if (src) src.setData(data);
  }

  let dayLineOpacity = 0.8;
  function setDayLineVisible(on) {
    if (!map || !map.getLayer('tm-day-line')) return;
    ['tm-day-line', 'tm-rings-fill', 'tm-rings-line'].forEach((id) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'));
  }

  function onStyleLoad() {
    englishLabels();
    ensureLayers();
  }

  function initMap() {
    basemapTheme = themeNow();
    map = new maplibregl.Map({
      container: 'tm-map',
      style: styleUrl(basemapTheme),
      center: [139.76, 35.68],
      zoom: 10,
      maxPitch: 70,
      transformRequest,
      attributionControl: false,
      fadeDuration: 200,
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: useTomTom ? '© TomTom' : '' }), 'bottom-left');
    map.on('style.load', onStyleLoad);
    map.once('load', () => {
      const a = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
      if (a) a.classList.remove('maplibregl-compact-show');
    });
    map.on('error', (e) => {
      const status = e && e.error && e.error.status;
      // A missing, wrong or domain-locked key: drop to the free map rather than show nothing.
      if (useTomTom && (status === 401 || status === 403) && !map.__ttFellBack) {
        map.__ttFellBack = true;
        useTomTom = false;
        toast('TomTom refused the map key, so the free map is shown');
        basemapTheme = themeNow();
        map.setStyle(styleUrl(basemapTheme), { diff: false });
      }
    });
    map.on('pitchend', () => {
      tilted = map.getPitch() > 10;
      $('tm-tilt').setAttribute('aria-pressed', String(tilted));
    });
    map.on('click', (e) => {
      if (e.originalEvent && e.originalEvent.target.closest && e.originalEvent.target.closest('.maplibregl-marker, .maplibregl-popup')) return;
      closePopup(); closeGoMenu();
    });
  }

  /** Pixels of map hidden under the bottom sheet (phones only). */
  function sheetCover() {
    if (wide.matches || route.active) return 0;
    const sheet = $('tm-sheet');
    const rect = sheet.getBoundingClientRect();
    const mapRect = $('tm-map').getBoundingClientRect();
    return Math.max(0, mapRect.bottom - rect.top);
  }

  function boundsOf(pts) {
    const b = new maplibregl.LngLatBounds();
    pts.forEach((p) => b.extend(Array.isArray(p) ? p : [p.lng, p.lat]));
    return b;
  }

  /** Fit points in the visible part of the map. cameraForBounds keeps padding out of the map's own state. */
  function fitPoints(pts, maxZoom = 15) {
    if (!pts.length || !map) return;
    const padding = { top: 40, left: 24, right: wide.matches ? 24 : 80, bottom: 24 + sheetCover() };
    const cam = map.cameraForBounds(boundsOf(pts), { padding, maxZoom, bearing: map.getBearing() });
    if (!cam) return;
    map.easeTo({ center: cam.center, zoom: cam.zoom - (tilted ? 0.4 : 0), bearing: map.getBearing(), pitch: tilted ? 50 : 0, duration: Motion.reduced ? 0 : 900 });
  }

  function focusPoint(p, zoom) {
    const z = Math.max(map.getZoom(), zoom || 16);
    map.flyTo({ center: [p.lng, p.lat], zoom: z, offset: [0, -sheetCover() / 2], duration: Motion.reduced ? 0 : 700, essential: true });
  }

  function setTilt(on) {
    tilted = on;
    $('tm-tilt').setAttribute('aria-pressed', String(on));
    map.easeTo({ pitch: on ? 55 : 0, bearing: on ? map.getBearing() || -18 : 0, duration: Motion.reduced ? 0 : 900 });
  }
  // ---------------------------------------------------------------------------
  // Day list
  // ---------------------------------------------------------------------------
  function dayWeekday(d) {
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', weekday: 'short' }).format(new Date(`${d.date}T00:00:00+09:00`));
  }
  function dayArea(d) {
    if (AREA[d.n]) return AREA[d.n];
    const g = String(d.gate || '').split('·').pop().trim().toLowerCase();
    return g.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function renderDays() {
    const today = jstToday();
    let lastMonth = null;
    const html = state.days.map((d, i) => {
      const [, mm, dd] = d.date.split('-');
      const month = MONTHS[+mm - 1];
      const sep = month !== lastMonth ? `<li class="tm-month" aria-hidden="true">${month}</li>` : '';
      lastMonth = month;
      return `${sep}
      <li class="tm-day" data-i="${i}">
        <button type="button" class="tm-day-btn" data-i="${i}" aria-current="${i === state.dayIdx}" aria-label="Day ${d.n}, ${esc(dayLabel(d))}: ${esc(d.title)}">
          <span class="tm-day-date"><span class="tm-day-wd">${esc(dayWeekday(d))}</span><span class="tm-day-num">${+dd}</span></span>
          <span class="tm-day-area">${esc(dayArea(d))}</span>
          <span class="tm-day-title">${esc(d.title)}</span>
          <span class="tm-day-route">Day ${d.n} · ${esc(dayLabel(d))} · ${esc(dayArea(d))}</span>
          ${d.date === today ? '<span class="tm-today" title="Today"></span>' : ''}
        </button>
      </li>`;
    }).join('');
    $('tm-days').innerHTML = '<li class="tm-days-ind" aria-hidden="true"></li>' + html;
  }

  /** Spring the active pill under the chosen date chip (compact layout). */
  function moveIndicator(animate = true) {
    const ind = document.querySelector('.tm-days-ind');
    const btn = document.querySelector(`.tm-day-btn[data-i="${state.dayIdx}"]`);
    if (!ind || !btn || wide.matches) return;
    const li = btn.parentElement;
    if (!animate) ind.style.transition = 'none';
    ind.style.setProperty('--x', `${li.offsetLeft}px`);
    ind.style.width = `${li.offsetWidth}px`;
    if (!animate) { void ind.offsetWidth; ind.style.transition = ''; }
  }

  function placePanel() {
    const panel = $('tm-panel');
    if (wide.matches) {
      const li = document.querySelector(`.tm-day[data-i="${state.dayIdx}"]`);
      if (li && panel.parentElement !== li) li.appendChild(panel);
    } else if (panel.parentElement !== $('tm-sheet')) {
      $('tm-sheet').appendChild(panel);
    }
  }

  function selectDay(i, { fit = true, scroll = true, animate = true } = {}) {
    const prev = state.dayIdx;
    state.dayIdx = Math.max(0, Math.min(state.days.length - 1, i));
    const dir = Math.sign(state.dayIdx - prev);
    state.radius = null;
    state.activeKey = null;
    document.querySelectorAll('.tm-day-btn').forEach((b) => b.setAttribute('aria-current', String(+b.dataset.i === state.dayIdx)));
    placePanel();
    moveIndicator(animate);
    const btn = document.querySelector(`.tm-day-btn[data-i="${state.dayIdx}"]`);
    if (scroll && btn) {
      if (wide.matches) btn.scrollIntoView({ block: 'nearest', behavior: Motion.reduced ? 'auto' : 'smooth' });
      else {
        const strip = $('tm-days'), li = btn.parentElement;
        strip.scrollTo({ left: li.offsetLeft - (strip.clientWidth - li.offsetWidth) / 2, behavior: Motion.reduced || !animate ? 'auto' : 'smooth' });
      }
    }
    try { history.replaceState(null, '', `#d${state.days[state.dayIdx].n}`); } catch (e) { /* ignore */ }
    renderPanel();
    if (animate) animateDayChange(dir);
    renderMap({ fit });
  }

  /** Shared axis X between sibling days: the new day slides in from the side it lives on, on a spring. */
  function animateDayChange(dir) {
    const sp = Motion.spring('default');
    const dx = (dir || 1) * 40;
    const fadeIn = [{ opacity: 0 }, { opacity: 1 }];
    const targets = wide.matches ? [$('tm-panel')] : [$('tm-title-text'), $('tm-panel-body')];
    targets.forEach((el) => {
      Motion.animate(el, [{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: sp.duration, easing: sp.easing });
      Motion.animate(el, fadeIn, { duration: 220, easing: EMPH_DEC });
    });
    // Badge: the shape turns and the number pops, on the bouncy spring.
    const fast = Motion.spring('fast');
    Motion.animate(document.querySelector('.tm-badge-shape'), [{ transform: `rotate(${-dir * 60}deg) scale(.8)` }, { transform: 'none' }], { duration: fast.duration, easing: fast.easing });
    Motion.animate($('tm-badge-n'), [{ transform: 'scale(.4)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: fast.duration, easing: fast.easing });
    staggerRows();
  }

  /** List items rise into place one after another. */
  function staggerRows() {
    const view = state.tab === 'plan' ? $('tm-view-plan') : $('tm-near');
    const sp = Motion.spring('default');
    view.querySelectorAll(':scope li, :scope > .tm-agenda-link').forEach((li, k) => {
      if (k > 10) return;
      Motion.animate(li, [{ transform: 'translateY(16px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: sp.duration, easing: sp.easing, delay: 30 * k, fill: 'backwards' });
    });
  }

  // ---------------------------------------------------------------------------
  // Panel: schedule + nearby
  // ---------------------------------------------------------------------------
  function renderPanel() {
    const d = state.days[state.dayIdx];
    $('tm-badge-n').textContent = d.n;
    $('tm-badge-path').setAttribute('d', shapePath(SHAPES[(d.n - 1) % SHAPES.length]));
    $('tm-day-kicker').textContent = `Day ${d.n} of ${state.days.length} · ${dayLabel(d)}`;
    $('tm-day-title').textContent = d.title;
    const bits = [d.route.replace('->', '→')];
    if (d.kickoff) bits.push(`Kick-off ${d.kickoff}`);
    const st = stayFor(state.dayIdx);
    if (st) bits.push(`Stay: ${st.name}`);
    $('tm-day-meta').textContent = bits.join(' · ');
    $('tm-prev').disabled = state.dayIdx === 0;
    $('tm-next').disabled = state.dayIdx === state.days.length - 1;
    $('tm-agenda-day').href = `agenda#slide-${d.n + 3}`;

    // Schedule
    const stay = stayFor(state.dayIdx);
    const rows = d.stops.map((s, k) => {
      const geo = hasGeo(s);
      const key = `s${k}`;
      return `
        <li class="tm-row${geo ? '' : ' is-nogeo'}${state.activeKey === key ? ' is-active' : ''}" data-key="${key}" style="--k:${KIND_COLOR[s.kind] || KIND_COLOR.visit}" ${geo ? 'tabindex="0"' : ''}>
          <span class="tm-seq">${+s.seq}</span>
          <div class="tm-row-main">
            <div class="tm-row-top"><span class="tm-kind">${esc(s.type)}</span></div>
            <span class="tm-row-name">${esc(s.name)}</span>
            ${s.note ? `<span class="tm-row-sub">${esc(s.note)}</span>` : ''}
          </div>
          ${geo ? `<button type="button" class="tm-go" data-go-key="${key}" aria-haspopup="menu" aria-label="Go to ${esc(s.name)}: directions or Google Maps"><span class="material-symbols-rounded" aria-hidden="true">near_me</span>Go</button>` : ''}
        </li>`;
    }).join('');
    const stayHtml = stay ? `
      <div class="tm-stay${hasGeo(stay) ? '' : ' is-nogeo'}" data-key="stay" ${hasGeo(stay) ? 'tabindex="0"' : ''}>
        <span class="material-symbols-rounded" aria-hidden="true">bed</span><span class="tm-stay-text">Stay tonight · <strong>${esc(stay.name)}</strong></span>
        ${hasGeo(stay) ? '<button type="button" class="tm-go tm-go--tonal" data-go-key="stay" aria-haspopup="menu" aria-label="Go to tonight\'s stay: directions or Google Maps"><span class="material-symbols-rounded" aria-hidden="true">near_me</span>Go</button>' : ''}
      </div>` : '';
    $('tm-stops').innerHTML = rows + (stayHtml ? `<li>${stayHtml}</li>` : '');
    $('tm-count-plan').textContent = d.stops.length;

    renderNearby();
    setTab(state.tab, false);
  }

  function nearbyBase() {
    let anchors;
    if (state.center === 'me' && state.me) anchors = [{ ...state.me, name: 'you' }];
    else anchors = dayAnchors(state.dayIdx);
    const stops = state.days[state.dayIdx].stops.filter(hasGeo);
    const out = [];
    for (const p of state.places) {
      // Skip pins that are the scheduled stops themselves.
      if (stops.some((s) => km(s, p) < 0.03)) continue;
      let best = Infinity, near = null;
      for (const a of anchors) {
        const dd = km(a, p);
        if (dd < best) { best = dd; near = a; }
      }
      if (best <= RADII[RADII.length - 1]) out.push({ p, d: best, near });
    }
    out.sort((a, b) => a.d - b.d);
    return { anchors, list: out };
  }

  function catMatch(p) {
    if (state.cat === 'all') return true;
    if (state.cat === 'eat' || state.cat === 'visit') return (CATS[p.cat] || {}).group === state.cat;
    return p.cat === state.cat;
  }

  let lastNear = { anchors: [], shown: [] };

  function renderNearby() {
    const base = nearbyBase();
    if (state.radius == null) {
      state.radius = RADII.find((r) => r >= 1 && base.list.filter((x) => x.d <= r).length >= 10) || RADII[RADII.length - 1];
      // A category picked on another day may have nothing here: fall back to All.
      if (!base.list.some((x) => x.d <= state.radius && catMatch(x.p))) state.cat = 'all';
    }
    const inRadius = base.list.filter((x) => x.d <= state.radius);
    const shown = inRadius.filter((x) => catMatch(x.p));
    lastNear = { anchors: base.anchors, shown };

    // Radius chips
    $('tm-radius').innerHTML = RADII.map((r) => `<button type="button" class="tm-chip" data-radius="${r}" aria-pressed="${r === state.radius}">${fmtRadius(r)}</button>`).join('');

    // Category chips with counts for the current radius
    const counts = {};
    for (const x of inRadius) counts[x.p.cat] = (counts[x.p.cat] || 0) + 1;
    const gcount = (g) => (g === 'all' ? inRadius.length : inRadius.filter((x) => (CATS[x.p.cat] || {}).group === g).length);
    const groupChips = GROUPS.map((g) => `<button type="button" class="tm-chip tm-chip--group" data-cat="${g.id}" aria-pressed="${state.cat === g.id}">${g.label} <span class="tm-count">${gcount(g.id)}</span></button>`).join('');
    const catChips = Object.entries(CATS)
      .filter(([id]) => counts[id] || state.cat === id)
      .map(([id, c]) => `<button type="button" class="tm-chip" data-cat="${id}" aria-pressed="${state.cat === id}">${c.emoji} ${esc(c.label)} <span class="tm-count">${counts[id] || 0}</span></button>`).join('');
    $('tm-cats').innerHTML = groupChips + '<span class="tm-filter-sep" aria-hidden="true"></span>' + catChips;

    document.querySelectorAll('[data-center]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.center === state.center)));

    // List
    $('tm-near').innerHTML = shown.map((x, k) => {
      const c = CATS[x.p.cat] || CATS.attraction;
      const key = `n${k}`;
      const from = state.center === 'me' && state.me ? 'from you' : `from ${esc(x.near.name)}`;
      const lists = (x.p.lists || []).join(' · ');
      return `
        <li class="tm-row${state.activeKey === key ? ' is-active' : ''}" data-key="${key}" tabindex="0">
          <span class="tm-cat-badge" style="--cat:${c.color}" aria-hidden="true">${c.emoji}</span>
          <div class="tm-row-main">
            <span class="tm-row-name">${esc(x.p.name)}</span>
            <span class="tm-row-sub"><span class="tm-dist">${fmtDist(x.d)}</span> ${from}${lists ? ` · ${esc(lists)}` : ''}</span>
          </div>
          <button type="button" class="tm-go" data-go-key="${key}" aria-haspopup="menu" aria-label="Go to ${esc(x.p.name)}: directions or Google Maps"><span class="material-symbols-rounded" aria-hidden="true">near_me</span>Go</button>
        </li>`;
    }).join('');
    $('tm-count-near').textContent = shown.length;
    const empty = $('tm-near-empty');
    if (!shown.length) {
      empty.hidden = false;
      empty.textContent = inRadius.length
        ? 'Nothing saved in this category here. Try another category or a wider distance.'
        : `No saved places within ${fmtRadius(state.radius)}. Try a wider distance.`;
    } else {
      empty.hidden = true;
    }
  }

  function setTab(tab, redraw = true) {
    state.tab = tab;
    const plan = tab === 'plan';
    $('tm-tab-plan').setAttribute('aria-selected', String(plan));
    $('tm-tab-near').setAttribute('aria-selected', String(!plan));
    document.querySelectorAll('.tm-seg').forEach((g) => { g.dataset.tab = tab; });
    const changed = $('tm-view-plan').hidden === plan;
    $('tm-view-plan').hidden = !plan;
    $('tm-view-near').hidden = plan;
    if (changed && redraw) {
      // Fade through: no spatial link between the two lists.
      Motion.animate(plan ? $('tm-view-plan') : $('tm-view-near'), [{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }],
        { duration: 300, easing: EMPH_DEC });
    }
    if (redraw) renderMap({ fit: false });
  }

  // ---------------------------------------------------------------------------
  // Map layers
  // ---------------------------------------------------------------------------
  /** Popup actions: in-app Directions first, Google Maps second. */
  function popupActions(key, dest) {
    return `
      <div class="tm-pop-actions">
        <button type="button" class="is-primary" data-dir="${key}"><span class="material-symbols-rounded" aria-hidden="true">directions</span>Directions</button>
        <a href="${dirUrl(dest)}" target="_blank" rel="noopener noreferrer"><span class="material-symbols-rounded" aria-hidden="true">open_in_new</span>Go to Google Maps</a>
      </div>`;
  }

  function popupStop(d, s, key) {
    return `
      <div class="tm-pop-kicker">D${pad2(d.n)} · ${esc(s.seq)} · ${esc(s.type)}</div>
      <div class="tm-pop-name">${esc(s.name)}</div>
      ${s.note ? `<p class="tm-pop-sub">${esc(s.note)}</p>` : '<p class="tm-pop-sub"></p>'}
      ${popupActions(key, s)}`;
  }

  function popupPlace(x, key) {
    const c = CATS[x.p.cat] || CATS.attraction;
    const from = state.center === 'me' && state.me ? 'from you' : `from ${esc(x.near.name)}`;
    const sub = [(x.p.lists || []).join(' · '), x.p.addr].filter(Boolean).map(esc).join('<br>');
    return `
      <div class="tm-pop-kicker">${c.emoji} ${esc(c.label)} · ${fmtDist(x.d)} ${from}</div>
      <div class="tm-pop-name">${esc(x.p.name)}</div>
      <p class="tm-pop-sub">${sub}</p>
      ${popupActions(key, x.p)}`;
  }

  function addMarker(key, ll, html, popupHtml, { z = 0, dest, onClick } = {}) {
    const el = document.createElement('div');
    el.className = 'tm-mk';
    el.style.zIndex = String(z);
    el.innerHTML = html;
    const marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([ll.lng, ll.lat]).addTo(map);
    const entry = { marker, ll: { lat: ll.lat, lng: ll.lng }, popupHtml, el, dest: dest || { name: ll.name, lat: ll.lat, lng: ll.lng } };
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (route.active) return;
      if (onClick) onClick();
      openPopupFor(key);
    });
    markerByKey.set(key, entry);
    return entry;
  }

  function openPopupFor(key) {
    const m = markerByKey.get(key);
    if (!m || route.active) return;
    closePopup();
    popup = new maplibregl.Popup({ offset: 22, maxWidth: '320px', className: 'tm-popup', closeOnClick: false, focusAfterOpen: false })
      .setLngLat([m.ll.lng, m.ll.lat])
      .setHTML(m.popupHtml)
      .addTo(map);
    // Keep the popup clear of the sheet and the top edge.
    const pt = map.project([m.ll.lng, m.ll.lat]);
    const h = map.getContainer().clientHeight;
    if (pt.y > h - sheetCover() - 40 || pt.y < 200) focusPoint(m.ll, map.getZoom());
  }

  function closePopup() {
    if (popup) { popup.remove(); popup = null; }
  }

  function circle(c, rKm, n = 72) {
    const pts = [];
    const dLat = rKm / 110.574, dLng = rKm / (111.32 * Math.cos(c.lat * Math.PI / 180));
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * 2 * Math.PI;
      pts.push([c.lng + dLng * Math.cos(t), c.lat + dLat * Math.sin(t)]);
    }
    return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } };
  }

  function renderMap({ fit }) {
    if (!map) return;
    markerByKey.forEach((m) => m.marker.remove());
    markerByKey.clear();
    closePopup();

    const i = state.dayIdx;
    const d = state.days[i];
    const near = state.tab === 'near';

    // Route line between the day's stops
    const geoStops = d.stops.filter(hasGeo);
    setSource('tm-day-line', geoStops.length > 1
      ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: geoStops.map((s) => [s.lng, s.lat]) } }
      : EMPTY);
    dayLineOpacity = near ? 0.35 : 0.8;
    if (map.getLayer('tm-day-line')) {
      map.setPaintProperty('tm-day-line', 'line-opacity', dayLineOpacity);
      const primary = cssVar('--md-sys-color-primary', '#ad3300');
      ['tm-day-line', 'tm-rings-line'].forEach((id) => map.setPaintProperty(id, 'line-color', primary));
      map.setPaintProperty('tm-rings-fill', 'fill-color', primary);
    }

    // Scheduled stops
    d.stops.forEach((s, k) => {
      if (!hasGeo(s)) return;
      const key = `s${k}`;
      addMarker(key, s,
        `<div class="tm-pin${near ? ' is-dim' : ''}${state.activeKey === key ? ' is-active' : ''}" style="--pin:${KIND_COLOR[s.kind] || KIND_COLOR.visit};--i:${k}" title="${esc(s.name)}">${+s.seq}</div>`,
        popupStop(d, s, key), { z: 3, onClick: () => setActive(key, { pan: false }) });
    });

    // Stay
    const stay = stayFor(i);
    if (hasGeo(stay)) {
      addMarker('stay', stay,
        `<div class="tm-pin tm-pin--stay" style="--i:${d.stops.length}" title="${esc(stay.name)}"><span class="material-symbols-rounded" aria-hidden="true">bed</span></div>`,
        `<div class="tm-pop-kicker">Stay</div><div class="tm-pop-name">${esc(stay.name)}</div><p class="tm-pop-sub"></p>${popupActions('stay', stay)}`,
        { z: 2 });
    }

    // Nearby saved places
    setSource('tm-rings', near ? { type: 'FeatureCollection', features: lastNear.anchors.map((a) => circle(a, state.radius)) } : EMPTY);
    if (near) {
      lastNear.shown.forEach((x, k) => {
        const c = CATS[x.p.cat] || CATS.attraction;
        const key = `n${k}`;
        addMarker(key, x.p,
          `<div class="tm-dot${state.activeKey === key ? ' is-active' : ''}" style="--cat:${c.color};--i:${Math.min(k, 20)}" title="${esc(x.p.name)}">${c.emoji}</div>`,
          popupPlace(x, key), { z: 1, onClick: () => setActive(key, { pan: false }) });
      });
    }

    if (fit) {
      if (near && lastNear.shown.length) {
        fitPoints([...lastNear.anchors, ...lastNear.shown.map((x) => x.p)], 16);
      } else {
        const pts = dayAnchors(i);
        fitPoints(pts, pts.length === 1 ? 13 : 15);
      }
    }
  }

  function setActive(key, { pan = true } = {}) {
    state.activeKey = key;
    document.querySelectorAll('.tm-row, .tm-stay').forEach((r) => r.classList.toggle('is-active', r.dataset.key === key));
    markerByKey.forEach((m, k) => {
      const inner = m.el.firstElementChild;
      if (inner) inner.classList.toggle('is-active', k === key);
    });
    const m = markerByKey.get(key);
    if (!m) return;
    if (pan) {
      // Phones: drop the sheet so the map and its popup get the screen.
      if (!wide.matches) setSnap('peek');
      setTimeout(() => {
        focusPoint(m.ll, 16);
        map.once('moveend', () => { if (state.activeKey === key) openPopupFor(key); });
      }, wide.matches ? 0 : 120);
    }
    const row = document.querySelector(`.tm-row[data-key="${key}"], .tm-stay[data-key="${key}"]`);
    if (row && !pan) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---------------------------------------------------------------------------
  // Location
  // ---------------------------------------------------------------------------
  const meHooks = new Set();
  let meWaiters = [];

  function placeMe(pos) {
    const ll = [state.me.lng, state.me.lat];
    if (!meMarker) {
      const el = document.createElement('div');
      el.className = 'tm-me-wrap';
      el.innerHTML = '<div class="tm-me-cone"></div><div class="tm-me"></div>';
      meMarker = new maplibregl.Marker({ element: el, anchor: 'center', rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(ll).addTo(map);
    } else {
      meMarker.setLngLat(ll);
    }
    const hd = pos && pos.coords && pos.coords.heading;
    if (typeof hd === 'number' && !Number.isNaN(hd)) state.meHeading = hd;
  }

  /** Resolves with your position once there is one, or null if location is refused or missing. */
  function ensureMe() {
    if (state.me) return Promise.resolve(state.me);
    return new Promise((resolve) => {
      meWaiters.push(resolve);
      if (meWatch == null) startLocate({ quiet: true });
    });
  }

  function startLocate({ thenNearby = false, quiet = false } = {}) {
    if (!('geolocation' in navigator)) {
      toast('Location is not available on this device');
      meWaiters.forEach((f) => f(null)); meWaiters = [];
      return;
    }
    $('tm-locate').setAttribute('aria-pressed', 'true');
    let first = true;
    if (meWatch != null) navigator.geolocation.clearWatch(meWatch);
    meWatch = navigator.geolocation.watchPosition((pos) => {
      state.me = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy };
      placeMe(pos);
      meWaiters.forEach((f) => f(state.me)); meWaiters = [];
      meHooks.forEach((fn) => fn(pos));
      if (first) {
        first = false;
        if (thenNearby) {
          state.center = 'me';
          state.radius = null;
          renderNearby();
          renderMap({ fit: true });
        } else if (!quiet && !route.active) {
          focusPoint(state.me, 15);
        }
      } else if (state.center === 'me' && state.tab === 'near' && !route.active) {
        renderNearby();
        renderMap({ fit: false });
      }
    }, (err) => {
      // A slow fix while already watching is not fatal: keep the last position and carry on.
      if (err.code !== 1 && state.me) return;
      $('tm-locate').setAttribute('aria-pressed', 'false');
      if (meWatch != null) navigator.geolocation.clearWatch(meWatch);
      meWatch = null;
      meWaiters.forEach((f) => f(null)); meWaiters = [];
      toast(err.code === 1 ? 'Location permission was denied' : 'Could not get your location');
      if (state.center === 'me') { state.center = 'day'; renderNearby(); renderMap({ fit: false }); }
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  }
  // ---------------------------------------------------------------------------
  // Directions: the route in a tilted 3D view, drawn from start to end, then a choice of
  // navigating on this page or in the Google Maps app. Routes come from TomTom Routing
  // (OSM routing from FOSSGIS when there is no TomTom key).
  // ---------------------------------------------------------------------------
  const route = { active: false, key: null, dest: null, prev: null, origin: null, originKind: 'prev', mode: 'walk', data: null, token: 0, raf: 0, marks: [] };
  let routeProgress = 0;

  function hexToRgb(h) {
    const m = String(h).trim().match(/^#?([0-9a-f]{6})$/i);
    if (!m) return [173, 51, 0];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mixHex(a, b, t) {
    const x = hexToRgb(a), y = hexToRgb(b);
    return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',')})`;
  }
  // From the trip's seed orange at the start to the theme's primary at the end.
  const routeColors = () => ['#ff5b1f', cssVar('--md-sys-color-primary', '#ad3300')];

  /** Reveal the route line up to p (0..1) along its length; with nav, the part behind you turns grey. */
  function setRouteProgress(p, passed = 0) {
    routeProgress = p;
    if (!map || !map.getLayer('tm-route-line')) return;
    const [c1, c2] = routeColors();
    let line, glow, casing;
    if (passed > 0) {
      const q = Math.max(0.0005, Math.min(0.998, passed));
      const grey = themeNow() === 'dark' ? '#77706d' : '#a39a96';
      line = ['interpolate', ['linear'], ['line-progress'], 0, grey, q, grey, q + 0.001, mixHex(c1, c2, q), 1, c2];
      glow = gradientStops(c2, c2, 1);
      casing = gradientStops('#ffffff', '#ffffff', 1);
    } else {
      line = gradientStops(c1, c2, p);
      glow = gradientStops(c2, c2, p);
      casing = gradientStops('#ffffff', '#ffffff', p);
    }
    const vis = p > 0 ? 'visible' : 'none';
    [['tm-route-line', line], ['tm-route-glow', glow], ['tm-route-casing', casing]].forEach(([id, g]) => {
      map.setLayoutProperty(id, 'visibility', vis);
      map.setPaintProperty(id, 'line-gradient', g);
    });
  }

  function bearingDeg(a, b) {
    const p = Math.PI / 180;
    const y = Math.sin((b.lng - a.lng) * p) * Math.cos(b.lat * p);
    const x = Math.cos(a.lat * p) * Math.sin(b.lat * p) - Math.sin(a.lat * p) * Math.cos(b.lat * p) * Math.cos((b.lng - a.lng) * p);
    return (Math.atan2(y, x) / p + 360) % 360;
  }

  /** Cumulative metres along the route, for drawing and for following progress. */
  function measure(coords) {
    const cum = [0];
    for (let i = 1; i < coords.length; i++) {
      cum.push(cum[i - 1] + 1000 * km({ lng: coords[i - 1][0], lat: coords[i - 1][1] }, { lng: coords[i][0], lat: coords[i][1] }));
    }
    return cum;
  }
  function pointAt(coords, cum, d) {
    if (d <= 0) return coords[0];
    const total = cum[cum.length - 1];
    if (d >= total) return coords[coords.length - 1];
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] < d) lo = mid; else hi = mid; }
    const t = (d - cum[lo]) / Math.max(1e-9, cum[hi] - cum[lo]);
    return [coords[lo][0] + (coords[hi][0] - coords[lo][0]) * t, coords[lo][1] + (coords[hi][1] - coords[lo][1]) * t];
  }

  // Manoeuvre icons (Material Symbols). Japan drives on the left, so U-turns go right.
  const TT_ICON = {
    TURN_LEFT: 'turn_left', TURN_RIGHT: 'turn_right', BEAR_LEFT: 'turn_slight_left', BEAR_RIGHT: 'turn_slight_right',
    KEEP_LEFT: 'fork_left', KEEP_RIGHT: 'fork_right', SHARP_LEFT: 'turn_sharp_left', SHARP_RIGHT: 'turn_sharp_right',
    MAKE_UTURN: 'u_turn_right', TRY_MAKE_UTURN: 'u_turn_right', STRAIGHT: 'straight', FOLLOW: 'straight',
    ARRIVE: 'flag', ARRIVE_LEFT: 'flag', ARRIVE_RIGHT: 'flag', DEPART: 'navigation',
    ROUNDABOUT_RIGHT: 'roundabout_right', ROUNDABOUT_LEFT: 'roundabout_right', ROUNDABOUT_CROSS: 'roundabout_right', ROUNDABOUT_BACK: 'roundabout_right',
    MOTORWAY_EXIT_LEFT: 'ramp_left', MOTORWAY_EXIT_RIGHT: 'ramp_right', TAKE_EXIT: 'ramp_right', ENTRANCE_RAMP: 'ramp_right',
    ENTER_MOTORWAY: 'merge', ENTER_FREEWAY: 'merge', ENTER_HIGHWAY: 'merge', SWITCH_PARALLEL_ROAD: 'straight', SWITCH_MAIN_ROAD: 'straight',
  };
  const OSM_ICON = {
    left: 'turn_left', right: 'turn_right', 'slight left': 'turn_slight_left', 'slight right': 'turn_slight_right',
    'sharp left': 'turn_sharp_left', 'sharp right': 'turn_sharp_right', uturn: 'u_turn_right', straight: 'straight',
  };

  async function tomtomRoute(a, b, mode) {
    const u = new URL(`${TT}/routing/1/calculateRoute/${a.lat},${a.lng}:${b.lat},${b.lng}/json`);
    const q = u.searchParams;
    q.set('key', TT_KEY);
    q.set('travelMode', mode === 'walk' ? 'pedestrian' : 'car');
    q.set('routeType', 'fastest');
    q.set('traffic', String(mode === 'drive'));
    q.set('instructionsType', 'text');
    q.set('language', 'en-GB');
    q.set('routeRepresentation', 'polyline');
    const res = await fetch(u);
    if (!res.ok) throw new Error(`TomTom routing ${res.status}`);
    const j = await res.json();
    const rt = j.routes && j.routes[0];
    if (!rt) throw new Error('No route');
    const coords = rt.legs.flatMap((l) => l.points.map((pt) => [pt.longitude, pt.latitude]));
    const steps = ((rt.guidance && rt.guidance.instructions) || []).map((ins) => ({
      at: ins.routeOffsetInMeters || 0,
      text: ins.message || ins.combinedMessage || '',
      icon: TT_ICON[ins.maneuver] || 'straight',
      arrive: /^ARRIVE/.test(ins.maneuver || ''),
    }));
    return { coords, distance: rt.summary.lengthInMeters, duration: rt.summary.travelTimeInSeconds, steps, credit: 'Route by TomTom' };
  }

  async function osmRoute(a, b, mode) {
    const prof = mode === 'walk' ? 'routed-foot/route/v1/foot' : 'routed-car/route/v1/driving';
    const res = await fetch(`https://routing.openstreetmap.de/${prof}/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson&steps=true`);
    if (!res.ok) throw new Error(`OSM routing ${res.status}`);
    const j = await res.json();
    const rt = j.routes && j.routes[0];
    if (!rt) throw new Error('No route');
    let at = 0;
    const steps = [];
    for (const st of rt.legs[0].steps) {
      const m = st.maneuver || {};
      const onto = st.name ? ` onto ${st.name}` : '';
      let text;
      if (m.type === 'depart') text = `Head off${st.name ? ` on ${st.name}` : ''}`;
      else if (m.type === 'arrive') text = `Arrive at ${route.dest ? route.dest.name : 'your destination'}`;
      else if (m.type === 'roundabout' || m.type === 'rotary') text = `At the roundabout, take exit ${m.exit || 1}${onto}`;
      else if (m.modifier === 'uturn') text = 'Make a U-turn';
      else if (m.modifier === 'straight') text = `Continue straight${onto}`;
      else if (m.modifier) text = `${m.type === 'fork' ? 'Keep' : m.type === 'merge' ? 'Merge' : 'Turn'} ${m.modifier}${onto}`;
      else text = `Continue${onto}`;
      steps.push({ at, text, icon: m.type === 'arrive' ? 'flag' : m.type === 'depart' ? 'navigation' : (OSM_ICON[m.modifier] || 'straight'), arrive: m.type === 'arrive' });
      at += st.distance;
    }
    return { coords: rt.geometry.coordinates, distance: rt.distance, duration: rt.duration, steps, credit: 'Route by OpenStreetMap (FOSSGIS)' };
  }

  async function fetchRoute(a, b, mode) {
    if (TT_KEY) {
      try { return await tomtomRoute(a, b, mode); } catch (e) { console.warn(e); }
    }
    return osmRoute(a, b, mode);
  }

  const fmtDuration = (s) => {
    const m = Math.max(1, Math.round(s / 60));
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim();
  };
  const fmtMeters = (m) => (m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 9500 ? 1 : 0)} km`);

  /** Where the route starts by default: the stop before this one, else last night's stay. */
  function previousAnchor(key) {
    const i = state.dayIdx, d = state.days[i];
    if (key && key[0] === 's') {
      const k = +key.slice(1);
      for (let j = k - 1; j >= 0; j--) if (hasGeo(d.stops[j])) return { ...d.stops[j], label: d.stops[j].name };
      const lastNight = i > 0 ? stayFor(i - 1) : null;
      if (hasGeo(lastNight)) return { ...lastNight, label: lastNight.name };
      return null;
    }
    if (key === 'stay') {
      const last = [...d.stops].reverse().find(hasGeo);
      return last ? { ...last, label: last.name } : null;
    }
    if (key && key[0] === 'n') {
      const x = lastNear.shown[+key.slice(1)];
      if (x && x.near && x.near.name !== 'you') return { lat: x.near.lat, lng: x.near.lng, name: x.near.name, label: x.near.name };
    }
    return null;
  }

  function googleNavUrl(dest, mode) {
    // No origin: Google Maps starts from where you are and goes straight into navigation.
    return `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}&travelmode=${mode === 'walk' ? 'walking' : 'driving'}&dir_action=navigate`;
  }
  function googleTrainUrl(origin, dest) {
    const o = route.originKind === 'prev' && origin ? `&origin=${origin.lat},${origin.lng}` : '';
    return `https://www.google.com/maps/dir/?api=1${o}&destination=${dest.lat},${dest.lng}&travelmode=transit`;
  }

  function renderRouteHeader() {
    $('tm-route-to').textContent = route.dest.name || 'Destination';
    $('tm-route-from').textContent = route.originKind === 'me' ? 'From your location' : `From ${route.prev ? route.prev.label : '…'}`;
    const chips = [];
    if (route.prev) chips.push(`<button type="button" class="tm-chip" data-origin="prev" aria-pressed="${route.originKind === 'prev'}">${esc(route.prev.label)}</button>`);
    chips.push(`<button type="button" class="tm-chip" data-origin="me" aria-pressed="${route.originKind === 'me'}"><span class="material-symbols-rounded" aria-hidden="true">my_location</span>My location</button>`);
    $('tm-route-origin').innerHTML = `<span class="tm-filter-label">From</span>${chips.join('')}`;
    document.querySelectorAll('#tm-route [data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === route.mode)));
  }

  function setRouteCard(stage, msg) {
    const card = $('tm-route-card');
    card.dataset.stage = stage;
    if (stage === 'loading') {
      $('tm-route-time').textContent = 'Finding route…';
      $('tm-route-dist').textContent = '';
    } else if (stage === 'error') {
      $('tm-route-time').textContent = msg || 'No route found';
      $('tm-route-dist').textContent = '';
      $('tm-route-credit').textContent = '';
    } else if (route.data) {
      $('tm-route-time').textContent = fmtDuration(route.data.duration);
      $('tm-route-dist').textContent = `${fmtMeters(route.data.distance)} · ${route.mode === 'walk' ? 'walking' : 'driving'}`;
      $('tm-route-credit').textContent = route.data.credit;
    }
    $('tm-nav-app').href = googleNavUrl(route.dest, route.mode);
    $('tm-route-train').href = googleTrainUrl(route.origin || route.prev, route.dest);
    const ready = stage === 'ready';
    const wasReady = card.classList.contains('is-ready');
    card.classList.toggle('is-ready', ready || stage === 'error');
    $('tm-route-actions').hidden = !(ready || stage === 'error');
    $('tm-route-ask').hidden = !ready;
    $('tm-nav-web').disabled = !ready;
    if ((ready || stage === 'error') && !wasReady) {
      const sp = Motion.spring('bouncy');
      [...$('tm-route-actions').children, $('tm-route-train')].forEach((el, k) => {
        Motion.animate(el, [{ transform: 'translateY(24px) scale(.92)', opacity: 0 }, { transform: 'none', opacity: 1 }],
          { duration: sp.duration, easing: sp.easing, delay: 60 * k, fill: 'backwards' });
      });
    }
  }

  function clearRouteMarks() {
    route.marks.forEach((m) => m.remove());
    route.marks = [];
  }

  function routeMark(ll, cls, html = '') {
    const el = document.createElement('div');
    el.className = 'tm-mk';
    el.style.zIndex = '5';
    el.innerHTML = `<div class="${cls}">${html}</div>`;
    const m = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(ll).addTo(map);
    route.marks.push(m);
    return m;
  }

  function routePadding() {
    const top = $('tm-route').getBoundingClientRect();
    const mapRect = $('tm-map').getBoundingClientRect();
    const card = $('tm-route-card').getBoundingClientRect();
    const extra = $('tm-route-card').classList.contains('is-ready') ? 0 : 150; // the choices still to come
    if (wide.matches) return { top: 56, bottom: 56, left: Math.max(40, card.right - mapRect.left + 40), right: 96 };
    return {
      top: Math.max(40, top.bottom - mapRect.top + 24),
      bottom: Math.max(40, mapRect.bottom - card.top + 24 + extra),
      left: 40,
      right: 72,
    };
  }

  function startDirections(key) {
    const m = markerByKey.get(key);
    if (!m || !map) return;
    closeGoMenu();
    closePopup();
    stopNav(true);
    route.active = true;
    route.key = key;
    route.dest = m.dest;
    route.prev = previousAnchor(key);
    route.data = null;
    const nearMe = state.me && km(state.me, route.dest) < 30;
    route.originKind = nearMe || !route.prev ? 'me' : 'prev';
    const from = route.originKind === 'me' ? state.me : route.prev;
    route.mode = from && km(from, route.dest) > 2.5 ? 'drive' : 'walk';
    route.camera = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    document.body.classList.add('is-route');
    markerByKey.forEach((x, k) => x.el.classList.toggle('is-route-dest', k === key));
    setDayLineVisible(false);
    $('tm-route').hidden = false;
    $('tm-route-card').hidden = false;
    map.resize();
    renderRouteHeader();
    setRouteCard('loading');
    const sp = Motion.spring('default');
    Motion.animate($('tm-route'), [{ transform: 'translateY(-110%)' }, { transform: 'none' }], { duration: sp.duration, easing: sp.easing });
    Motion.animate($('tm-route-card'), [{ transform: 'translateY(110%)' }, { transform: 'none' }], { duration: sp.duration, easing: sp.easing });
    computeRoute();
  }

  async function computeRoute() {
    const tok = ++route.token;
    cancelAnimationFrame(route.raf);
    clearRouteMarks();
    setRouteProgress(0);
    setRouteCard('loading');
    renderRouteHeader();
    const origin = route.originKind === 'me' ? await ensureMe() : route.prev;
    if (tok !== route.token) return;
    if (!origin) {
      setRouteCard('error', route.originKind === 'me' ? 'Turn on location to start from here' : 'Pick where to start');
      return;
    }
    route.origin = origin;
    renderRouteHeader();
    let r = null;
    try { r = await fetchRoute(origin, route.dest, route.mode); } catch (e) { console.warn(e); }
    if (tok !== route.token) return;
    if (!r || !r.coords || r.coords.length < 2) {
      const far = km(origin, route.dest);
      setRouteCard('error', far > 300 ? `No route: you are ${Math.round(far).toLocaleString('en')} km away` : 'No route found');
      return;
    }
    route.data = r;
    r.cum = measure(r.coords);
    setSource('tm-route', { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: r.coords } });
    setRouteCard('summary');
    playRoute(r, tok);
  }

  /** Fly into a tilted view that looks along the route, then draw the line from start to end. */
  function playRoute(r, tok) {
    const start = r.coords[0], end = r.coords[r.coords.length - 1];
    const brg = bearingDeg({ lng: start[0], lat: start[1] }, { lng: end[0], lat: end[1] });
    const cam = map.cameraForBounds(boundsOf(r.coords), { padding: routePadding(), bearing: brg, maxZoom: 17.5 });
    routeMark(start, 'tm-route-start');
    const go = () => { if (tok === route.token) drawRoute(r, tok, brg); };
    if (!cam) { go(); return; }
    map.once('moveend', go);
    map.flyTo({ center: cam.center, zoom: cam.zoom - 0.3, bearing: brg, pitch: 60, duration: Motion.reduced ? 0 : 1600, curve: 1.3, essential: true });
  }

  function drawRoute(r, tok, brg) {
    const total = r.cum[r.cum.length - 1];
    const dur = Motion.reduced ? 0 : Math.min(4200, Math.max(1800, 1400 + Math.sqrt(total) * 22));
    const head = routeMark(r.coords[0], 'tm-route-head');
    const t0 = performance.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const swing = Math.min(18, 6 + total / 400); // a slow turn of the camera while the line runs
    const step = (now) => {
      if (tok !== route.token) return;
      const t = dur ? Math.min(1, (now - t0) / dur) : 1;
      const p = ease(t);
      setRouteProgress(p);
      head.setLngLat(pointAt(r.coords, r.cum, p * total));
      if (dur) map.jumpTo({ bearing: brg + swing * Math.sin(p * Math.PI / 2) });
      if (t < 1) { route.raf = requestAnimationFrame(step); return; }
      head.remove();
      route.marks = route.marks.filter((m) => m !== head);
      const endMark = routeMark(r.coords[r.coords.length - 1], 'tm-route-end', '<span class="material-symbols-rounded" aria-hidden="true">flag</span>');
      Motion.animate(endMark.getElement().firstElementChild, [{ transform: 'translateY(-28px) scale(.4)' }, { transform: 'none' }], { duration: Motion.spring('bouncy').duration, easing: Motion.spring('bouncy').easing });
      setRouteCard('ready');
    };
    route.raf = requestAnimationFrame(step);
  }

  function closeDirections() {
    stopNav(true);
    route.token++;
    cancelAnimationFrame(route.raf);
    route.active = false;
    clearRouteMarks();
    setRouteProgress(0);
    setSource('tm-route', EMPTY);
    document.body.classList.remove('is-route', 'is-nav');
    $('tm-route').hidden = true;
    $('tm-route-card').hidden = true;
    $('tm-nav').hidden = true;
    markerByKey.forEach((x) => x.el.classList.remove('is-route-dest'));
    setDayLineVisible(true);
    if (!wide.matches) setSnap('half');
    requestAnimationFrame(() => map.resize());
    const c = route.camera;
    if (c) map.easeTo({ center: c.center, zoom: c.zoom, pitch: c.pitch, bearing: c.bearing, duration: Motion.reduced ? 0 : 1000 });
  }

  // ---------------------------------------------------------------------------
  // Navigate here: follow your position along the route in a tilted, heading-up view.
  // ---------------------------------------------------------------------------
  const nav = { active: false, follow: true, lastReroute: 0, wake: null, arrived: false, hook: null };

  function snapToRoute(p, r) {
    // Local flat projection in metres around p is plenty for a city route.
    const kx = 111320 * Math.cos(p.lat * Math.PI / 180), ky = 110574;
    let best = { dist: Infinity, along: 0, i: 0 };
    for (let i = 1; i < r.coords.length; i++) {
      const ax = (r.coords[i - 1][0] - p.lng) * kx, ay = (r.coords[i - 1][1] - p.lat) * ky;
      const bx = (r.coords[i][0] - p.lng) * kx, by = (r.coords[i][1] - p.lat) * ky;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy || 1e-9;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      const x = ax + dx * t, y = ay + dy * t;
      const dist = Math.hypot(x, y);
      if (dist < best.dist) best = { dist, along: r.cum[i - 1] + t * (r.cum[i] - r.cum[i - 1]), i, lng: p.lng + x / kx, lat: p.lat + y / ky };
    }
    return best;
  }

  async function startNav() {
    if (!route.data) return;
    document.body.classList.add('is-nav');
    $('tm-nav').hidden = false;
    $('tm-route-card').hidden = true;
    $('tm-route').hidden = true;
    $('tm-nav-msg').textContent = 'Finding your location…';
    $('tm-nav-dist').textContent = '';
    $('tm-nav-icon').textContent = 'navigation';
    $('tm-nav-eta').textContent = '';
    $('tm-nav-rest').textContent = '';
    const sp = Motion.spring('default');
    Motion.animate($('tm-nav-step'), [{ transform: 'translateY(-120%)' }, { transform: 'none' }], { duration: sp.duration, easing: sp.easing });
    Motion.animate(document.querySelector('.tm-nav-bar'), [{ transform: 'translateY(120%)' }, { transform: 'none' }], { duration: sp.duration, easing: sp.easing });
    nav.active = true;
    nav.follow = true;
    nav.arrived = false;
    const tok = route.token;
    const me = await ensureMe();
    if (!nav.active || tok !== route.token) return;
    if (!me) { stopNav(); toast('Navigation needs your location'); return; }
    // Navigation always starts where you are: re-route if the preview started elsewhere.
    if (route.originKind !== 'me' || km(me, route.origin) > 0.05) {
      $('tm-nav-msg').textContent = 'Routing from where you are…';
      let r = null;
      try { r = await fetchRoute(me, route.dest, route.mode); } catch (e) { console.warn(e); }
      if (!nav.active || tok !== route.token) return;
      if (!r || !r.coords || r.coords.length < 2) {
        const far = km(me, route.dest);
        stopNav();
        toast(far > 300 ? `No route from here: you are ${Math.round(far).toLocaleString('en')} km away` : 'No route from where you are');
        return;
      }
      r.cum = measure(r.coords);
      route.data = r;
      route.origin = me;
      route.originKind = 'me';
      setSource('tm-route', { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: r.coords } });
    }
    clearRouteMarks();
    routeMark(route.data.coords[route.data.coords.length - 1], 'tm-route-end', '<span class="material-symbols-rounded" aria-hidden="true">flag</span>');
    setRouteProgress(1);
    meMarker && meMarker.getElement().classList.add('is-nav');
    try { if (navigator.wakeLock) nav.wake = await navigator.wakeLock.request('screen'); } catch (e) { /* screen may sleep */ }
    nav.hook = (pos) => updateNav(pos);
    meHooks.add(nav.hook);
    updateNav({ coords: { latitude: me.lat, longitude: me.lng, heading: state.meHeading, speed: 0 } });
  }

  async function reroute(p) {
    nav.lastReroute = Date.now();
    let r = null;
    try { r = await fetchRoute(p, route.dest, route.mode); } catch (e) { console.warn(e); }
    if (!nav.active || !r || !r.coords || r.coords.length < 2) return;
    r.cum = measure(r.coords);
    route.data = r;
    setSource('tm-route', { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: r.coords } });
    toast('New route from where you are');
  }

  function updateNav(pos) {
    if (!nav.active || !route.data) return;
    const r = route.data;
    const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    const snap = snapToRoute(p, r);
    const total = r.cum[r.cum.length - 1];
    if (snap.dist > 45 && Date.now() - nav.lastReroute > 15000) reroute(p);
    const along = Math.min(total, snap.along);
    const rest = Math.max(0, total - along);
    setRouteProgress(1, along / Math.max(1, total));

    const toDest = 1000 * km(p, route.dest);
    if ((toDest < 30 || rest < 15) && !nav.arrived) {
      nav.arrived = true;
      $('tm-nav-icon').textContent = 'flag';
      $('tm-nav-msg').textContent = `You have arrived at ${route.dest.name}`;
      $('tm-nav-dist').textContent = '';
      $('tm-nav-step').classList.add('is-arrived');
    } else if (!nav.arrived) {
      const next = r.steps.find((s) => s.at > along + 4) || r.steps[r.steps.length - 1];
      if (next) {
        const changed = $('tm-nav-msg').textContent !== next.text;
        $('tm-nav-icon').textContent = next.icon;
        $('tm-nav-msg').textContent = next.text;
        $('tm-nav-dist').textContent = fmtMeters(Math.max(0, next.at - along));
        if (changed) {
          const fast = Motion.spring('fast');
          Motion.animate($('tm-nav-icon'), [{ transform: 'scale(.4) rotate(-30deg)' }, { transform: 'none' }], { duration: fast.duration, easing: fast.easing });
        }
      }
    }
    const left = r.duration * (rest / Math.max(1, total));
    const eta = new Date(Date.now() + left * 1000);
    $('tm-nav-eta').textContent = nav.arrived ? 'Arrived' : `${fmtDuration(left)}`;
    $('tm-nav-rest').textContent = nav.arrived ? route.dest.name : `${fmtMeters(rest)} · arrive ${pad2(eta.getHours())}:${pad2(eta.getMinutes())}`;

    // Heading-up camera: GPS heading when moving, else the direction of the route ahead.
    const speed = pos.coords.speed || 0;
    let heading = typeof pos.coords.heading === 'number' && !Number.isNaN(pos.coords.heading) && speed > 0.8 ? pos.coords.heading : null;
    if (heading == null) {
      const a = pointAt(r.coords, r.cum, along), b = pointAt(r.coords, r.cum, along + 30);
      if (a[0] !== b[0] || a[1] !== b[1]) heading = bearingDeg({ lng: a[0], lat: a[1] }, { lng: b[0], lat: b[1] });
    }
    if (heading != null) {
      nav.heading = heading;
      if (meMarker) meMarker.setRotation(heading);
    }
    const at = snap.dist < 25 ? [snap.lng, snap.lat] : [p.lng, p.lat];
    if (nav.follow) {
      const h = map.getContainer().clientHeight;
      map.easeTo({
        center: at, bearing: nav.heading ?? map.getBearing(), pitch: 62, zoom: route.mode === 'walk' ? 17.6 : 16.6,
        offset: [0, h * 0.2], duration: Motion.reduced ? 0 : 900, easing: (t) => t, essential: true,
      });
    }
  }

  function stopNav(silent) {
    if (!nav.active && !silent) return;
    const was = nav.active;
    nav.active = false;
    if (nav.hook) meHooks.delete(nav.hook);
    nav.hook = null;
    if (nav.wake) { nav.wake.release().catch(() => {}); nav.wake = null; }
    if (meMarker) { meMarker.getElement().classList.remove('is-nav'); meMarker.setRotation(0); }
    $('tm-nav-step').classList.remove('is-arrived');
    $('tm-nav-recenter').hidden = true;
    if (was && !silent) {
      // Back to the route overview with the choices.
      document.body.classList.remove('is-nav');
      $('tm-nav').hidden = true;
      $('tm-route').hidden = false;
      $('tm-route-card').hidden = false;
      renderRouteHeader();
      setRouteCard('ready');
      setRouteProgress(1);
      const r = route.data;
      if (r) {
        const s = r.coords[0], e = r.coords[r.coords.length - 1];
        const brg = bearingDeg({ lng: s[0], lat: s[1] }, { lng: e[0], lat: e[1] });
        const cam = map.cameraForBounds(boundsOf(r.coords), { padding: routePadding(), bearing: brg, maxZoom: 17.5 });
        if (cam) map.flyTo({ center: cam.center, zoom: cam.zoom - 0.3, bearing: brg, pitch: 60, duration: Motion.reduced ? 0 : 1200 });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Go menu on list rows: Directions (3D preview) or Go to Google Maps
  // ---------------------------------------------------------------------------
  let goKey = null;
  function openGoMenu(btn, key) {
    const menu = $('tm-go-menu');
    const m = markerByKey.get(key);
    if (!m) return;
    goKey = key;
    menu.querySelector('[data-go="google"]').href = dirUrl(m.dest);
    menu.hidden = false;
    const r = btn.getBoundingClientRect();
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw));
    const below = r.bottom + 6 + mh < window.innerHeight - 8;
    menu.style.left = `${left}px`;
    menu.style.top = `${below ? r.bottom + 6 : r.top - mh - 6}px`;
    menu.style.transformOrigin = `${r.right - left - r.width / 2}px ${below ? 0 : mh}px`;
    const sp = Motion.spring('fast');
    Motion.animate(menu, [{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: sp.duration, easing: sp.easing });
    menu.querySelectorAll('.tm-menu-item').forEach((it, k) => Motion.animate(it, [{ transform: 'translateY(-8px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: sp.duration, easing: sp.easing, delay: 40 * k, fill: 'backwards' }));
    menu.querySelector('.tm-menu-item').focus({ preventScroll: true });
  }
  function closeGoMenu() {
    const menu = $('tm-go-menu');
    if (menu) menu.hidden = true;
    goKey = null;
  }
  // ---------------------------------------------------------------------------
  // Bottom sheet (phones)
  // ---------------------------------------------------------------------------
  function setSnap(snap) {
    const sheet = $('tm-sheet');
    sheet.dataset.snap = snap;
    sheet.style.transform = '';
    requestAnimationFrame(() => {
      setTimeout(() => {
        document.documentElement.style.setProperty('--tm-map-bottom', `${sheetCover()}px`);
      }, 300);
    });
  }

  function initSheet() {
    const sheet = $('tm-sheet');
    const handle = $('tm-sheet-handle');
    const order = ['peek', 'half', 'full'];
    let startY = 0, startT = 0, lastY = 0, lastT = 0, dragging = false, moved = false, base = 0, fullH = 0, onHandle = false;

    const currentOffset = () => {
      const m = new DOMMatrixReadOnly(getComputedStyle(sheet).transform);
      return m.m42;
    };

    const onDown = (e) => {
      if (wide.matches) return;
      if (e.target.closest('button[role="tab"], a, .tm-chip, .tm-step')) return;
      dragging = true; moved = false;
      onHandle = !!e.target.closest('#tm-sheet-handle');
      startY = lastY = e.clientY; startT = lastT = performance.now();
      base = currentOffset();
      fullH = sheet.getBoundingClientRect().height;
      sheet.classList.add('is-dragging');
      sheet.setPointerCapture(e.pointerId);
    };
    const onMove = (e) => {
      if (!dragging) return;
      if (gesture.tracking && gesture.mode !== 'y') return; // undecided or a sideways day swipe
      const dy = e.clientY - startY;
      if (Math.abs(dy) > 4) moved = true;
      const y = Math.min(Math.max(base + dy, 0), fullH - 90);
      sheet.style.transform = `translateY(${y}px)`;
      lastY = e.clientY; lastT = performance.now();
    };
    const onUp = (e) => {
      if (!dragging) return;
      dragging = false;
      sheet.classList.remove('is-dragging');
      try { sheet.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (!moved) {
        if (onHandle) {
          const cur = sheet.dataset.snap;
          setSnap(cur === 'full' ? 'half' : cur === 'half' ? 'full' : 'half');
        } else {
          sheet.style.transform = '';
        }
        return;
      }
      const v = (e.clientY - startY) / Math.max(1, performance.now() - startT); // px/ms, + = down
      const visible = fullH - currentOffset();
      const h = window.innerHeight;
      const targets = { peek: 156, half: h * 0.46, full: fullH };
      let snap = order.reduce((best, s) => (Math.abs(targets[s] - visible) < Math.abs(targets[best] - visible) ? s : best), 'half');
      if (v > 0.5) snap = order[Math.max(0, order.indexOf(snap) - (visible > targets[snap] ? 0 : 1))] || 'peek';
      if (v < -0.5) snap = order[Math.min(2, order.indexOf(snap) + (visible < targets[snap] ? 0 : 1))] || 'full';
      setSnap(snap);
    };

    // Drag from the handle or the panel header; the list itself scrolls normally.
    const dragZones = [handle, document.querySelector('.tm-panel-head')];
    dragZones.forEach((z) => z.addEventListener('pointerdown', (e) => { if (z.closest('#tm-sheet')) onDown(e); }));
    sheet.addEventListener('pointermove', onMove);
    sheet.addEventListener('pointerup', onUp);
    sheet.addEventListener('pointercancel', onUp);
    handle.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp') { e.preventDefault(); setSnap(order[Math.min(2, order.indexOf(sheet.dataset.snap) + 1)]); }
      if (e.key === 'ArrowDown') { e.preventDefault(); setSnap(order[Math.max(0, order.indexOf(sheet.dataset.snap) - 1)]); }
    });
  }

  // ---------------------------------------------------------------------------
  // Swipe between days on the panel header (compact): the header follows the finger, then springs.
  // ---------------------------------------------------------------------------
  const gesture = { tracking: false, mode: null };
  function initDaySwipe() {
    const zone = $('tm-panel-head');
    const sheet = $('tm-sheet');
    const follow = [$('tm-title-text'), document.querySelector('.tm-badge')];
    let x0 = 0, y0 = 0, dx = 0, mode = null, id = null;
    const setX = (x, opacity) => follow.forEach((el) => { el.style.transform = x ? `translateX(${x}px)` : ''; el.style.opacity = opacity == null ? '' : opacity; });
    zone.addEventListener('pointerdown', (e) => {
      if (wide.matches || e.target.closest('button, a')) return;
      x0 = e.clientX; y0 = e.clientY; dx = 0; mode = null; id = e.pointerId;
      gesture.tracking = true; gesture.mode = null;
    });
    // The sheet captures the pointer once a drag starts, so follow moves on the sheet itself.
    sheet.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      const ddx = e.clientX - x0, ddy = e.clientY - y0;
      if (!mode && Math.hypot(ddx, ddy) > 8) mode = gesture.mode = Math.abs(ddx) > Math.abs(ddy) * 1.2 ? 'x' : 'y';
      if (mode !== 'x') return;
      dx = ddx;
      const edge = (dx > 0 && state.dayIdx === 0) || (dx < 0 && state.dayIdx === state.days.length - 1);
      const x = edge ? dx * 0.25 : dx * 0.6;
      setX(x, Math.max(0.35, 1 - Math.abs(x) / 260));
    }, true);
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      gesture.tracking = false;
      if (mode !== 'x') return;
      mode = null;
      const target = dx < -60 ? state.dayIdx + 1 : dx > 60 ? state.dayIdx - 1 : state.dayIdx;
      setX(0);
      if (target !== state.dayIdx && target >= 0 && target < state.days.length) selectDay(target);
      else {
        const sp = Motion.spring('fast');
        follow.forEach((el) => Motion.animate(el, [{ transform: `translateX(${dx * 0.4}px)` }, { transform: 'none' }], { duration: sp.duration, easing: sp.easing }));
      }
    };
    sheet.addEventListener('pointerup', end, true);
    sheet.addEventListener('pointercancel', end, true);
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------
  function bind() {
    $('tm-days').addEventListener('click', (e) => {
      const b = e.target.closest('.tm-day-btn');
      if (!b) return;
      const i = +b.dataset.i;
      if (i !== state.dayIdx) selectDay(i);
      else renderMap({ fit: true });
    });

    $('tm-tab-plan').addEventListener('click', () => { state.activeKey = null; setTab('plan'); renderMap({ fit: true }); });
    $('tm-tab-near').addEventListener('click', () => { state.activeKey = null; setTab('near'); renderMap({ fit: true }); });

    const onRowActivate = (e) => {
      const go = e.target.closest('[data-go-key]');
      if (go) { e.stopPropagation(); if (goKey === go.dataset.goKey && !$('tm-go-menu').hidden) closeGoMenu(); else openGoMenu(go, go.dataset.goKey); return; }
      if (e.target.closest('a, button')) return;
      const row = e.target.closest('[data-key]');
      if (!row || row.classList.contains('is-nogeo')) return;
      setActive(row.dataset.key);
    };
    ['tm-stops', 'tm-near'].forEach((id) => {
      $(id).addEventListener('click', onRowActivate);
      $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowActivate(e); } });
    });

    $('tm-view-near').addEventListener('click', (e) => {
      const r = e.target.closest('[data-radius]');
      const c = e.target.closest('[data-cat]');
      const ctr = e.target.closest('[data-center]');
      if (r) { state.radius = +r.dataset.radius; }
      else if (c) { state.cat = c.dataset.cat; }
      else if (ctr) {
        if (ctr.dataset.center === 'me' && !state.me) { startLocate({ thenNearby: true }); return; }
        state.center = ctr.dataset.center; state.radius = null;
      } else return;
      state.activeKey = null;
      renderNearby();
      renderMap({ fit: true });
    });

    $('tm-fit').addEventListener('click', () => {
      if (route.active && route.data) { map.easeTo({ pitch: 0, bearing: 0, duration: 0 }); fitPoints(route.data.coords.map((c) => ({ lng: c[0], lat: c[1] })), 17); return; }
      state.activeKey = null; closePopup(); renderMap({ fit: true });
    });
    $('tm-tilt').addEventListener('click', () => setTilt(!tilted));
    $('tm-locate').addEventListener('click', () => {
      if (state.me) focusPoint(state.me, 15);
      else startLocate();
    });

    // Directions: from popups, the Go menu, and the route / navigation controls.
    document.body.appendChild($('tm-go-menu')); // above the sheet's stacking context
    $('tm-map').addEventListener('click', (e) => {
      const b = e.target.closest('[data-dir]');
      if (b) { e.preventDefault(); startDirections(b.dataset.dir); }
    });
    $('tm-go-menu').addEventListener('click', (e) => {
      const it = e.target.closest('[data-go]');
      if (!it) return;
      const key = goKey;
      if (it.dataset.go === 'directions') { e.preventDefault(); startDirections(key); }
      closeGoMenu();
    });
    document.addEventListener('click', (e) => {
      if (!$('tm-go-menu').hidden && !e.target.closest('#tm-go-menu, [data-go-key]')) closeGoMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('tm-go-menu').hidden) closeGoMenu();
      else if (nav.active) stopNav();
      else if (route.active) closeDirections();
    });
    $('tm-route-close').addEventListener('click', closeDirections);
    if ('ResizeObserver' in window) {
      // Keep map controls clear of the route cards.
      new ResizeObserver(() => {
        const st = document.documentElement.style;
        st.setProperty('--tm-route-top-h', `${$('tm-route').getBoundingClientRect().bottom - $('tm-map').getBoundingClientRect().top}px`);
        st.setProperty('--tm-route-card-h', `${$('tm-route-card').offsetHeight + 24}px`);
      }).observe($('tm-route-card'));
    }
    $('tm-route').addEventListener('click', (e) => {
      const o = e.target.closest('[data-origin]');
      const m = e.target.closest('[data-mode]');
      if (o && o.dataset.origin !== route.originKind) { route.originKind = o.dataset.origin; computeRoute(); }
      if (m && m.dataset.mode !== route.mode) { route.mode = m.dataset.mode; computeRoute(); }
    });
    $('tm-nav-web').addEventListener('click', startNav);
    $('tm-nav-end').addEventListener('click', () => stopNav());
    $('tm-nav-recenter').addEventListener('click', () => {
      nav.follow = true;
      $('tm-nav-recenter').hidden = true;
      if (state.me) updateNav({ coords: { latitude: state.me.lat, longitude: state.me.lng, heading: null, speed: 0 } });
    });
    map.on('dragstart', (e) => {
      if (nav.active && e.originalEvent) { nav.follow = false; $('tm-nav-recenter').hidden = false; }
    });

    // Day stepping: buttons, a horizontal swipe on the panel header, arrow keys on the date chips.
    $('tm-prev').addEventListener('click', () => selectDay(state.dayIdx - 1));
    $('tm-next').addEventListener('click', () => selectDay(state.dayIdx + 1));
    initDaySwipe();
    $('tm-days').addEventListener('keydown', (e) => {
      if (!e.target.closest('.tm-day-btn')) return;
      const k = wide.matches ? { ArrowUp: -1, ArrowDown: 1 } : { ArrowLeft: -1, ArrowRight: 1 };
      if (!(e.key in k)) return;
      e.preventDefault();
      selectDay(state.dayIdx + k[e.key]);
      const b = document.querySelector(`.tm-day-btn[data-i="${state.dayIdx}"]`);
      if (b) b.focus({ preventScroll: true });
    });

    // Theme: a circular reveal from the button where View Transitions exist, a plain swap elsewhere.
    const themeBtn = $('tm-theme');
    const applyTheme = (t) => {
      document.documentElement.setAttribute('data-theme', t);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-surface-container').trim());
      themeBtn.setAttribute('aria-label', t === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
      themeBtn.querySelector('.material-symbols-rounded').textContent = t === 'light' ? 'dark_mode' : 'light_mode';
      if (map) { setBasemap(); if (!route.active) renderMap({ fit: false }); }
    };
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    themeBtn.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('jct-theme', next); } catch (e) { /* ignore */ }
      if (!document.startViewTransition || Motion.reduced) { applyTheme(next); return; }
      const r = themeBtn.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      const vt = document.startViewTransition(() => applyTheme(next));
      vt.ready.then(() => {
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
          { duration: 500, easing: 'cubic-bezier(.2, 0, 0, 1)', pseudoElement: '::view-transition-new(root)' },
        );
      }).catch(() => {});
    });

    // Status line: countdown before the trip, "Day n of 12" during it, Tokyo time always.
    const status = $('tm-status');
    const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false });
    const tick = () => {
      const today = jstToday();
      const first = state.days[0].date, last = state.days[state.days.length - 1].date;
      const dayMs = 86400000;
      let lead;
      if (today < first) {
        const n = Math.round((Date.parse(`${first}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / dayMs);
        lead = n === 1 ? 'Trip starts tomorrow' : `${n} days to go`;
      } else if (today > last) lead = 'Trip complete';
      else lead = `Day ${state.days.findIndex((d) => d.date === today) + 1} of ${state.days.length}`;
      status.textContent = `${lead} · Tokyo ${fmt.format(new Date())}`;
    };
    tick(); setInterval(tick, 15000);

    wide.addEventListener('change', () => {
      placePanel();
      setTimeout(() => moveIndicator(false), 20);
      setTimeout(() => { map.resize(); if (!route.active) renderMap({ fit: true }); }, 50);
    });
    window.addEventListener('resize', () => { if (map) map.resize(); moveIndicator(false); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => moveIndicator(false));
    window.addEventListener('hashchange', () => {
      const n = parseInt((location.hash.match(/^#d(\d+)/) || [])[1], 10);
      if (n && n - 1 !== state.dayIdx) selectDay(n - 1);
    });
  }

  function initialDay() {
    const n = parseInt((location.hash.match(/^#d(\d+)/) || [])[1], 10);
    if (n >= 1 && n <= state.days.length) return n - 1;
    const today = jstToday();
    const t = state.days.findIndex((d) => d.date === today);
    return t >= 0 ? t : 0;
  }

  async function boot() {
    try {
      const [it, places] = await Promise.all([
        fetch('data/itinerary.json').then((r) => r.json()),
        fetch('data/saved-places.json').then((r) => r.json()),
      ]);
      state.days = it.days;
      state.places = places;
    } catch (e) {
      $('tm-day-title').textContent = 'Could not load the trip data';
      return;
    }
    initMap();
    renderDays();
    bind();
    initSheet();
    state.dayIdx = initialDay();
    selectDay(state.dayIdx, { fit: false, scroll: true, animate: false });
    requestAnimationFrame(() => { moveIndicator(false); staggerRows(); });
    setSnap(wide.matches ? 'half' : 'half');
    setTimeout(() => { map.resize(); renderMap({ fit: true }); }, 60);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
