(() => {
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------------------------------------------------------------------------
  // 1. Live Tokyo JST Clock
  // ---------------------------------------------------------------------------
  const clockEl = document.getElementById('jst-clock');
  const jstFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tokyo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  function updateClock() {
    if (!clockEl) return;
    clockEl.textContent = `TOKYO · ${jstFormatter.format(new Date())} JST`;
  }
  updateClock();
  setInterval(updateClock, 15000);

  // ---------------------------------------------------------------------------
  // 2. Mechanical Split-Flap Sound Engine (Muted by default)
  // ---------------------------------------------------------------------------
  let soundEnabled = false;
  let audioCtx = null;
  const soundBtn = document.getElementById('sound-toggle');

  function playFlapTick() {
    if (!soundEnabled) return;
    try {
      if (!audioCtx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(62, now + 0.028);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.035);
    } catch {
      // Ignore audio errors if blocked by browser policy
    }
  }

  if (soundBtn) {
    soundBtn.addEventListener('click', () => {
      soundEnabled = !soundEnabled;
      soundBtn.setAttribute('aria-pressed', String(soundEnabled));
      soundBtn.setAttribute('aria-label', soundEnabled ? 'Mute split-flap sound' : 'Turn split-flap sound on');
      const iconOn = soundBtn.querySelector('.icon-sound-on');
      const iconOff = soundBtn.querySelector('.icon-sound-off');
      if (iconOn && iconOff) {
        iconOn.hidden = !soundEnabled;
        iconOff.hidden = soundEnabled;
      }
      if (soundEnabled) playFlapTick();
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Dark / Light Theme Toggle
  // ---------------------------------------------------------------------------
  const themeBtn = document.getElementById('theme-toggle');
  const themeMeta = document.querySelector('meta[name="theme-color"]');

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    if (themeMeta) {
      themeMeta.setAttribute('content', theme === 'light' ? '#f5f5f2' : '#0e0f11');
    }
    if (themeBtn) {
      const isLight = theme === 'light';
      themeBtn.setAttribute('aria-label', isLight ? 'Switch to dark mode' : 'Switch to light mode');
      const sunIcon = themeBtn.querySelector('.icon-sun');
      const moonIcon = themeBtn.querySelector('.icon-moon');
      if (sunIcon && moonIcon) {
        sunIcon.hidden = isLight;
        moonIcon.hidden = !isLight;
      }
    }
  }

  let initialTheme = 'dark';
  try {
    const savedTheme = localStorage.getItem('jct-theme');
    if (savedTheme === 'light' || savedTheme === 'dark') {
      initialTheme = savedTheme;
    }
  } catch {
    // Ignore storage issues
  }
  applyTheme(initialTheme);

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      const next = current === 'light' ? 'dark' : 'light';
      applyTheme(next);
      playFlapTick();
      try {
        localStorage.setItem('jct-theme', next);
      } catch {
        // Ignore storage issues
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Split-Flap Animator Helper
  // ---------------------------------------------------------------------------
  const FLAP_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

  function animateFlapTiles(container, targetString, lightVariant = false, sizeClass = 'flap-tile--sm') {
    if (!container) return;
    const text = targetString.toUpperCase();
    container.innerHTML = '';
    [...text].forEach((ch, idx) => {
      const span = document.createElement('span');
      if (ch === ' ') {
        span.className = `flap-tile ${sizeClass} flap-tile--space`;
        span.textContent = ' ';
        container.appendChild(span);
        return;
      }
      span.className = `flap-tile ${sizeClass}${lightVariant ? ' flap-tile--light' : ''}`;
      container.appendChild(span);

      if (prefersReducedMotion) {
        span.textContent = ch;
        return;
      }

      const steps = 3 + (idx % 3);
      let step = 0;
      const timer = setInterval(() => {
        step += 1;
        span.classList.remove('is-flipping');
        void span.offsetWidth;
        span.classList.add('is-flipping');
        if (step >= steps) {
          span.textContent = ch;
          clearInterval(timer);
        } else {
          span.textContent = FLAP_CHARS[Math.floor(Math.random() * FLAP_CHARS.length)];
        }
      }, 42 + idx * 10);
    });
  }

  // ---------------------------------------------------------------------------
  // 5. Hero Graphic Window Switcher
  // ---------------------------------------------------------------------------
  const heroPhoto = document.getElementById('hero-photo');
  const heroCaptionTitle = document.getElementById('hero-caption-title');
  const heroCaptionSub = document.getElementById('hero-caption-sub');
  const heroHudCoords = document.getElementById('hero-hud-coords');
  const heroFlapLabel = document.getElementById('hero-flap-label');
  const heroStageBtn = document.getElementById('hero-stage-trigger');
  const heroThumbs = document.querySelectorAll('.hero-thumb');

  heroThumbs.forEach((btn) => {
    btn.addEventListener('click', () => {
      heroThumbs.forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      const src = btn.dataset.src;
      const title = btn.dataset.title || '';
      const sub = btn.dataset.sub || '';
      const coords = btn.dataset.coords || '';
      const code = btn.dataset.code || '';

      if (heroPhoto && src) {
        heroPhoto.src = src;
        heroPhoto.alt = title;
      }
      if (heroStageBtn && src) {
        heroStageBtn.dataset.lightboxSrc = src;
        heroStageBtn.dataset.lightboxLabel = `${title} · ${sub}`;
      }
      if (heroCaptionTitle) heroCaptionTitle.textContent = title;
      if (heroCaptionSub) heroCaptionSub.textContent = sub;
      if (heroHudCoords) heroHudCoords.textContent = coords;
      if (heroFlapLabel && code) animateFlapTiles(heroFlapLabel, code, false, 'flap-tile--sm');
      playFlapTick();
    });
  });

  // ---------------------------------------------------------------------------
  // 6. Departures Route Board Hover/Focus Window Preview
  // ---------------------------------------------------------------------------
  const routeRows = document.querySelectorAll('.route-row');
  const previewImg = document.getElementById('route-preview-img');
  const previewCode = document.getElementById('route-preview-code');
  const previewStatus = document.getElementById('route-preview-status');
  const previewTitle = document.getElementById('route-preview-title');
  const previewDesc = document.getElementById('route-preview-desc');
  const previewStay = document.getElementById('route-preview-stay');
  const previewLink = document.getElementById('route-preview-link');

  function activateRoutePreview(row) {
    if (!row) return;
    routeRows.forEach((r) => r.classList.remove('is-active'));
    row.classList.add('is-active');

    if (previewImg && row.dataset.img) {
      previewImg.src = row.dataset.img;
      previewImg.alt = row.dataset.title || '';
    }
    if (previewCode) previewCode.textContent = row.dataset.code || '';
    if (previewStatus) {
      previewStatus.className = `status-badge ${row.dataset.statusClass || 'status--ontime'}`;
      previewStatus.innerHTML = `<span class="status-dot" aria-hidden="true"></span>${row.dataset.statusLabel || ''}`;
    }
    if (previewTitle) previewTitle.textContent = row.dataset.title || '';
    if (previewDesc) previewDesc.textContent = row.dataset.desc || '';
    if (previewStay) previewStay.textContent = row.dataset.stay || '';
    if (previewLink && row.getAttribute('href')) {
      previewLink.setAttribute('href', row.getAttribute('href'));
    }
  }

  routeRows.forEach((row) => {
    row.addEventListener('mouseenter', () => activateRoutePreview(row));
    row.addEventListener('focus', () => activateRoutePreview(row));
  });

  // ---------------------------------------------------------------------------
  // 7. Flight Log Split-Flap Trigger on Scroll
  // ---------------------------------------------------------------------------
  const flightLogSection = document.getElementById('flight-log');
  if (flightLogSection && 'IntersectionObserver' in window && !prefersReducedMotion) {
    let flightLogAnimated = false;
    const logObserver = new IntersectionObserver(
      (entries) => {
        if (flightLogAnimated) return;
        if (entries.some((e) => e.isIntersecting)) {
          flightLogAnimated = true;
          document.querySelectorAll('.js-stat-flap').forEach((row) => {
            const tiles = row.querySelectorAll('.flap-tile');
            tiles.forEach((tile, i) => {
              const target = tile.dataset.target || tile.textContent;
              let ticks = 0;
              const iv = setInterval(() => {
                ticks += 1;
                tile.classList.remove('is-flipping');
                void tile.offsetWidth;
                tile.classList.add('is-flipping');
                if (ticks >= 4 + i * 2) {
                  tile.textContent = target;
                  clearInterval(iv);
                } else {
                  tile.textContent = String(Math.floor(Math.random() * 10));
                }
              }, 48);
            });
          });
          logObserver.disconnect();
        }
      },
      { threshold: 0.25 }
    );
    logObserver.observe(flightLogSection);
  }

  // ---------------------------------------------------------------------------
  // 8. Per-Day 50/50 Photo Stage Sync (Thumbs + Stop Rows)
  // ---------------------------------------------------------------------------
  document.querySelectorAll('.trip-day').forEach((dayEl) => {
    const stageTrigger = dayEl.querySelector('.day-stage');
    const stageImg = dayEl.querySelector('.day-stage img');
    const stageLabel = dayEl.querySelector('.day-stage-label');
    const thumbs = dayEl.querySelectorAll('.day-thumb');
    const stopRows = dayEl.querySelectorAll('.stop-row[data-photo]');

    function setDayPhoto(src, label, activeThumbSrc = src) {
      if (!stageImg || !src) return;
      if (stageImg.getAttribute('src') !== src) {
        stageImg.setAttribute('src', src);
      }
      stageImg.setAttribute('alt', label || '');
      if (stageLabel) stageLabel.textContent = label || '';
      if (stageTrigger) {
        stageTrigger.dataset.lightboxSrc = src;
        stageTrigger.dataset.lightboxLabel = label || '';
      }
      thumbs.forEach((t) => {
        t.classList.toggle('is-active', t.dataset.src === activeThumbSrc);
      });
      stopRows.forEach((s) => {
        s.classList.toggle('is-previewing', s.dataset.photo === activeThumbSrc);
      });
    }

    thumbs.forEach((thumb) => {
      thumb.addEventListener('click', () => {
        setDayPhoto(thumb.dataset.src, thumb.dataset.label, thumb.dataset.src);
        playFlapTick();
      });
    });

    stopRows.forEach((row) => {
      const triggerPreview = () => {
        setDayPhoto(row.dataset.photo, row.dataset.photoLabel, row.dataset.photo);
      };
      row.addEventListener('mouseenter', triggerPreview);
      row.addEventListener('click', (e) => {
        if (e.target.closest('a')) return;
        triggerPreview();
        playFlapTick();
      });
    });
  });

  // ---------------------------------------------------------------------------
  // 9. Itinerary Leg Filters & Active Date Tracking
  // ---------------------------------------------------------------------------
  const filterPills = document.querySelectorAll('.filter-pill');
  const tripDays = document.querySelectorAll('.trip-day');
  const dateLinks = document.querySelectorAll('.date-link');

  function applyLegFilter(leg) {
    filterPills.forEach((pill) => {
      const active = pill.dataset.filter === leg;
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-pressed', String(active));
    });
    tripDays.forEach((day) => {
      const show = leg === 'all' || day.dataset.leg === leg;
      day.classList.toggle('is-hidden', !show);
    });
    dateLinks.forEach((link) => {
      const show = leg === 'all' || link.dataset.leg === leg;
      const li = link.closest('li');
      if (li) li.hidden = !show;
    });
  }

  filterPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      applyLegFilter(pill.dataset.filter || 'all');
      playFlapTick();
    });
  });

  function updateCurrentDateByHash() {
    if (!location.hash) return;
    dateLinks.forEach((link) => {
      if (link.hash === location.hash) {
        link.setAttribute('aria-current', 'location');
      } else {
        link.removeAttribute('aria-current');
      }
    });
  }

  if ('IntersectionObserver' in window) {
    const dayObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (!visible.length) return;
        const id = `#${visible[0].target.id}`;
        dateLinks.forEach((link) => {
          if (link.hash === id) {
            link.setAttribute('aria-current', 'location');
          } else {
            link.removeAttribute('aria-current');
          }
        });
      },
      { rootMargin: '-25% 0px -55% 0px', threshold: [0.1, 0.4] }
    );
    tripDays.forEach((d) => dayObserver.observe(d));
  }

  window.addEventListener('hashchange', updateCurrentDateByHash);
  updateCurrentDateByHash();

  // Keep existing slide references usable as anchors in the itinerary.
  window.jumpToSlide = (number) => {
    const section = document.getElementById('slide-' + number);
    if (!section) return;
    if (section.classList.contains('is-hidden')) {
      applyLegFilter('all');
    }
    const fragment = '#' + section.id;
    if (location.hash === fragment) {
      section.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    } else {
      location.hash = fragment;
    }
  };

  // Also ensure any link to #slide-* resets hidden filter if needed
  document.addEventListener('click', (e) => {
    const anchor = e.target.closest('a[href^="#slide-"]');
    if (!anchor) return;
    const id = anchor.getAttribute('href').slice(1);
    const target = document.getElementById(id);
    if (target && target.classList.contains('is-hidden')) {
      applyLegFilter('all');
    }
  });

  // ---------------------------------------------------------------------------
  // 10. Accessible Photo Lightbox
  // ---------------------------------------------------------------------------
  const lightbox = document.getElementById('photo-lightbox');
  const lightboxImg = document.getElementById('lightbox-img');
  const lightboxCaption = document.getElementById('lightbox-caption');
  const lightboxClose = document.getElementById('lightbox-close');
  let lastTriggerEl = null;

  function openLightbox(src, label, triggerEl) {
    if (!lightbox || !lightboxImg || !src) return;
    lastTriggerEl = triggerEl || document.activeElement;
    lightboxImg.src = src;
    lightboxImg.alt = label || 'Japan trip photo';
    if (lightboxCaption) lightboxCaption.textContent = label || '';
    lightbox.hidden = false;
    document.body.style.overflow = 'hidden';
    if (lightboxClose) lightboxClose.focus();
  }

  function closeLightbox() {
    if (!lightbox || lightbox.hidden) return;
    lightbox.hidden = true;
    document.body.style.overflow = '';
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
      lastTriggerEl.focus();
    }
  }

  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-lightbox-src]');
    if (!trigger) return;
    openLightbox(trigger.dataset.lightboxSrc, trigger.dataset.lightboxLabel, trigger);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const trigger = e.target.closest('[data-lightbox-src][role="button"]');
      if (trigger) {
        e.preventDefault();
        openLightbox(trigger.dataset.lightboxSrc, trigger.dataset.lightboxLabel, trigger);
        return;
      }
    }
    if (e.key === 'Escape' && lightbox && !lightbox.hidden) {
      closeLightbox();
    }
  });

  if (lightboxClose) {
    lightboxClose.addEventListener('click', closeLightbox);
  }

  if (lightbox) {
    lightbox.addEventListener('click', (e) => {
      if (e.target === lightbox) closeLightbox();
    });
  }
})();
