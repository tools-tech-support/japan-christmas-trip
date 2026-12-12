/* Trip Map: day board + Leaflet map + nearby saved places (off-schedule). */
(() => {
  'use strict';

  const CATS = {
    ramen:      { label: 'Ramen',              emoji: '🍜', color: '#ef4444', group: 'eat' },
    sushi:      { label: 'Sushi & Japanese',   emoji: '🍣', color: '#f97316', group: 'eat' },
    steak:      { label: 'Yakiniku & steak',   emoji: '🥩', color: '#c2410c', group: 'eat' },
    restaurant: { label: 'Restaurants',        emoji: '🍽️', color: '#f59e0b', group: 'eat' },
    cafe:       { label: 'Cafés',              emoji: '☕', color: '#a16207', group: 'eat' },
    dessert:    { label: 'Desserts',           emoji: '🍰', color: '#ec4899', group: 'eat' },
    bar:        { label: 'Bars & izakaya',     emoji: '🍶', color: '#8b5cf6', group: 'eat' },
    attraction: { label: 'Attractions',        emoji: '🎡', color: '#2f6bff', group: 'visit' },
    landmark:   { label: 'Landmarks & views',  emoji: '🗼', color: '#06b6d4', group: 'visit' },
    temple:     { label: 'Temples & shrines',  emoji: '⛩️', color: '#e11d48', group: 'visit' },
    shopping:   { label: 'Shopping',           emoji: '🛍️', color: '#17b26a', group: 'visit' },
    thrift:     { label: 'Thrift & second-hand', emoji: '♻️', color: '#84cc16', group: 'visit' },
    hotel:      { label: 'Stays',              emoji: '🛏️', color: '#94979f', group: 'other' },
  };
  const GROUPS = [
    { id: 'all', label: 'All' },
    { id: 'eat', label: '🍴 Eat' },
    { id: 'visit', label: '📍 Visit & shop' },
  ];
  const RADII = [0.5, 1, 2, 5, 10];
  const KIND_COLOR = { meal: '#ff5b1f', visit: '#7ea6ff', evening: '#f59e0b', transit: '#17b26a' };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wide = window.matchMedia('(min-width: 960px)');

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
  // OpenStreetMap raster tiles (no key). Dark mode is a CSS filter on the tile pane (map.css).
  const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

  function initMap() {
    map = L.map('tm-map', { zoomControl: true, attributionControl: true, tap: true, zoomSnap: 0.5 });
    map.zoomControl.setPosition('bottomright');
    tiles = L.tileLayer(TILE_URL, {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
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
  function renderDays() {
    const today = jstToday();
    $('tm-days').innerHTML = state.days.map((d, i) => `
      <li class="tm-day" data-i="${i}">
        <button type="button" class="tm-day-btn" data-i="${i}" aria-current="${i === state.dayIdx}" aria-label="Day ${d.n}: ${esc(d.title)}, ${esc(dayLabel(d))}">
          <span class="tm-day-code">D${pad2(d.n)}</span>
          <span class="tm-day-date">${esc(dayLabel(d))}</span>
          <span class="tm-day-title">${esc(d.title)}</span>
          <span class="tm-day-route">${esc(d.gate)} · ${esc(d.route)}</span>
          ${d.date === today ? '<span class="tm-today">TODAY</span>' : ''}
        </button>
      </li>`).join('');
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

  function selectDay(i, { fit = true, scroll = true } = {}) {
    state.dayIdx = Math.max(0, Math.min(state.days.length - 1, i));
    state.radius = null;
    state.activeKey = null;
    document.querySelectorAll('.tm-day-btn').forEach((b) => b.setAttribute('aria-current', String(+b.dataset.i === state.dayIdx)));
    placePanel();
    const btn = document.querySelector(`.tm-day-btn[data-i="${state.dayIdx}"]`);
    if (scroll && btn) btn.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    try { history.replaceState(null, '', `#d${state.days[state.dayIdx].n}`); } catch (e) { /* ignore */ }
    renderPanel();
    renderMap({ fit });
  }

  // ---------------------------------------------------------------------------
  // Panel: schedule + nearby
  // ---------------------------------------------------------------------------
  function renderPanel() {
    const d = state.days[state.dayIdx];
    $('tm-panel-flap').innerHTML = `D${pad2(d.n)}`.split('').map((c) => `<span class="flap-tile flap-tile--sm flap-tile--light">${c}</span>`).join('');
    $('tm-day-title').textContent = d.title;
    const bits = [dayLabel(d), d.route];
    if (d.kickoff) bits.push(`Kick-off ${d.kickoff}`);
    $('tm-day-meta').textContent = bits.join(' · ');

    // Schedule
    const stay = stayFor(state.dayIdx);
    const rows = d.stops.map((s, k) => {
      const geo = hasGeo(s);
      const key = `s${k}`;
      return `
        <li class="tm-row${geo ? '' : ' is-nogeo'}${state.activeKey === key ? ' is-active' : ''}" data-key="${key}" ${geo ? 'tabindex="0"' : ''}>
          <span class="flap-tile tm-seq" style="${geo ? '' : 'opacity:.5'}">${esc(s.seq)}</span>
          <div class="tm-row-main">
            <div class="tm-row-top">
              <span class="stop-type stop-type--${esc(s.kind || 'visit')}">${esc(s.type)}</span>
            </div>
            <span class="tm-row-name" style="white-space:normal">${esc(s.name)}</span>
            ${s.note ? `<span class="tm-row-sub" style="white-space:normal">${esc(s.note)}</span>` : ''}
          </div>
          ${geo ? `<a class="tm-go" href="${dirUrl(s)}" target="_blank" rel="noopener noreferrer" aria-label="Directions to ${esc(s.name)}">Go</a>` : ''}
        </li>`;
    }).join('');
    const stayHtml = stay ? `
      <div class="tm-stay${hasGeo(stay) ? '' : ' is-nogeo'}" data-key="stay" ${hasGeo(stay) ? 'tabindex="0"' : ''}>
        <span aria-hidden="true">🛏️</span><span>Stay tonight · <strong>${esc(stay.name)}</strong></span>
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
          <a class="tm-go" href="${dirUrl(x.p)}" target="_blank" rel="noopener noreferrer" aria-label="Directions to ${esc(x.p.name)}">Go</a>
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
    $('tm-view-plan').hidden = !plan;
    $('tm-view-near').hidden = plan;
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
        color: '#ff5b1f', weight: 3, opacity: near ? 0.35 : 0.8, dashArray: '6 8', interactive: false,
      }).addTo(layerStops);
    }

    // Scheduled stops
    d.stops.forEach((s, k) => {
      if (!hasGeo(s)) return;
      const key = `s${k}`;
      const icon = L.divIcon({
        className: '',
        html: `<div class="tm-pin${near ? ' is-dim' : ''}${state.activeKey === key ? ' is-active' : ''}" style="--pin:${KIND_COLOR[s.kind] || '#f4f4f2'}">${esc(s.seq)}</div>`,
        iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -16],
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
      const icon = L.divIcon({ className: '', html: '<div class="tm-pin tm-pin--stay">🛏</div>', iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -16] });
      const m = L.marker([stay.lat, stay.lng], { icon, title: stay.name, zIndexOffset: 400 })
        .bindPopup(`<div class="tm-pop-kicker">Stay</div><div class="tm-pop-name">${esc(stay.name)}</div><p class="tm-pop-sub"></p><div class="tm-pop-actions"><a class="is-primary" href="${dirUrl(stay)}" target="_blank" rel="noopener noreferrer">Directions</a>${stay.map ? `<a href="${esc(stay.map)}" target="_blank" rel="noopener noreferrer">Google Maps</a>` : ''}</div>`)
        .addTo(layerStops);
      markerByKey.set('stay', m);
    }

    // Nearby saved places
    if (near) {
      for (const a of lastNear.anchors) {
        L.circle([a.lat, a.lng], {
          radius: state.radius * 1000, color: '#ff5b1f', weight: 1, opacity: 0.35, fillOpacity: 0.04, interactive: false,
        }).addTo(layerRings);
      }
      lastNear.shown.forEach((x, k) => {
        const c = CATS[x.p.cat] || CATS.attraction;
        const key = `n${k}`;
        const icon = L.divIcon({
          className: '',
          html: `<div class="tm-dot${state.activeKey === key ? ' is-active' : ''}" style="--cat:${c.color}">${c.emoji}</div>`,
          iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -14],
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
    let startY = 0, startT = 0, lastY = 0, lastT = 0, dragging = false, moved = false, base = 0, fullH = 0;

    const currentOffset = () => {
      const m = new DOMMatrixReadOnly(getComputedStyle(sheet).transform);
      return m.m42;
    };

    const onDown = (e) => {
      if (wide.matches) return;
      if (e.target.closest('button[role="tab"], a, .tm-chip')) return;
      dragging = true; moved = false;
      startY = lastY = e.clientY; startT = lastT = performance.now();
      base = currentOffset();
      fullH = sheet.getBoundingClientRect().height;
      sheet.classList.add('is-dragging');
      sheet.setPointerCapture(e.pointerId);
    };
    const onMove = (e) => {
      if (!dragging) return;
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
        if (e.target.closest('#tm-sheet-handle')) {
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

    // Theme
    const themeBtn = $('tm-theme');
    const applyTheme = (t) => {
      document.documentElement.setAttribute('data-theme', t);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', t === 'light' ? '#f5f5f2' : '#0e0f11');
      themeBtn.setAttribute('aria-label', t === 'light' ? 'Switch to dark mode' : 'Switch to light mode');
      themeBtn.querySelector('.icon-sun').hidden = t === 'light';
      themeBtn.querySelector('.icon-moon').hidden = t !== 'light';
    };
    applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
    themeBtn.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      applyTheme(next);
      try { localStorage.setItem('jct-theme', next); } catch (e) { /* ignore */ }
    });

    // Clock
    const clock = $('tm-clock');
    const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false });
    const tick = () => { clock.textContent = `TOKYO · ${fmt.format(new Date())} JST`; };
    tick(); setInterval(tick, 15000);

    wide.addEventListener('change', () => {
      placePanel();
      setTimeout(() => { map.invalidateSize(); renderMap({ fit: true }); }, 50);
    });
    window.addEventListener('resize', () => map && map.invalidateSize());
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
    selectDay(state.dayIdx, { fit: false, scroll: true });
    setSnap(wide.matches ? 'half' : 'half');
    setTimeout(() => { map.invalidateSize(); renderMap({ fit: true }); }, 60);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
