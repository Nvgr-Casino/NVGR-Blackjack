import * as THREE from 'three';

// Textures computed rather than painted or photographed: noise that tiles,
// and what is made from it. Each one is made once and shared.

// Value noise on a lattice that wraps every `period` cells, so whatever is
// built from it tiles seamlessly.
function hash(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function valueNoise(x, y, period, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const w = (n) => ((n % period) + period) % period;
  const a = hash(w(xi), w(yi), seed), b = hash(w(xi + 1), w(yi), seed);
  const c = hash(w(xi), w(yi + 1), seed), d = hash(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Fractal noise in [0, 1], tiling over [0, 1)²: `base` cells across at the first octave. */
export function fbm(x, y, { base = 8, octaves = 4, seed = 1 } = {}) {
  let sum = 0, amp = 0.5, norm = 0, f = base;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(x * f, y * f, f, seed + o * 17) * amp;
    norm += amp; amp *= 0.5; f *= 2;
  }
  return sum / norm;
}

/** A height field (0..1) of `size`², from `fn(u, v)`, as a Float32Array. */
function field(size, fn) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = fn(x / size, y / size);
  return h;
}
/** A tangent-space normal map from a tiling height field. */
function normalTexture(h, size, strength) {
  const data = new Uint8Array(size * size * 4);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      data[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
      data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

let weave = null;
/**
 * The weave of baize: a fine twill (threads crossing on a diagonal) with
 * the fuzz of wool over it, as a normal map. Under the table's light it
 * gives the felt the soft grain real cloth has, where a flat colour read as
 * paint.
 */
export function weaveNormalMap() {
  if (weave) return weave;
  const S = 128;
  const h = field(S, (u, v) => {
    const twill = Math.sin((u + v) * Math.PI * 2 * 24) * 0.5 + 0.5;
    const thread = Math.sin((u - v) * Math.PI * 2 * 48) * 0.5 + 0.5;
    const fuzz = fbm(u, v, { base: 16, octaves: 3, seed: 7 });
    return twill * 0.35 + thread * 0.15 + fuzz * 0.5;
  });
  weave = normalTexture(h, S, 2.2);
  return weave;
}
/** Gives a felt material its weave: `across` repeats of the weave over its UVs. */
export function weaveFelt(material, across = 36) {
  const t = weaveNormalMap().clone();
  t.repeat.set(across, across);
  t.needsUpdate = true;
  material.normalMap = t;
  material.normalScale = new THREE.Vector2(0.45, 0.45);
  material.needsUpdate = true;
  return material;
}

// GLSL: the same kind of noise on the GPU, for surfaces that vary as you
// look across them (the polish of a stone floor).
export const NOISE_GLSL = /* glsl */`
  float n2hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float n2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(n2hash(i), n2hash(i + vec2(1.0, 0.0)), u.x), mix(n2hash(i + vec2(0.0, 1.0)), n2hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm2(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { s += n2(p) * a; p = p * 2.03 + 11.7; a *= 0.5; }
    return s / 0.9375;
  }`;
