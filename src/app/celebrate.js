import { chipSound, winChime } from '../scene/sfx.js';

// A shower of gold leaf for a reward: the daily bonus, a level gift. Flakes
// of gold and ivory burst up from where the reward was collected, turn as
// they fall and fade, in about two seconds; nothing at all for anyone who
// has asked their device for reduced motion.

const COLOURS = ['#f7de98', '#e3be6a', '#c99a45', '#fff4d6', '#b8862f'];

export function goldShower(originEl = null) {
  if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas');
  c.className = 'gold-shower';
  c.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = window.innerWidth, H = window.innerHeight;
  c.width = W * dpr; c.height = H * dpr;
  document.body.appendChild(c);
  const ctx = c.getContext('2d');
  ctx.scale(dpr, dpr);

  const r = originEl && originEl.getBoundingClientRect ? originEl.getBoundingClientRect() : null;
  const ox = r ? r.left + r.width / 2 : W / 2, oy = r ? r.top + r.height / 2 : H * 0.45;
  const N = Math.round(Math.min(160, 70 + W / 10));
  const flakes = Array.from({ length: N }, () => {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2, v = 6 + Math.random() * 9;
    return {
      x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      w: 4 + Math.random() * 7, h: 2 + Math.random() * 4,
      rot: Math.random() * Math.PI, spin: (Math.random() - 0.5) * 0.35, tilt: Math.random() * Math.PI,
      colour: COLOURS[(Math.random() * COLOURS.length) | 0], diamond: Math.random() < 0.25,
    };
  });
  const start = performance.now(), DUR = 2200;
  function frame(now) {
    const t = now - start;
    ctx.clearRect(0, 0, W, H);
    const fade = Math.max(0, 1 - Math.max(0, t - DUR * 0.55) / (DUR * 0.45));
    for (const f of flakes) {
      f.vy += 0.32; f.vx *= 0.985; f.vy *= 0.985;
      f.x += f.vx; f.y += f.vy; f.rot += f.spin; f.tilt += 0.12;
      ctx.save();
      ctx.translate(f.x, f.y); ctx.rotate(f.rot);
      ctx.scale(1, Math.abs(Math.cos(f.tilt)) * 0.85 + 0.15);   // a flake turning in the light
      ctx.globalAlpha = fade;
      ctx.fillStyle = f.colour;
      if (f.diamond) { ctx.beginPath(); ctx.moveTo(0, -f.w / 2); ctx.lineTo(f.h, 0); ctx.lineTo(0, f.w / 2); ctx.lineTo(-f.h, 0); ctx.closePath(); ctx.fill(); }
      else ctx.fillRect(-f.w / 2, -f.h / 2, f.w, f.h);
      ctx.restore();
    }
    if (t < DUR) requestAnimationFrame(frame); else c.remove();
  }
  requestAnimationFrame(frame);
}

// ---------- collecting a reward ----------
// The chips travel: a stream of casino chips arcs from the button that
// was pressed into the balance it pays, each landing with a soft clack;
// the balance counts up as they arrive and glows once when full, while
// the amount rises in gold leaf above the button and the flakes fall.
// Resolves when it is over. With reduced motion it simply counts.

const CHIP_FACES = [
  ['#7d1b2c', '#f3e3c0'],   // maroon and ivory
  ['#1c1c22', '#d8b46a'],   // black and gold
  ['#e9dcc0', '#7d1b2c'],   // ivory and maroon
  ['#2b4a3a', '#efe2c4'],   // racing green and ivory
];

function chipEl(size) {
  const [face, edge] = CHIP_FACES[(Math.random() * CHIP_FACES.length) | 0];
  const el = document.createElement('i');
  el.className = 'fly-chip';
  el.style.cssText = `width:${size}px;height:${size}px;--face:${face};--edge:${edge}`;
  return el;
}

const ease = (t) => 1 - Math.pow(1 - t, 3);

export function collectReward({ from, to, amount, onCount = () => {} } = {}) {
  const reduced = typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || !from || !to) { onCount(amount); return Promise.resolve(); }
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
  const sx = a.left + a.width / 2, sy = a.top + a.height / 2;
  const tx = b.left + 22, ty = b.top + b.height / 2;

  goldShower(from);
  winChime();

  // The amount, rising in gold above the button.
  const tag = document.createElement('div');
  tag.className = 'reward-amount';
  tag.textContent = `+${Math.round(amount).toLocaleString()}`;
  tag.style.left = `${sx}px`; tag.style.top = `${a.top}px`;
  document.body.appendChild(tag);
  setTimeout(() => tag.remove(), 1900);

  const N = Math.min(14, 6 + Math.round(Math.log10(Math.max(10, amount)) * 1.6));
  const layer = document.createElement('div');
  layer.className = 'fly-layer';
  layer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layer);

  const DUR = 720, GAP = 55;
  let landed = 0;
  return new Promise((resolve) => {
    for (let i = 0; i < N; i++) {
      const el = chipEl(18 + Math.random() * 6);
      layer.appendChild(el);
      const lift = 90 + Math.random() * 90;                 // how high the arc rises
      const jx = (Math.random() - 0.5) * 60, jy = (Math.random() - 0.5) * 20;
      const start = performance.now() + i * GAP;
      const step = (now) => {
        const t = Math.min(1, Math.max(0, (now - start) / DUR));
        const e = ease(t);
        const x = sx + jx * (1 - e) + (tx - sx) * e;
        const y = sy + jy * (1 - e) + (ty - sy) * e - Math.sin(Math.PI * t) * lift;
        el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotateX(${t * 540}deg) scale(${1 - 0.35 * e})`;
        el.style.opacity = t < 0.05 ? t * 20 : t > 0.92 ? (1 - t) * 12 : 1;
        if (t < 1) { requestAnimationFrame(step); return; }
        el.remove();
        landed += 1;
        chipSound(1);
        onCount(Math.round(amount * landed / N));
        to.classList.remove('rw-pulse'); void to.offsetWidth; to.classList.add('rw-pulse');
        if (landed === N) {
          layer.remove();
          to.classList.add('rw-full');
          setTimeout(() => { to.classList.remove('rw-full'); resolve(); }, 650);
        }
      };
      requestAnimationFrame(step);
    }
  });
}
