import * as THREE from 'three';
import { weaveFelt } from './procedural.js';
import { PHONE_LITE } from '../platform.js';
import { FLOOR_Y, m } from './scale.js';
import { BRASS, LEATHER, FELT_THEMES, feltTheme, createBurlTexture, createWoodTexture } from './table.js';
import { drawCasinoCrest } from './crest.js';
import { CARD_WIDTH, CARD_HEIGHT } from './card.js';
import { createChipRack } from './props.js';
import { GOLD_INK, GOLD_INK_SOFT, feltWeave, addTableGlow, PEDESTAL_LACQUER, GOLD } from './tableLux.js';

// The Hold'em table: a six-seat racetrack oval, 3.0 m by 1.6 m of felt —
// a broad table, so the seats have room between them and the board room
// around it — with an automatic shuffler let into it at the dealer's left
// (see SHUFFLER). Felt inside a burl rim, a band of wood —
// the racetrack — between rim and rail, then the padded armrest, on a
// walnut apron and pedestal. The dealer stands at the middle of the far
// long side (-z); the six seats run clockwise from the dealer's left, as
// the deal and the action do.
//
// Everything a table driver needs to place — seats, each player's cards
// and bets, the board, the pot, the dealer — is described here in world
// space, so the driver (src/ui/pokerController.js) never computes a
// position of its own.

const LENGTH = m(3.0);
const WIDTH = m(1.6);
const END_R = WIDTH / 2;                 // the oval's round ends
const STRAIGHT = LENGTH / 2 - END_R;     // half the straight run
const RIM = m(0.05);
const TRACK = m(0.07);                   // the wooden racetrack
const RAIL = m(0.12);
export const POKER_RAIL_OUTER = RIM + TRACK + RAIL;
// The cup holders are let into the padded rail toward its outer edge, one
// at every seat.
export const POKER_HOLDER_GROW = POKER_RAIL_OUTER - RAIL * 0.42;
export const POKER_HOLDER_RING = RAIL * 0.32;

// A racetrack outline grown by `grow` past the felt's own edge.
function stadium(grow) {
  const r = END_R + grow;
  const s = new THREE.Shape();
  s.moveTo(-STRAIGHT, -r);
  s.lineTo(STRAIGHT, -r);
  s.absarc(STRAIGHT, 0, r, -Math.PI / 2, Math.PI / 2, false);
  s.lineTo(-STRAIGHT, r);
  s.absarc(-STRAIGHT, 0, r, Math.PI / 2, Math.PI * 1.5, false);
  s.closePath();
  return s;
}
function ring(inner, outer) {
  const s = stadium(outer);
  s.holes.push(stadium(inner));
  return s;
}

// A point on the felt's outline grown by `grow`, at bearing `theta` from
// the centre (0 = toward the players' front, +z; positive toward +x).
export function ovalPoint(theta, grow = 0) {
  const r = END_R + grow;
  const dx = Math.sin(theta), dz = Math.cos(theta);
  // Where the ray from the centre leaves the racetrack.
  const tStraight = Math.abs(dz) > 1e-6 ? r / Math.abs(dz) : Infinity;
  if (Math.abs(dx * tStraight) <= STRAIGHT) return new THREE.Vector3(dx * tStraight, 0, dz * tStraight);
  const cx = Math.sign(dx) * STRAIGHT;
  // |c + t d| = r on the end's circle.
  const b = cx * dx;
  const t = b + Math.sqrt(b * b - (cx * cx - r * r));
  return new THREE.Vector3(dx * t, 0, dz * t);
}

// ---------- the layout ----------

// Six seats, clockwise from the dealer's left: the two corners beside the
// dealer, the two ends, the two in front.
const SEAT_BEARINGS = [118, 72, 26, -26, -72, -118].map((d) => THREE.MathUtils.degToRad(d));
const SEAT_OUT = m(0.62);
export const POKER_SEATS_3D = SEAT_BEARINGS.map((theta, index) => {
  const rim = ovalPoint(theta, POKER_RAIL_OUTER);
  const outward = rim.clone().setY(0).normalize();
  const position = ovalPoint(theta, POKER_RAIL_OUTER + SEAT_OUT - m(0.1));
  return {
    index,
    theta,
    position,
    facingAngle: Math.atan2(-outward.x, -outward.z),
    // Cards just inside the rim, chips a little nearer the middle; the
    // player's own stack on the felt by the rim, to one side of the cards.
    cardSpot: ovalPoint(theta, -m(0.17)).setY(0.04),
    betSpot: ovalPoint(theta, -m(0.36)).setY(0.02),
    stackSpot: ovalPoint(theta + 0.2, -m(0.08)).setY(0.012),
    buttonSpot: ovalPoint(theta - 0.22, -m(0.3)).setY(0.016),
    // Cards turn to read the right way for whoever sits here.
    cardAngle: Math.atan2(outward.x, outward.z),
    outward,
  };
});

export const POKER_DEALER = {
  position: new THREE.Vector3(0, 0, -END_R - POKER_RAIL_OUTER - m(0.18)),
  handSpot: new THREE.Vector3(0, 0.04, -END_R + m(0.3)),
  // The dealer's tray of chips, let into the felt in front of them.
  traySpot: new THREE.Vector3(0, 0.012, -END_R + m(0.1)),
  facingAngle: 0,
};
// The board: five cards across the middle, the pot just behind them on
// the dealer's side.
const CARD_PITCH = m(0.118);
export const BOARD_SPOTS = [-2, -1, 0, 1, 2].map((i) => new THREE.Vector3(i * CARD_PITCH, 0.04, m(0.04)));
export const POT_SPOT = new THREE.Vector3(0, 0.02, -m(0.13));
// Rummy's middle: the closed deck with the wild joker turned under it, and
// the open pile beside it.
export const RUMMY_SPOTS = {
  joker: new THREE.Vector3(-CARD_PITCH * 1.25, 0.03, m(0.04)),
  deck: new THREE.Vector3(-CARD_PITCH * 0.75, 0.03, m(0.04)),
  pile: new THREE.Vector3(CARD_PITCH * 0.75, 0.03, m(0.04)),
};
export const MUCK_SPOT = new THREE.Vector3(-m(0.32), 0.03, -END_R + m(0.22));

// The shuffler, set flush into the felt at the dealer's left: no deck is
// ever shuffled by hand at this table. Its lid has two openings — the
// elevator, up which a shuffled deck rises for each hand, and the intake,
// into which the cards of the hand just played are gathered — and a light
// along the dealer's edge, green with a deck ready, amber while the machine
// shuffles. The dealer lifts the deck off the elevator and sets it down by
// their hands (`hold`), and deals from it. (Its moving parts — the deck,
// the light — are the table driver's: src/ui/pokerController.js.)
export const SHUFFLER = (() => {
  const center = new THREE.Vector3(m(0.55), 0, -END_R + m(0.2));
  const w = CARD_WIDTH * 2.3;
  const d = CARD_HEIGHT + m(0.05);
  const top = 0.028;
  return {
    center, w, d, top,
    elevator: new THREE.Vector3(center.x + w * 0.18, top, center.z),
    intake: new THREE.Vector3(center.x - w * 0.3, top, center.z),
    light: new THREE.Vector3(center.x, top + 0.002, center.z - d / 2 + m(0.012)),
    hold: new THREE.Vector3(m(0.22), 0.012, -END_R + m(0.33)),
  };
})();

// A rounded rectangle, centred, `w` across x and `d` along z (in the
// shape's own y, which becomes -z when laid flat).
function roundedRect(w, d, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -d / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r);
  s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d);
  s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function createShuffler() {
  const { center, w, d, top, elevator, intake } = SHUFFLER;
  const g = new THREE.Group();
  const flat = (shape, y, mat) => {
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape, 8), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    g.add(mesh);
    return mesh;
  };
  // A brass bezel in the felt, and the machine's lid, raised a little in
  // brushed gunmetal.
  const bezel = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedRect(w + m(0.024), d + m(0.024), m(0.03)), {
    depth: 0.012, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.004, bevelSegments: 3, curveSegments: 8,
  }), BRASS);
  bezel.rotation.x = -Math.PI / 2;
  bezel.position.y = 0.006;
  g.add(bezel);
  const lid = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedRect(w, d, m(0.022)), {
    depth: top - 0.012, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 8,
  }), new THREE.MeshStandardMaterial({ color: 0x1d1e23, roughness: 0.32, metalness: 0.75 }));
  lid.rotation.x = -Math.PI / 2;
  lid.position.y = 0.01;
  lid.castShadow = true;
  lid.receiveShadow = true;
  g.add(lid);
  // The elevator's mouth, a deck wide, and its platform down inside.
  const well = new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.5, metalness: 0.1 });
  flat(roundedRect(CARD_WIDTH + m(0.02), CARD_HEIGHT + m(0.02), m(0.012)), top + 0.0006, well)
    .position.set(elevator.x - center.x, top + 0.0006, elevator.z - center.z);
  flat(roundedRect(CARD_WIDTH * 0.92, CARD_HEIGHT * 0.94, m(0.008)), top + 0.0009,
    new THREE.MeshStandardMaterial({ color: 0x34353b, roughness: 0.4, metalness: 0.7 }))
    .position.set(elevator.x - center.x, top + 0.0009, elevator.z - center.z);
  // The intake: a slot the cards are swept into.
  flat(roundedRect(w * 0.3, CARD_HEIGHT * 0.9, m(0.01)), top + 0.0006, well)
    .position.set(intake.x - center.x, top + 0.0006, intake.z - center.z);
  // The maker's plate between them, in brass.
  flat(roundedRect(w * 0.06, CARD_HEIGHT * 0.5, m(0.004)), top + 0.0006, BRASS)
    .position.set((intake.x + elevator.x) / 2 - center.x - w * 0.03, top + 0.0006, 0);
  g.position.set(center.x, 0, center.z);
  return g;
}

// ---------- the felt ----------

const FELT_W = 2048;
const FELT_H = Math.round((FELT_W * WIDTH) / LENGTH);
const PX = FELT_W / LENGTH;
const toPx = (x, z) => [(x + LENGTH / 2) * PX, (z + WIDTH / 2) * PX];

// The game printed on it: Hold'em's board, or Teen Patti's or Rummy's name
// and marks.
function createPokerFelt(themeKey, layout = 'holdem') {
  const theme = feltTheme(themeKey);
  const canvas = document.createElement('canvas');
  canvas.width = FELT_W;
  canvas.height = FELT_H;
  const ctx = canvas.getContext('2d');
  const [cx, cy] = toPx(0, 0);
  const g = ctx.createRadialGradient(cx, cy, PX * 0.2, cx, cy, PX * 1.4);
  g.addColorStop(0, theme.hi);
  g.addColorStop(1, theme.lo);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, FELT_W, FELT_H);
  const grain = ctx.getImageData(0, 0, FELT_W, FELT_H);
  for (let i = 0; i < grain.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 9;
    grain.data[i] += n; grain.data[i + 1] += n; grain.data[i + 2] += n;
  }
  ctx.putImageData(grain, 0, 0);
  feltWeave(ctx, FELT_W, FELT_H, PX * 0.09);

  // Printed in gold.
  const INK = GOLD_INK_SOFT;
  // The betting line: a thin racetrack printed round the felt, inside which
  // chips are in the pot.
  ctx.strokeStyle = INK;
  ctx.lineWidth = PX * 0.006;
  const inset = m(0.27);
  const r = (END_R - inset) * PX;
  const sx = STRAIGHT * PX;
  ctx.beginPath();
  ctx.moveTo(cx - sx, cy - r);
  ctx.lineTo(cx + sx, cy - r);
  ctx.arc(cx + sx, cy, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(cx - sx, cy + r);
  ctx.arc(cx - sx, cy, r, Math.PI / 2, Math.PI * 1.5);
  ctx.stroke();
  // A finer line just outside it, so the betting line reads as a band.
  {
    const r2 = r + PX * 0.03;
    ctx.lineWidth = PX * 0.003;
    ctx.beginPath();
    ctx.moveTo(cx - sx, cy - r2);
    ctx.lineTo(cx + sx, cy - r2);
    ctx.arc(cx + sx, cy, r2, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(cx - sx, cy + r2);
    ctx.arc(cx - sx, cy, r2, Math.PI / 2, Math.PI * 1.5);
    ctx.stroke();
  }
  // The board's five places, outlined in gold where the flop, turn and
  // river are laid.
  if (layout === 'rummy') {
    // The places for the closed deck and the open pile.
    [['deck', 'CLOSED'], ['pile', 'OPEN']].forEach(([k, label]) => {
      const spot = RUMMY_SPOTS[k];
      const [bx, by] = toPx(spot.x, spot.z);
      const w = CARD_WIDTH * PX + 14, h = CARD_HEIGHT * PX + 14;
      ctx.strokeStyle = GOLD_INK_SOFT;
      ctx.lineWidth = PX * 0.004;
      ctx.beginPath(); ctx.roundRect(bx - w / 2, by - h / 2, w, h, 10); ctx.stroke();
      ctx.save();
      ctx.fillStyle = 'rgba(230,198,126,0.5)';
      ctx.font = `600 ${PX * 0.032}px 'Cinzel', Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.fillText(label, bx, by + h / 2 + PX * 0.045);
      ctx.restore();
    });
  }
  (layout === 'holdem' ? BOARD_SPOTS : []).forEach((spot, i) => {
    const [bx, by] = toPx(spot.x, spot.z);
    const w = CARD_WIDTH * PX + 10, h = CARD_HEIGHT * PX + 10;
    ctx.strokeStyle = i < 3 ? GOLD_INK_SOFT : 'rgba(230,198,126,0.4)';
    ctx.lineWidth = PX * 0.004;
    ctx.setLineDash(i < 3 ? [] : [10, 8]);
    ctx.beginPath();
    ctx.roundRect(bx - w / 2, by - h / 2, w, h, 8);
    ctx.stroke();
  });
  ctx.setLineDash([]);
  // The house crest at each end of the board, and the game's name large
  // between the board and the front seats, a line under it; drawn taller
  // than wide, as the felt is read at a shallow angle, with a faint dark
  // edge so the gold reads on any cloth.
  [-1, 1].forEach((side) => {
    const [x, y] = toPx(side * (STRAIGHT + END_R * 0.12), 0);
    drawCasinoCrest(ctx, { x, y, width: PX * 0.62, alpha: 0.55, rgb: '230,198,126', foreshorten: 1.35 });
  });
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const line = (text, z, size, weight, fill, spacing) => {
    const [tx, ty] = toPx(0, z);
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(1, 1.4);
    ctx.font = `${weight} ${PX * size}px 'Cinzel', Georgia, serif`;
    ctx.letterSpacing = `${PX * size * spacing}px`;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillText(text, PX * size * 0.03, PX * size * 0.03);
    ctx.fillStyle = fill;
    ctx.fillText(text, 0, 0);
    ctx.letterSpacing = '0px';
    ctx.restore();
  };
  const TITLES = {
    holdem: ["TEXAS HOLD'EM", 'NO LIMIT  ·  NVGR CASINO'],
    teenpatti: ['TEEN PATTI', 'BOOT  ·  CHAAL  ·  SHOW  ·  NVGR CASINO'],
    rummy: ['RUMMY', 'THIRTEEN CARDS  ·  NVGR CASINO'],
  };
  const [title, sub] = TITLES[layout] || TITLES.holdem;
  line(title, m(0.23), 0.2, 700, GOLD_INK, 0.16);
  line(sub, m(0.335), 0.075, 600, GOLD_INK_SOFT, 0.22);
  if (layout === 'teenpatti') {
    // The hands' order, small, across the top of the felt.
    line('TRAIL  ·  PURE SEQUENCE  ·  SEQUENCE  ·  COLOUR  ·  PAIR  ·  HIGH CARD', -m(0.3), 0.04, 600, 'rgba(230,198,126,0.55)', 0.18);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 16;
  return texture;
}

/** The table, with `setFeltTheme(key)` on its userData like the blackjack one. */
export function createPokerTable() {
  const group = new THREE.Group();

  const feltGeo = new THREE.ShapeGeometry(stadium(0), 24);
  // UVs over the felt's bounds, so the texture spans it exactly.
  const pos = feltGeo.attributes.position;
  const uv = feltGeo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / LENGTH + 0.5, 1 - (pos.getY(i) / WIDTH + 0.5));
  const feltMat = new THREE.MeshLambertMaterial({ map: createPokerFelt('green'), side: THREE.DoubleSide });
  // The cloth's weave (procedural.js), except on a phone's browser.
  if (!PHONE_LITE) weaveFelt(feltMat);
  let feltKey = 'green';
  let feltLayout = 'holdem';
  group.userData.setFeltTheme = (key, layout = 'holdem') => {
    const next = FELT_THEMES[key] ? key : 'green';
    if (next === feltKey && layout === feltLayout) return;
    feltKey = next;
    feltLayout = layout;
    feltMat.map.dispose();
    feltMat.map = createPokerFelt(next, layout);
    feltMat.needsUpdate = true;
  };
  const felt = new THREE.Mesh(feltGeo, feltMat);
  felt.rotation.x = Math.PI / 2;
  felt.position.y = 0.01;
  felt.receiveShadow = true;
  group.add(felt);

  const band = (inner, outer, top, depth, mat, bevel = null) => {
    const opts = bevel
      ? { depth, bevelEnabled: true, bevelThickness: bevel.thickness, bevelSize: bevel.size, bevelSegments: 6, curveSegments: 40 }
      : { depth, bevelEnabled: false, curveSegments: 40 };
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(ring(inner, outer), opts), mat);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.y = top - (bevel ? bevel.thickness : 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const burl = new THREE.MeshStandardMaterial({ map: createBurlTexture(), roughness: 0.38, metalness: 0 });
  // Mahogany under a deep clear lacquer, as the other tables are built.
  const wood = new THREE.MeshPhysicalMaterial({ map: createWoodTexture(), color: 0xb0603a, roughness: 0.36, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.12 });
  band(-0.01, RIM, 0.03, 0.03, burl);
  band(RIM, RIM + TRACK, 0.024, 0.024, wood);
  const cushion = { thickness: m(0.03), size: m(0.045) };
  band(RIM + TRACK + cushion.size, POKER_RAIL_OUTER - cushion.size, 0.03 + m(0.06), m(0.006) + 0.025, LEATHER, cushion);

  // Gold piping along the top of the armrest, and a gold line inlaid down
  // the middle of the wooden racetrack.
  const flat = (inner, outer, y) => {
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(ring(inner, outer), 48), GOLD);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.y = y;
    group.add(mesh);
  };
  const cIn = RIM + TRACK + cushion.size, cOut = POKER_RAIL_OUTER - cushion.size;
  [0.2, 0.8].forEach((k) => { const r = cIn + (cOut - cIn) * k; flat(r - m(0.003), r + m(0.003), 0.03 + m(0.06) + 0.002); });
  flat(RIM + TRACK / 2 - m(0.003), RIM + TRACK / 2 + m(0.003), 0.025);

  // A brass bead where the felt meets the rim.
  const bead = new THREE.Mesh(new THREE.ShapeGeometry(ring(-0.025, -0.006), 24),
    new THREE.MeshStandardMaterial({ color: 0x9c7d4a, roughness: 0.42, metalness: 0.75, side: THREE.DoubleSide }));
  bead.rotation.x = Math.PI / 2;
  bead.position.y = 0.013;
  group.add(bead);

  // Apron, a lacquered pedestal, and the glow at its foot, as on the
  // blackjack table.
  const APRON = m(0.17);
  const apron = new THREE.Mesh(new THREE.ExtrudeGeometry(stadium(POKER_RAIL_OUTER), {
    depth: APRON, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 3, curveSegments: 40,
  }), wood);
  apron.rotation.x = Math.PI / 2;
  apron.position.y = -0.025;
  apron.castShadow = true;
  apron.receiveShadow = true;
  group.add(apron);
  // A gilt band round the foot of the apron, and brass studs in a line
  // under the armrest.
  const gilt = new THREE.Mesh(new THREE.ExtrudeGeometry(stadium(POKER_RAIL_OUTER + 0.024), { depth: m(0.022), bevelEnabled: false, curveSegments: 40 }), GOLD);
  gilt.rotation.x = Math.PI / 2;
  gilt.position.y = -0.025 - APRON + m(0.03);
  group.add(gilt);
  {
    const pts = stadium(POKER_RAIL_OUTER + 0.021).getSpacedPoints(170);
    const studs = new THREE.InstancedMesh(new THREE.SphereGeometry(m(0.008), 8, 6), BRASS, pts.length);
    const mtx = new THREE.Matrix4();
    pts.forEach((p, i) => { mtx.makeTranslation(p.x, -0.025 - m(0.045), p.y); studs.setMatrixAt(i, mtx); });
    group.add(studs);
  }
  const pedestalTop = -0.025 - APRON;
  const pedestal = new THREE.Mesh(new THREE.ExtrudeGeometry(stadium(POKER_RAIL_OUTER - m(0.55)), {
    depth: pedestalTop - FLOOR_Y, bevelEnabled: false, curveSegments: 32,
  }), PEDESTAL_LACQUER);
  pedestal.rotation.x = Math.PI / 2;
  pedestal.position.y = pedestalTop;
  pedestal.castShadow = true;
  group.add(pedestal);
  // Gold bands round the pedestal, under the apron and above the floor.
  [pedestalTop - m(0.03), FLOOR_Y + m(0.09)].forEach((y) => {
    const band = new THREE.Mesh(new THREE.ExtrudeGeometry(stadium(POKER_RAIL_OUTER - m(0.55) + m(0.012)), { depth: m(0.022), bevelEnabled: false, curveSegments: 32 }), GOLD);
    band.rotation.x = Math.PI / 2;
    band.position.y = y;
    group.add(band);
  });
  addTableGlow(group, {
    footOuter: stadium(POKER_RAIL_OUTER - m(0.52)),
    footInner: stadium(POKER_RAIL_OUTER - m(0.548)),
    w: LENGTH + POKER_RAIL_OUTER * 2 + m(2.4), d: WIDTH + POKER_RAIL_OUTER * 2 + m(2.0),
    edge: { outer: stadium(POKER_RAIL_OUTER + 0.012), inner: stadium(POKER_RAIL_OUTER - m(0.04)), y: pedestalTop - 0.022 },
  });

  // The dealer's float before them: the house's brass chip rack, its
  // columns full, a little smaller than the blackjack table's.
  const rack = createChipRack();
  rack.scale.setScalar(0.72);
  rack.position.copy(POKER_DEALER.traySpot).setY(0.01);
  group.add(rack);

  group.add(createShuffler());

  return group;
}
