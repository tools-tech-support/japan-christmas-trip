/* M3 Expressive springs as CSS linear() curves (same model as material-design-reference/motion/micro).
   Unit mass, stiffness k, damping ratio z. Writes the --spring-NAME and --spring-NAME-dur variables on <html> and exposes
   window.M3Motion = { spring, reduced } for Web Animations in page scripts. */
(() => {
  'use strict';
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const supportsLinear = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 1)');

  function spring(k, z) {
    const c = 2 * z * Math.sqrt(k), dt = 1 / 600, pts = [];
    let x = 0, v = 0, t = 0;
    while (t < 2) {
      for (let i = 0; i < 10; i++) { const a = -k * (x - 1) - c * v; v += a * dt; x += v * dt; t += dt; }
      pts.push(x);
      if (t > 0.1 && Math.abs(x - 1) < 0.002 && Math.abs(v) < 0.02) break;
    }
    const step = Math.max(1, Math.round(pts.length / 48));
    const out = [0];
    for (let i = step; i < pts.length; i += step) out.push(+pts[i].toFixed(4));
    out.push(1);
    return { easing: `linear(${out.join(', ')})`, duration: Math.round(t * 1000) };
  }

  const FALLBACK = 'cubic-bezier(.2, 0, 0, 1)';
  const specs = { fast: [800, 0.6], bouncy: [520, 0.68], default: [380, 0.8], slow: [200, 0.8] };
  const springs = {};
  for (const [name, [k, z]] of Object.entries(specs)) {
    const s = spring(k, z);
    springs[name] = supportsLinear ? s : { easing: FALLBACK, duration: Math.min(500, s.duration) };
  }

  function write() {
    const st = document.documentElement.style;
    for (const [name, s] of Object.entries(springs)) {
      if (reduced.matches) { st.removeProperty(`--spring-${name}`); st.removeProperty(`--spring-${name}-dur`); continue; }
      st.setProperty(`--spring-${name}`, s.easing);
      st.setProperty(`--spring-${name}-dur`, `${s.duration}ms`);
    }
  }
  write();
  reduced.addEventListener && reduced.addEventListener('change', write);

  window.M3Motion = {
    get reduced() { return reduced.matches; },
    spring: (name) => springs[name] || springs.default,
    /** Run el.animate only when motion is allowed; returns the Animation or null. */
    animate(el, frames, opts) {
      if (!el || reduced.matches || !el.animate) return null;
      return el.animate(frames, opts);
    },
  };
})();
