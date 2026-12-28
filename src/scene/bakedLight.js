import * as THREE from 'three';
import { FLOOR_Y } from './scale.js';

// Light that is worked out once, when a room is built, instead of every
// frame: what a renderer's bake would store in a lightmap.
//
//   bakeFloor        the floor's ambient occlusion (darker where furniture
//                    stands and where the floor meets the walls) and its
//                    bounce light (the warm pool the lit table throws back
//                    up, and the wash off the back wall), painted from the
//                    room's actual furniture and walls into two maps.
//   contactShadow    the soft dark under a table, laid on the floor: real
//                    shadows are off behind the lobby (they cost too much
//                    there), and without this the tables looked set down
//                    on the carpet rather than standing on it.
//   blobShadows      the same for every chair round a table, one draw for
//                    all of them (GPU instancing).

const S = 512;

function softRect(ctx, x0, y0, x1, y1, spread, alpha, round = false) {
  // A soft shadow without canvas blur (which not every browser has):
  // concentric shapes, each a little larger and fainter.
  const layers = 10;
  for (let i = layers; i >= 1; i--) {
    const g = (spread * i) / layers;
    ctx.globalAlpha = alpha / layers * 1.6;
    ctx.beginPath();
    if (round) ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2 + g, (y1 - y0) / 2 + g, 0, 0, Math.PI * 2);
    else ctx.roundRect(x0 - g, y0 - g, x1 - x0 + 2 * g, y1 - y0 + 2 * g, g + 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/**
 * Bakes the floor of a built room. `floor` is its floor mesh; the room's
 * furniture and walls are read from `room`.
 */
export function bakeFloor(room, floor, { half, radius, walls, key = 0xffe8c8, wash = 0xffd8a8, bounce = 0.55 }) {
  const size = radius ? radius * 2 : half * 2;
  const toPx = (v) => ((v + size / 2) / size) * S;
  room.updateMatrixWorld(true);

  // --- ambient occlusion
  const ao = document.createElement('canvas');
  ao.width = ao.height = S;
  const a = ao.getContext('2d');
  a.fillStyle = '#fff';
  a.fillRect(0, 0, S, S);
  a.fillStyle = '#000';
  const box = new THREE.Box3();
  const pxPerM = S / size;
  room.children.forEach((child) => {
    if (child === floor || child.userData.reflector) return;
    box.setFromObject(child);
    if (box.isEmpty()) return;
    const h = box.max.y - box.min.y;
    const area = (box.max.x - box.min.x) * (box.max.z - box.min.z);
    // Things that stand on the floor: not the walls, the ceiling, the rugs
    // or what hangs from above.
    if (box.min.y > FLOOR_Y + 0.25 || h < 0.25 || area > 60 || area < 0.02) return;
    const grow = Math.min(0.5, 0.18 + h * 0.12) * pxPerM;
    softRect(a, toPx(box.min.x), toPx(box.min.z), toPx(box.max.x), toPx(box.max.z), grow, 0.42);
  });
  // Where the floor meets each wall.
  const crease = 1.1 * pxPerM;
  const strip = (x0, y0, x1, y1, gx0, gy0, gx1, gy1) => {
    const g = a.createLinearGradient(gx0, gy0, gx1, gy1);
    g.addColorStop(0, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    a.fillStyle = g;
    a.fillRect(x0, y0, x1 - x0, y1 - y0);
  };
  if (radius) {
    const g = a.createRadialGradient(S / 2, S / 2, S / 2 - crease, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.45)');
    a.fillStyle = g;
    a.fillRect(0, 0, S, S);
  } else {
    if (walls.back) strip(0, 0, S, crease, 0, 0, 0, crease);
    if (walls.front) strip(0, S - crease, S, S, 0, S, 0, S - crease);
    if (walls.left) strip(0, 0, crease, S, 0, 0, crease, 0);
    if (walls.right) strip(S - crease, 0, S, S, S, 0, S - crease, 0);
  }
  const aoTex = new THREE.CanvasTexture(ao);
  aoTex.colorSpace = THREE.NoColorSpace;

  // --- bounce light
  const lm = document.createElement('canvas');
  lm.width = lm.height = S;
  const l = lm.getContext('2d');
  l.fillStyle = '#000';
  l.fillRect(0, 0, S, S);
  const c = new THREE.Color(key);
  const pool = l.createRadialGradient(toPx(0), toPx(-0.4), 0, toPx(0), toPx(-0.4), 6.5 * pxPerM);
  pool.addColorStop(0, `rgba(${c.r * 255 | 0},${c.g * 255 | 0},${c.b * 255 | 0},0.9)`);
  pool.addColorStop(0.45, `rgba(${c.r * 255 | 0},${c.g * 255 | 0},${c.b * 255 | 0},0.35)`);
  pool.addColorStop(1, 'rgba(0,0,0,0)');
  l.fillStyle = pool;
  l.fillRect(0, 0, S, S);
  if (walls.back && !radius) {
    const w = new THREE.Color(wash);
    const g = l.createLinearGradient(0, 0, 0, 3.2 * pxPerM);
    g.addColorStop(0, `rgba(${w.r * 255 | 0},${w.g * 255 | 0},${w.b * 255 | 0},0.55)`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    l.fillStyle = g;
    l.fillRect(toPx(-half * 0.6), 0, toPx(half * 0.6) - toPx(-half * 0.6), 3.2 * pxPerM);
  }
  const lmTex = new THREE.CanvasTexture(lm);
  lmTex.colorSpace = THREE.SRGBColorSpace;

  const mat = floor.material;
  mat.aoMap = aoTex;
  mat.aoMapIntensity = 1;
  mat.lightMap = lmTex;
  mat.lightMapIntensity = bounce;
  mat.needsUpdate = true;
  floor.userData.baked = [aoTex, lmTex];
}

// --- contact shadows

const shadowTex = {};
function shadowTexture(round) {
  const k = round ? 'round' : 'rect';
  if (shadowTex[k]) return shadowTex[k];
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  softRect(ctx, 64, 64, 192, 192, 60, 1, round);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  shadowTex[k] = t;
  return t;
}

/** The soft dark under `object` (a table), added to `parent` at floor level. */
export function contactShadow(parent, object, { round = false, strength = 0.55, y = 0.011 } = {}) {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return null;
  const w = (box.max.x - box.min.x) * 2, d = (box.max.z - box.min.z) * 2;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: shadowTexture(round), transparent: true, opacity: strength, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set((box.min.x + box.max.x) / 2, FLOOR_Y + y, (box.min.z + box.max.z) / 2);
  mesh.renderOrder = 0;
  mesh.userData.contactShadow = true;
  parent.add(mesh);
  return mesh;
}

/**
 * A soft round shadow under each of `objects` (children of `parent`), all
 * in one instanced draw. Returns an update() that hides the shadow of any
 * object that is hidden (the chair you are sitting in).
 */
export function blobShadows(parent, objects, { size = 0.95, strength = 0.5 } = {}) {
  const list = objects.filter(Boolean);
  if (!list.length) return () => {};
  const mesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: shadowTexture(true), transparent: true, opacity: strength, depthWrite: false }),
    list.length,
  );
  mesh.renderOrder = 0;
  mesh.frustumCulled = false;
  parent.add(mesh);
  const m4 = new THREE.Matrix4();
  const shown = list.map(() => null);
  const update = () => {
    let changed = false;
    list.forEach((o, i) => {
      const v = o.visible;
      if (v === shown[i]) return;
      shown[i] = v;
      changed = true;
      const s = v ? size * 2 : 0;
      m4.makeScale(s, 1, s).setPosition(o.position.x, FLOOR_Y + 0.01, o.position.z);
      mesh.setMatrixAt(i, m4);
    });
    if (changed) mesh.instanceMatrix.needsUpdate = true;
  };
  update();
  return update;
}
