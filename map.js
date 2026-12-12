/* Trip Map: day board + Leaflet map + nearby saved places (off-schedule). */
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

  let map, tiles, layerStops, layerNear, layerRings, meMarker, meWatch;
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
  // Map setup
  // ---------------------------------------------------------------------------
  // Esri Canvas basemaps (no key): a quiet grey base plus a separate English label layer,
  // in a light and a dark version, so the trip's own pins carry the colour.
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
  const BASEMAPS = {
    light: { base: `${ESRI}/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`, labels: `${ESRI}/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}` },
    dark: { base: `${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, labels: `${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}` },
  };
  const ESRI_ATTR = '&copy; <a href="https://www.esri.com/">Esri</a>, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>';
  let basemapTheme = null, labels;

  function setBasemap() {
    if (!map) return;
    const t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    if (t === basemapTheme) return;
    basemapTheme = t;
    if (tiles) map.removeLayer(tiles);
    if (labels) map.removeLayer(labels);
    const opts = { maxZoom: 19, maxNativeZoom: 16, attribution: ESRI_ATTR, detectRetina: false };
    tiles = L.tileLayer(BASEMAPS[t].base, opts).addTo(map);
    labels = L.tileLayer(BASEMAPS[t].labels, { ...opts, pane: 'tm-labels', attribution: '' }).addTo(map);
  }

  function initMap() {
    map = L.map('tm-map', { zoomControl: true, attributionControl: true, tap: true, zoomSnap: 0.5 });
    map.zoomControl.setPosition('bottomright');
    map.attributionControl.setPrefix('<a href="https://leafletjs.com/">Leaflet</a>');
    L.Popup.prototype.options.autoPanPaddingTopLeft = L.point(16, 48); // clear the rounded top bar
    map.createPane('tm-labels');
    map.getPane('tm-labels').style.zIndex = 350; // above tiles and route lines, below pins and popups
    map.getPane('tm-labels').style.pointerEvents = 'none';
    setBasemap();
    layerRings = L.layerGroup().addTo(map);
    layerNear = L.layerGroup().addTo(map);
    layerStops = L.layerGroup().addTo(map);
    map.setView([35.68, 139.76], 11);
  }

  /** Pixels of map hidden under the bottom sheet (phones only). */
  function sheetCover() {
    if (wide.matches) return 0;
    const sheet = $('tm-sheet');
    const rect = sheet.getBoundingClientRect();
    const mapRect = $('tm-map').getBoundingClientRect();
    return Math.max(0, mapRect.bottom - rect.top);
  }

  function fitPoints(pts, maxZoom = 15) {
    if (!pts.length) return;
    const b = L.latLngBounds(pts.map((p) => [p.lat, p.lng]));
    map.fitBounds(b.pad(0.08), {
      paddingTopLeft: [24, 24],
      paddingBottomRight: [wide.matches ? 24 : 64, 24 + sheetCover()],
      maxZoom,
      animate: true,
    });
  }

  function focusPoint(p, zoom) {
    const z = Math.max(map.getZoom(), zoom || 16);
    const pt = map.project([p.lat, p.lng], z);
    pt.y += sheetCover() / 2;
    map.flyTo(map.unproject(pt, z), z, { duration: 0.6 });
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
          ${geo ? `<a class="tm-go" href="${dirUrl(s)}" target="_blank" rel="noopener noreferrer" aria-label="Directions to ${esc(s.name)}"><span class="material-symbols-rounded" aria-hidden="true">near_me</span>Go</a>` : ''}
        </li>`;
    }).join('');
    const stayHtml = stay ? `
      <div class="tm-stay${hasGeo(stay) ? '' : ' is-nogeo'}" data-key="stay" ${hasGeo(stay) ? 'tabindex="0"' : ''}>
        <span class="material-symbols-rounded" aria-hidden="true">bed</span><span>Stay tonight · <strong>${esc(stay.name)}</strong></span>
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
          <a class="tm-go" href="${dirUrl(x.p)}" target="_blank" rel="noopener noreferrer" aria-label="Directions to ${esc(x.p.name)}"><span class="material-symbols-rounded" aria-hidden="true">near_me</span>Go</a>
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
  function popupStop(d, s) {
    return `
      <div class="tm-pop-kicker">D${pad2(d.n)} · ${esc(s.seq)} · ${esc(s.type)}</div>
      <div class="tm-pop-name">${esc(s.name)}</div>
      ${s.note ? `<p class="tm-pop-sub">${esc(s.note)}</p>` : '<p class="tm-pop-sub"></p>'}
      <div class="tm-pop-actions">
        <a class="is-primary" href="${dirUrl(s)}" target="_blank" rel="noopener noreferrer">Directions</a>
        ${s.map ? `<a href="${esc(s.map)}" target="_blank" rel="noopener noreferrer">Google Maps</a>` : ''}
      </div>`;
  }

  function popupPlace(x) {
    const c = CATS[x.p.cat] || CATS.attraction;
    const from = state.center === 'me' && state.me ? 'from you' : `from ${esc(x.near.name)}`;
    const sub = [(x.p.lists || []).join(' · '), x.p.addr].filter(Boolean).map(esc).join('<br>');
    return `
      <div class="tm-pop-kicker">${c.emoji} ${esc(c.label)} · ${fmtDist(x.d)} ${from}</div>
      <div class="tm-pop-name">${esc(x.p.name)}</div>
      <p class="tm-pop-sub">${sub}</p>
      <div class="tm-pop-actions">
        <a class="is-primary" href="${dirUrl(x.p)}" target="_blank" rel="noopener noreferrer">Directions</a>
        <a href="${searchUrl(x.p)}" target="_blank" rel="noopener noreferrer">Google Maps</a>
      </div>`;
  }

  function renderMap({ fit }) {
    if (!map) return;
    layerStops.clearLayers();
    layerNear.clearLayers();
    layerRings.clearLayers();
    markerByKey.clear();

    const i = state.dayIdx;
    const d = state.days[i];
    const near = state.tab === 'near';

    // Route line
    const geoStops = d.stops.filter(hasGeo);
    if (geoStops.length > 1) {
      L.polyline(geoStops.map((s) => [s.lat, s.lng]), {
        color: getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-primary').trim() || '#ad3300', weight: 3, opacity: near ? 0.35 : 0.8, dashArray: '6 8', interactive: false,
      }).addTo(layerStops);
    }

    // Scheduled stops
    d.stops.forEach((s, k) => {
      if (!hasGeo(s)) return;
      const key = `s${k}`;
      const icon = L.divIcon({
        className: '',
        html: `<div class="tm-pin${near ? ' is-dim' : ''}${state.activeKey === key ? ' is-active' : ''}" style="--pin:${KIND_COLOR[s.kind] || KIND_COLOR.visit};--i:${k}">${+s.seq}</div>`,
        iconSize: [32, 32], iconAnchor: [16, 16], popupAnchor: [0, -18],
      });
      const m = L.marker([s.lat, s.lng], { icon, title: s.name, zIndexOffset: 500, keyboard: true })
        .bindPopup(popupStop(d, s), { autoPanPaddingBottomRight: [20, 20 + sheetCover()] })
        .on('click', () => setActive(key, { pan: false }))
        .addTo(layerStops);
      markerByKey.set(key, m);
    });

    // Stay
    const stay = stayFor(i);
    if (hasGeo(stay)) {
      const icon = L.divIcon({ className: '', html: `<div class="tm-pin tm-pin--stay" style="--i:${d.stops.length}"><span class="material-symbols-rounded" aria-hidden="true">bed</span></div>`, iconSize: [32, 32], iconAnchor: [16, 16], popupAnchor: [0, -18] });
      const m = L.marker([stay.lat, stay.lng], { icon, title: stay.name, zIndexOffset: 400 })
        .bindPopup(`<div class="tm-pop-kicker">Stay</div><div class="tm-pop-name">${esc(stay.name)}</div><p class="tm-pop-sub"></p><div class="tm-pop-actions"><a class="is-primary" href="${dirUrl(stay)}" target="_blank" rel="noopener noreferrer">Directions</a>${stay.map ? `<a href="${esc(stay.map)}" target="_blank" rel="noopener noreferrer">Google Maps</a>` : ''}</div>`)
        .addTo(layerStops);
      markerByKey.set('stay', m);
    }

    // Nearby saved places
    if (near) {
      for (const a of lastNear.anchors) {
        L.circle([a.lat, a.lng], {
          radius: state.radius * 1000, color: getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-primary').trim() || '#ad3300', weight: 1, opacity: 0.35, fillOpacity: 0.04, interactive: false,
        }).addTo(layerRings);
      }
      lastNear.shown.forEach((x, k) => {
        const c = CATS[x.p.cat] || CATS.attraction;
        const key = `n${k}`;
        const icon = L.divIcon({
          className: '',
          html: `<div class="tm-dot${state.activeKey === key ? ' is-active' : ''}" style="--cat:${c.color};--i:${Math.min(k, 20)}">${c.emoji}</div>`,
          iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -16],
        });
        const m = L.marker([x.p.lat, x.p.lng], { icon, title: x.p.name })
          .bindPopup(popupPlace(x), { autoPanPaddingBottomRight: [20, 20 + sheetCover()] })
          .on('click', () => setActive(key, { pan: false }))
          .addTo(layerNear);
        markerByKey.set(key, m);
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
      const el = m.getElement && m.getElement();
      const inner = el && el.firstElementChild;
      if (inner) inner.classList.toggle('is-active', k === key);
    });
    const m = markerByKey.get(key);
    if (!m) return;
    if (pan) {
      // Phones: drop the sheet so the map and its popup get the screen.
      if (!wide.matches) setSnap('peek');
      const ll = m.getLatLng();
      focusPoint({ lat: ll.lat, lng: ll.lng }, 16);
      setTimeout(() => m.openPopup(), 650);
    }
    const row = document.querySelector(`.tm-row[data-key="${key}"], .tm-stay[data-key="${key}"]`);
    if (row && !pan) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---------------------------------------------------------------------------
  // Location
  // ---------------------------------------------------------------------------
  function startLocate({ thenNearby = false } = {}) {
    if (!('geolocation' in navigator)) { toast('Location is not available on this device'); return; }
    $('tm-locate').setAttribute('aria-pressed', 'true');
    let first = true;
    if (meWatch != null) navigator.geolocation.clearWatch(meWatch);
    meWatch = navigator.geolocation.watchPosition((pos) => {
      state.me = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      const ll = [state.me.lat, state.me.lng];
      if (!meMarker) {
        meMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="tm-me"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }), zIndexOffset: 1000, interactive: false }).addTo(map);
      } else {
        meMarker.setLatLng(ll);
      }
      if (first) {
        first = false;
        if (thenNearby) {
          state.center = 'me';
          state.radius = null;
          renderNearby();
          renderMap({ fit: true });
        } else {
          focusPoint(state.me, 15);
        }
      } else if (state.center === 'me' && state.tab === 'near') {
        renderNearby();
        renderMap({ fit: false });
      }
    }, (err) => {
      $('tm-locate').setAttribute('aria-pressed', 'false');
      toast(err.code === 1 ? 'Location permission was denied' : 'Could not get your location');
      if (state.center === 'me') { state.center = 'day'; renderNearby(); renderMap({ fit: false }); }
    }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 15000 });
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
      if (e.target.closest('a')) return;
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

    $('tm-fit').addEventListener('click', () => { state.activeKey = null; map.closePopup(); renderMap({ fit: true }); });
    $('tm-locate').addEventListener('click', () => {
      if (state.me) focusPoint(state.me, 15);
      else startLocate();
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
      if (map) { setBasemap(); renderMap({ fit: false }); }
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
      setTimeout(() => { map.invalidateSize(); renderMap({ fit: true }); }, 50);
    });
    window.addEventListener('resize', () => { if (map) map.invalidateSize(); moveIndicator(false); });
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
    setTimeout(() => { map.invalidateSize(); renderMap({ fit: true }); }, 60);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
