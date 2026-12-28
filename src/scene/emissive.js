// Light sources made brighter than white, so the bloom (post.js) finds them:
// the coves, the lamp shades, the bulbs, the lit signs and the glow round a
// table's foot. Drawn straight to a screen nothing can be brighter than
// white, so they were all painted at most white; in the half-float picture
// the pipeline draws, a lamp can be four times as bright as the felt under
// it, which is what makes it read as a lamp.
//
// Only when the pipeline is on (setGlowGain), and once per material (rooms
// share materials between builds).

let gain = 1;
export function setGlowGain(k) { gain = k; }
export function glowGain() { return gain; }

const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

export function glowify(root) {
  if (gain === 1) return;
  root.traverse((o) => {
    if (!o.isMesh && !o.isSprite) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach((m) => {
      if (!m || m.userData.glowed) return;
      m.userData.glowed = true;
      // An unlit, untextured bright colour is a light: a cove, a diffuser,
      // a bulb, a neon line of a sign.
      if (m.isMeshBasicMaterial && !m.map && m.color && lum(m.color) > 0.3 && m.opacity > 0.5) {
        m.color.multiplyScalar(gain);
      } else if (m.emissive && m.emissiveIntensity > 0) {
        const e = lum(m.emissive) * m.emissiveIntensity;
        // A glowing lamp or glass; a lit sign or screen (a map) a little.
        if (!m.emissiveMap && e > 0.45) m.emissiveIntensity *= gain * 0.8;
        else if (m.emissiveMap && e > 0.45) m.emissiveIntensity *= 1 + (gain - 1) * 0.2;
      }
    });
  });
}
