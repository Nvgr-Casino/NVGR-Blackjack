import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createTable } from './table.js';
import { createPokerTable, POKER_SEATS_3D, POKER_DEALER } from './pokerTable.js';
import { createRouletteTable, ROULETTE_SEATS_3D, ROULETTE_DEALER } from './rouletteTable.js';
import { createBaccaratTable, BACCARAT_SEATS_3D, BACCARAT_DEALER } from './baccaratTable.js';
import { createCrapsTable, CRAPS_SEATS_3D, CRAPS_DEALER } from './crapsTable.js';
import { playShoeShuffle } from './shuffle.js';
import { place } from './furniture.js';
import { updateSeatedCharacters } from './character.js';
import { createDealerFigure, setDealerModel, startDealerIdle, updateDealerAnimations } from './dealer.js';
import { createCardShoe, createChipRack, createDiscardHolder, SHOE_MOUTH } from './props.js';
import { createRoom, disposeRoom, ROOM_HALF, CEILING_Y } from './room.js';
import { FLOOR_Y, m } from './scale.js';
import { SEATS, DEALER, cameraPositionForSeat, cameraLookAtForSeat } from './seats.js';
import { tickAnimations } from './animator.js';
import { cameraOverride } from './cameraFocus.js';
import { createService } from './service.js';
import { createLobbyCrowd } from './lobbyCrowd.js';
import { createSlotSalon } from './slotSalon.js';
import { createLiftoffDisplay } from './liftoffDisplay.js';
import { PHONE_LITE, PHONE_SCREEN } from '../platform.js';
import { createPost, probePostTier } from './post.js';
import { createReflectiveFloor } from './reflectiveFloor.js';
import { contactShadow, blobShadows } from './bakedLight.js';
import { createAtmosphere } from './atmosphere.js';
import { glowify, setGlowGain } from './emissive.js';

// Step 1-2: static table + deal animation. Step 3 (current): seats, a
// dealer figure, and empty chairs around the table — no fixed "you" seat or
// placeholder AI players; src/ui/gameController.js's seat picker decides
// which seat is yours at runtime, and only that seat's chair gets hidden.
export function initScene(canvas) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0908);
  // The room's air: exponential, so it thickens gradually with distance
  // the way haze does, rather than starting at a line. Each room sets how
  // dense (setRoomTheme).
  scene.fog = new THREE.FogExp2(0x0b0908, 0.03);

  const camera = new THREE.PerspectiveCamera(
    54,
    window.innerWidth / window.innerHeight,
    0.1,
    // Far enough for the High Roller's city, round the largest room.
    160
  );
  // Wide enough, and pulled back far enough (see cameraPositionForSeat), to
  // keep the dealer's cards and every seat's hand spot in frame at once —
  // a tighter, closer framing left no single seat's view able to show
  // enough of the table to follow the round. Default to the center seat's
  // view until the player picks one; gameController.js repositions this
  // once they do.
  const openingSeat = SEATS[2];
  camera.position.copy(cameraPositionForSeat(openingSeat));
  camera.lookAt(cameraLookAtForSeat(openingSeat));

  // Phones are fill-rate bound, not triangle bound — this scene is only
  // ~29k triangles, so nothing is limited by geometry. What costs is every
  // *pixel*: a phone at devicePixelRatio 3 asks for nine times the fragments
  // of a 1x screen, and each one then pays for every light in the scene and
  // a shadow lookup on top. So the mobile tier trims per-pixel work — a
  // smaller shadow map, fewer decorative lights — rather than detail.
  const lowPower = PHONE_LITE;
  // The app plays at full texture quality on a phone, but a phone's GPU is
  // still a phone's: it gets the lighter workload all the same (phoneWork).
  // Given the desktop's every frame, the Android app ran visibly laggy.
  const phoneWork = PHONE_SCREEN;

  // Render resolution, though, is not guessed from the device any more.
  // Capping phones at 1.5x while their screens are 3x meant the whole image
  // was drawn at half resolution and upscaled — which is what "everything
  // looks low quality" actually was, cards included; their textures were
  // never the limit. Everyone now starts at full quality and the renderer
  // measures whether the device can hold it (see adaptQuality), so a fast
  // phone keeps a sharp picture and only a struggling one gives resolution
  // up. Antialiasing is on everywhere for the same reason.
  // Never below 1x. Steps under that bought a few frames at the cost of the
  // whole picture going soft — the cards most of all, being the finest
  // detail on screen — and a blurred card is worse than a slightly slower
  // one. The finer steps at the top let a capable GPU keep more sharpness.
  // On a phone's 3x screen, though, even 1x is a third of its resolution
  // and everything — the scoreboards' lettering most of all — went soft;
  // a high-density screen never steps below 1.5x.
  const MIN_DPR = phoneWork && !lowPower ? 1.25 : window.devicePixelRatio >= 2 ? 1.5 : 1;
  // A phone starts a step lower: its framebuffers count against the same
  // tight memory as everything else (see the texture cap below).
  // The app on a phone starts at 1.5x and may step down to 1.1x: its HUD is
  // drawn by the page at full sharpness, so only the 3D scene softens.
  // The app starts sharp (2x) and steps down only if the phone cannot hold
  // it: starting at 1.5x on a phone's 3x screen read as low quality.
  const DPR_STEPS = (lowPower ? [1.75, 1.5, 1.25, 1] : phoneWork ? [2, 1.75, 1.5, 1.25] : [2, 1.75, 1.5, 1.25, 1]).filter((d) => d >= MIN_DPR);
  let dprStep = 0;
  const applyPixelRatio = () => renderer.setPixelRatio(Math.min(window.devicePixelRatio, DPR_STEPS[dprStep]));

  // With the picture pipeline (post.js) the canvas needs no antialiasing of
  // its own: the pipeline antialiases the scene, and the canvas only ever
  // receives one flat quad.
  const noPost = import.meta.env.DEV && (() => { try { return sessionStorage.getItem('nvgr-no-post') === '1'; } catch { return false; } })();
  const forcedTier = import.meta.env.DEV && (() => { try { return sessionStorage.getItem('nvgr-post-tier'); } catch { return null; } })();
  const postTier = noPost ? null : forcedTier || probePostTier({ phoneLite: lowPower, phoneWork });
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !postTier });
  renderer.setSize(window.innerWidth, window.innerHeight);
  applyPixelRatio();
  // On a phone every texture is uploaded at most 1024 px on a side — more
  // than a phone screen shows of any one surface. At full size the rooms,
  // tables and figures came to about 900 MB of texture, and iPhone Safari
  // killed the page ("A problem repeatedly occurred").
  if (lowPower) renderer.capabilities.maxTextureSize = Math.min(renderer.capabilities.maxTextureSize, 1024);
  // The app keeps the dealers' 2048 px skin; nothing larger, on a phone.
  else if (phoneWork) renderer.capabilities.maxTextureSize = Math.min(renderer.capabilities.maxTextureSize, 2048);
  renderer.shadowMap.enabled = true;
  // Plain PCF everywhere: the soft variant's extra taps cost about a quarter
  // of the frame on integrated graphics, for edges hardly anyone notices.
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // A phone draws the shadows a few times a second rather than every frame:
  // the shadow pass draws the whole table a second time, and what casts
  // them — figures, cards, chips — moves too little to see the difference.
  if (phoneWork) renderer.shadowMap.autoUpdate = false;
  let shadowFrame = 0;
  // AgX rather than ACES: ACES pushes saturated colours toward neon as they
  // brighten, which is a good part of why the red felt and the gold glared.
  // AgX rolls them off toward white the way film does, so the felt stays
  // cloth-coloured under the light.
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.0;

  // The picture after the scene (post.js): bloom, motion blur and the grade,
  // on every device that can take them; a phone's browser draws straight to
  // the screen as before.
  const post = postTier ? createPost(renderer, postTier) : null;
  setGlowGain(post ? 2.6 : 1);
  const drawSize = new THREE.Vector2();
  function draw(delta) {
    if (!post) { renderer.render(scene, camera); return; }
    const refl = room && room.userData.reflector;
    if (refl) {
      refl.visible = post.reflections;
      if (refl.visible) refl.userData.setSize(renderer.getDrawingBufferSize(drawSize).x, drawSize.y);
    }
    post.render(scene, camera, delta);
  }

  // A faint environment, so metal and leather have something soft to
  // reflect. At full strength it put a white sheen on every surface — the
  // "shiny" look — so it is kept well down.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.3;

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI / 2.15;
  // Now that the table is inside a room, the orbit has to stay inside it
  // too: pulling back past the walls, or rising above the ceiling, would
  // put the camera outside a box whose faces are all pointing inward — you
  // would look straight through the back of a wall into the void. These two
  // limits keep the camera in the room at every distance it can reach.
  // High enough for the seat view's look down across the felt (about 48
  // degrees from overhead, see seats.js), which is still well under every
  // room's ceiling at the distances the orbit allows.
  controls.minPolarAngle = Math.PI / 5;
  // Close enough to read the board card by card.
  controls.minDistance = 1.8;
  controls.maxDistance = ROOM_HALF - 2;
  controls.target.copy(cameraLookAtForSeat(openingSeat));

  // Lighting is how a real table is lit: one pool of warm light from the
  // ceiling panel straight above the felt, falling off into a dim room,
  // plus a low fill so faces in the chairs never go black. Two lights in
  // all, no point lights — cheaper than the five it replaces, and it is the
  // falloff, not more light, that makes the table the thing you look at.
  const fill = new THREE.HemisphereLight(0xf3e6d2, 0x2a1d16, lowPower ? 1.1 : 0.9);
  scene.add(fill);

  const key = new THREE.SpotLight(0xffe7c8, 60, 0, 0.78, 0.65, 2);
  key.position.set(0, CEILING_Y - 0.2, -0.4);
  key.target.position.set(0, FLOOR_Y, -0.2);
  scene.add(key.target);
  key.castShadow = true;
  const SHADOW_MAP = phoneWork ? 1024 : 1536;
  key.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 12;
  key.shadow.bias = -0.0008;
  key.shadow.normalBias = 0.02;
  scene.add(key);

  // A soft wash down the back wall, behind the dealer, so the consoles and
  // paintings there read in the dark rather than disappearing into it. No
  // shadow: it lights only the wall's dressing.
  const wash = new THREE.SpotLight(0xffdcb4, 30, 0, 0.75, 0.9, 2);
  wash.position.set(0, CEILING_Y - 0.3, -ROOM_HALF + 4);
  wash.target.position.set(0, FLOOR_Y + m(1.2), -ROOM_HALF);
  scene.add(wash.target);
  scene.add(wash);

  // The room the table stands in — carpet, walls, ceiling, fittings and
  // furniture — one per stakes tier (rooms.js). Built for the middle tier
  // to begin with; the table's own room replaces it once the room is known
  // (setRoomTheme, from table3dBridge.js).
  let room = null;
  let roomTier = -1;   // none yet (0 is the lobby's own room)
  let service = null;   // the waiters and cup holders, once the tables exist
  let tableGlow = 0xffc878;
  const glowing = [];
  function setRoomTheme(tier) {
    if (tier === roomTier) return;
    roomTier = tier;
    const next = createRoom(tier);
    if (room) { scene.remove(room); disposeRoom(room); }
    room = next;
    scene.add(room);
    // The room's lights brighter than white, for the bloom; its polished
    // floor's reflection; its grade.
    glowify(room);
    const th = room.userData.theme;
    if (post && post.reflections && th.gloss && room.userData.floor) {
      const half = room.userData.dims.half;
      const r = createReflectiveFloor({ size: half * 2, radius: th.floorRadius, gloss: th.gloss });
      room.add(r);
      room.userData.reflector = r;
    }
    if (post) { post.setGrade(th.grade); post.resetMotion(); }
    if (service) service.setRoom(room, tier);
    // The table's light hangs from this room's ceiling, and the wash lights
    // this room's back wall.
    const { half, ceiling } = room.userData.dims;
    key.position.y = ceiling - 0.2;
    wash.position.set(0, ceiling - 0.3, -half + 4);
    wash.target.position.set(0, FLOOR_Y + m(1.2), -half);
    const l = room.userData.theme.light;
    fill.color.setHex(l.sky);
    fill.groundColor.setHex(l.ground);
    fill.intensity = l.fill * (lowPower ? 1.2 : 1);
    key.color.setHex(l.key);
    key.intensity = l.keyPower;
    wash.color.setHex(l.wash);
    wash.intensity = l.washPower;
    scene.background.setHex(l.fog);
    scene.fog.color.setHex(l.fog);
    // The glow under the tables, in the room's own colour (the tables are
    // made after the first room, so they take it up when they are).
    tableGlow = room.userData.theme.tableGlow ?? 0xffc878;
    glowing.forEach((t) => t.userData.setGlow(tableGlow));
    // How far the room's air softens what is far off: the bright rooms
    // barely at all, so their far walls don't sink into gloom.
    // As dense as reaches about 85% at the distance the room's old linear
    // fog was full.
    scene.fog.density = l.fogDensity ?? 1.38 / (l.fogFar ?? 44);
    if (atmosphere) {
      atmosphere.userData.setLight(l.key, key.position.y - 0.05);
      // The lobby stays clear: a lit column of haze in the middle of an
      // otherwise clear room reads as a fault, not as air.
      atmosphere.visible = !room.userData.theme.clearAir;
    }
  }
  // The haze and dust in the table's light (atmosphere.js).
  let atmosphere = null;
  if (post) {
    atmosphere = createAtmosphere({ topY: key.position.y - 0.05, floorY: FLOOR_Y, angle: key.angle, motes: postTier === 'high' ? 240 : 120 });
    scene.add(atmosphere);
  }
  // The lobby's own stage first: it is what the lobby shows (setBackdrop).
  setRoomTheme(0);

  // Three tables, one shown at a time (setGame): the blackjack table with
  // its shoe, rack, discard holder, circles and five chairs, the Hold'em
  // table with its six, and the roulette table with its wheel and six. The room, the light and the dealer are shared; the
  // dealer moves to the side of whichever table is out.
  const blobUpdates = [];
  function ground(set, t, round, chairs) {
    contactShadow(set, t, { round, strength: 0.5 });
    blobUpdates.push(blobShadows(set, Array.isArray(chairs) ? chairs : [...chairs.values()]));
  }
  const blackjackSet = new THREE.Group();
  scene.add(blackjackSet);
  const pokerSet = new THREE.Group();
  pokerSet.visible = false;
  scene.add(pokerSet);

  const table = createTable();
  blackjackSet.add(table);

  // The dealer's gear sits directly on the felt at its back edge, laid out
  // as at a casino table (see seats.js): the shoe on the dealer's left, its
  // mouth angled in toward the middle and the dealer; the chip rack in
  // front of them; the discard holder on their right.
  const rack = createChipRack();
  rack.position.copy(DEALER.trayPosition);
  blackjackSet.add(rack);

  const shoe = createCardShoe();
  shoe.position.copy(DEALER.shoePosition);
  shoe.rotation.y = 0.35;
  blackjackSet.add(shoe);
  shoe.updateMatrixWorld(true);
  // Cards come out at the shoe's mouth, lying along it.
  DEALER.deckPosition.copy(shoe.localToWorld(SHOE_MOUTH.clone()));
  DEALER.shoeYaw = shoe.rotation.y;

  const discard = createDiscardHolder();
  discard.position.copy(DEALER.discardPosition);
  discard.rotation.y = -0.3;
  blackjackSet.add(discard);
  discard.updateMatrixWorld(true);

  // No chair for the dealer — they stand, like every real one.

  const dealer = createDealerFigure();
  dealer.position.copy(DEALER.position);
  scene.add(dealer);
  startDealerIdle(dealer);

  // Every seat gets a chair — none is fixed as "yours". gameController.js's
  // seat picker hides whichever chair the player has actually chosen (that
  // seat becomes the camera's own point of view) and shows it again if they
  // switch away.
  const chairsBySeat = new Map();
  SEATS.forEach((seat) => {
    // A tufted leather dining chair (Poly Haven), turned to face the table.
    const chair = place(blackjackSet, 'dining_chair_02', {
      x: seat.position.x, z: seat.position.z, yaw: seat.facingAngle, shadows: true,
    });
    chairsBySeat.set(seat.index, chair);
  });

  // The Hold'em table and its six chairs.
  const pokerTable = createPokerTable();
  [table, pokerTable].forEach((t) => { if (t.userData.setGlow) { glowing.push(t); t.userData.setGlow(tableGlow); } });
  pokerSet.add(pokerTable);
  const pokerChairs = new Map();
  POKER_SEATS_3D.forEach((seat) => {
    pokerChairs.set(seat.index, place(pokerSet, 'dining_chair_02', {
      x: seat.position.x, z: seat.position.z, yaw: seat.facingAngle, shadows: true,
    }));
  });

  // The roulette table and its six chairs.
  const rouletteSet = new THREE.Group();
  rouletteSet.visible = false;
  scene.add(rouletteSet);
  const rouletteTable = createRouletteTable();
  glowing.push(rouletteTable);
  rouletteTable.userData.setGlow(tableGlow);
  rouletteSet.add(rouletteTable);
  const rouletteChairs = new Map();
  ROULETTE_SEATS_3D.forEach((seat) => {
    rouletteChairs.set(seat.index, place(rouletteSet, 'dining_chair_02', {
      x: seat.position.x, z: seat.position.z, yaw: seat.facingAngle, shadows: true,
    }));
  });

  // The baccarat table and its seven chairs.
  const baccaratSet = new THREE.Group();
  baccaratSet.visible = false;
  scene.add(baccaratSet);
  const baccaratTable = createBaccaratTable();
  glowing.push(baccaratTable);
  baccaratTable.userData.setGlow(tableGlow);
  baccaratSet.add(baccaratTable);
  const baccaratChairs = new Map();
  BACCARAT_SEATS_3D.forEach((seat) => {
    baccaratChairs.set(seat.index, place(baccaratSet, 'dining_chair_02', {
      x: seat.position.x, z: seat.position.z, yaw: seat.facingAngle, shadows: true,
    }));
  });

  // The craps table and its six chairs.
  const crapsSet = new THREE.Group();
  crapsSet.visible = false;
  scene.add(crapsSet);
  const crapsTable = createCrapsTable();
  glowing.push(crapsTable);
  crapsTable.userData.setGlow(tableGlow);
  crapsSet.add(crapsTable);
  const crapsChairs = new Map();
  CRAPS_SEATS_3D.forEach((seat) => {
    crapsChairs.set(seat.index, place(crapsSet, 'dining_chair_02', {
      x: seat.position.x, z: seat.position.z, yaw: seat.facingAngle, shadows: true,
    }));
  });

  // The slot salon: a bank of machines, yours in the middle (slotSalon.js).
  const slotsSet = new THREE.Group();
  slotsSet.visible = false;
  scene.add(slotsSet);
  const slotsSalon = createSlotSalon();
  slotsSet.add(slotsSalon);

  // On the lobby's carousel only: a Teen Patti table and a Rummy table (in
  // play they are the Hold'em table, its felt reprinted), and Liftoff's
  // shuttle in its case.
  // Built the first time the carousel brings it near, not at load: a
  // phone's browser has little graphics memory to spare.
  function ovalSet(felt, layout) {
    const set = new THREE.Group();
    set.visible = false;
    scene.add(set);
    set.userData.build = () => buildOval(set, felt, layout);
    return set;
  }
  function buildOval(set, felt, layout) {
    const t = createPokerTable();
    t.userData.setFeltTheme(felt, layout);
    if (t.userData.setGlow) { glowing.push(t); t.userData.setGlow(tableGlow); }
    set.add(t);
    const chairs = POKER_SEATS_3D.map((seat) => place(set, 'dining_chair_02', { x: seat.position.x, z: seat.position.z, yaw: seat.facingAngle, shadows: true }));
    ground(set, t, true, chairs);
  }
  const teenPattiSet = ovalSet('red', 'teenpatti');
  const rummySet = ovalSet('blue', 'rummy');
  const liftoffSet = new THREE.Group();
  liftoffSet.visible = false;
  scene.add(liftoffSet);
  const liftoffDisplay = createLiftoffDisplay();
  liftoffSet.add(liftoffDisplay);

  // Every table and chair stands in a soft shadow of its own on the floor
  // (bakedLight.js): the lamp's real shadow is off in the lobby, and the
  // tables looked set down on the carpet rather than standing on it.
  ground(blackjackSet, table, true, chairsBySeat);
  ground(pokerSet, pokerTable, true, pokerChairs);
  ground(rouletteSet, rouletteTable, false, rouletteChairs);
  ground(baccaratSet, baccaratTable, false, baccaratChairs);
  ground(crapsSet, crapsTable, false, crapsChairs);

  // Drinks and the waiters who bring them (service.js).
  service = createService({ scene, blackjackSet, pokerSet, blackjackTable: table, pokerTable });
  service.prepare('blackjack');
  service.prepare('holdem', POKER_SEATS_3D);
  service.setRoom(room, roomTier);

  let game = 'blackjack';
  function setGame(next) {
    if (carousel.on) endCarousel();
    if (next === game) return;
    game = next;
    blackjackSet.visible = game === 'blackjack';
    // Teen Patti and Rummy are played at the Hold'em table.
    pokerSet.visible = game === 'holdem' || game === 'teenpatti' || game === 'rummy';
    teenPattiSet.visible = rummySet.visible = liftoffSet.visible = false;
    rouletteSet.visible = game === 'roulette';
    baccaratSet.visible = game === 'baccarat';
    slotsSet.visible = game === 'slots';
    crapsSet.visible = game === 'craps';
    // The salon has no dealer.
    dealer.visible = game !== 'slots';
    dealer.position.copy(game === 'holdem' || game === 'teenpatti' || game === 'rummy' ? POKER_DEALER.position : game === 'roulette' ? ROULETTE_DEALER.position : game === 'baccarat' ? BACCARAT_DEALER.position : game === 'craps' ? CRAPS_DEALER.position : DEALER.position);
  }

  // ---------- the lobby's carousel ----------
  // On the lobby's home page the four games' tables stand on a gentle arc
  // in the room, the one you are looking at in the middle and its
  // neighbours either side, turned in toward it. Choosing another game
  // glides the whole arc round past a steady camera; the dealer stands at
  // whichever table it comes to rest on.
  // In the order of the lobby's FLOOR (screens/home.js).
  const CAROUSEL_SETS = [
    { game: 'blackjack', set: blackjackSet, dealer: DEALER.position },
    { game: 'teenpatti', set: teenPattiSet, dealer: POKER_DEALER.position },
    { game: 'holdem', set: pokerSet, dealer: POKER_DEALER.position },
    { game: 'rummy', set: rummySet, dealer: POKER_DEALER.position },
    { game: 'crash', set: liftoffSet, dealer: null },
    { game: 'roulette', set: rouletteSet, dealer: ROULETTE_DEALER.position },
    { game: 'craps', set: crapsSet, dealer: CRAPS_DEALER.position },
    { game: 'baccarat', set: baccaratSet, dealer: BACCARAT_DEALER.position },
    { game: 'slots', set: slotsSet, dealer: null },
  ];
  // Guests at the tables while the carousel is up (lobbyCrowd.js).
  const crowd = createLobbyCrowd({ blackjack: blackjackSet, holdem: pokerSet, roulette: rouletteSet, baccarat: baccaratSet, craps: crapsSet });
  const ARC_R = m(9);
  const ARC_STEP = 0.8;    // radians between neighbours: about 6 m apart
  // The arc moves on a critically damped spring: it gathers speed gently,
  // never overshoots, and a change of mind mid-glide just bends its path.
  const SPRING = 6.5;
  const carousel = { on: false, pos: 0, target: 0, vel: 0, held: false };
  function layCarousel() {
    const n = CAROUSEL_SETS.length;
    let nearest = null;
    CAROUSEL_SETS.forEach((c, i) => {
      // The shortest way round, so the arc wraps: after Baccarat, Blackjack.
      let o = i - carousel.pos;
      o -= Math.round(o / n) * n;
      const a = o * ARC_STEP;
      c.set.visible = Math.abs(o) < 1.7;
      if (c.set.visible && c.set.userData.build) { c.set.userData.build(); c.set.userData.build = null; }
      if (c.set === liftoffSet && c.set.visible) liftoffDisplay.userData.load();
      c.set.position.set(Math.sin(a) * ARC_R, 0, -(1 - Math.cos(a)) * ARC_R);
      c.set.rotation.y = -a;
      if (Math.abs(o) < 0.5) nearest = { c, o };
    });
    // The dealer waits at the table in the middle, and steps away while
    // the tables move.
    const still = Math.abs(carousel.pos - carousel.target) < 0.004 && Math.abs(carousel.vel) < 0.02 && !carousel.held;
    dealer.visible = !!nearest && still && !!nearest.c.dealer;
    if (nearest && still && nearest.c.dealer) {
      dealer.position.copy(nearest.c.dealer).applyAxisAngle(UP_Y, nearest.c.set.rotation.y).add(nearest.c.set.position);
      dealer.rotation.y = nearest.c.set.rotation.y;
    }
  }
  const UP_Y = new THREE.Vector3(0, 1, 0);
  function startCarousel(index) {
    carousel.on = true;
    carousel.pos = carousel.target = index;
    carousel.vel = 0;
    carousel.held = false;
    layCarousel();
    // The waiters' rounds pass close by the camera here; the floor is kept clear.
    service.setWaitersVisible(false);
    crowd.show(true);
  }
  function endCarousel() {
    carousel.on = false;
    CAROUSEL_SETS.forEach((c) => { c.set.position.set(0, 0, 0); c.set.rotation.y = 0; });
    dealer.visible = true;
    dealer.rotation.y = 0;
    service.setWaitersVisible(true);
    crowd.show(false);
    teenPattiSet.visible = rummySet.visible = liftoffSet.visible = false;
    // setGame decides again which one table shows.
    const was = game;
    game = null;
    setGame(was || 'blackjack');
  }
  /** Glide to game `index` (it may run past the ends; the arc wraps). */
  /** Glide to game `index`; `vel` carries on a flick's speed (games a second). */
  function carouselTo(index, vel) {
    carousel.target = index;
    if (carousel.held && typeof vel === 'number') carousel.vel = vel;
    carousel.held = false;
  }
  /** Follow a finger: `pos` is where the arc should stand right now. */
  function carouselHold(pos) { carousel.held = true; carousel.pos = carousel.target = pos; carousel.vel = 0; }
  function stepCarousel(delta) {
    if (liftoffSet.visible) liftoffDisplay.userData.update(delta);
    if (!carousel.held) {
      // In small steps, so a slow frame doesn't kick the spring.
      let left = Math.min(delta, 0.1);
      while (left > 0) {
        const h = Math.min(left, 1 / 120);
        left -= h;
        const acc = SPRING * SPRING * (carousel.target - carousel.pos) - 2 * SPRING * carousel.vel;
        carousel.vel += acc * h;
        carousel.pos += carousel.vel * h;
      }
      if (Math.abs(carousel.target - carousel.pos) < 0.0005 && Math.abs(carousel.vel) < 0.001) { carousel.pos = carousel.target; carousel.vel = 0; }
    }
    layCarousel();
  }
  const carouselLook = new THREE.Vector3();
  function placeCarouselCamera(delta) {
    if (!stillMotion.matches) backdropT += delta;
    pointer.ex += (pointer.x - pointer.ex) * 0.04;
    pointer.ey += (pointer.y - pointer.ey) * 0.04;
    const lean = stillMotion.matches ? 0 : 1;
    const tall = camera.aspect < 1;
    const back = tall ? m(6.2) : m(5.0), up = tall ? m(2.55) : m(1.85);
    camera.position.set(
      pointer.ex * m(0.25) * lean,
      FLOOR_Y + up + Math.sin(backdropT * 0.35) * m(0.03) * lean - pointer.ey * m(0.1) * lean,
      back,
    );
    carouselLook.set(0, FLOOR_Y + m(tall ? 0.35 : 0.85), tall ? m(0.2) : -m(0.4));
    camera.lookAt(carouselLook);
  }

  // ---------- the lobby's backdrop ----------
  // Behind the sign-in page and the lobby, the casino itself: an empty
  // table in a room, the dealer waiting at it, and the camera drifting
  // slowly round — leaning a little toward the pointer. It is drawn at a
  // lower resolution and frame rate than a table (it sits behind the page,
  // dimmed), and holds still for anyone who has asked for less motion.
  const stillMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let backdrop = false;
  let backdropT = 0;
  let lastBackdropDraw = 0;
  const pointer = { x: 0, y: 0, ex: 0, ey: 0 };
  window.addEventListener('pointermove', (e) => {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
  }, { passive: true });
  const backdropLook = new THREE.Vector3();
  function setBackdrop(on, { tier = 5, show = 'blackjack', dealerKey = null, index = 0 } = {}) {
    if (on) {
      setRoomTheme(tier);
      if (show === 'carousel') { if (!carousel.on) startCarousel(index); }
      else setGame(show);
      if (dealerKey) setDealerModel(dealer, dealerKey);
    } else if (carousel.on) {
      endCarousel();
    }
    backdrop = on;
    // A dimmed backdrop is drawn at a lower resolution; the carousel is the
    // page itself, so it gets the tables' full sharpness.
    // The lobby's carousel has a ceiling of its own, below the tables': it is
    // the whole room with five tables and their guests, drawn behind the
    // page's own sharp lettering, and at a retina screen's full 2x it ran
    // at about 11 frames a second on an ordinary laptop.
    const mode = !on ? 'table' : show === 'carousel' ? 'lobby' : 'dim';
    if (mode !== backdropMode) {
      backdropMode = mode;
      if (mode === 'table') applyPixelRatio();
      else if (mode === 'lobby') renderer.setPixelRatio(Math.min(window.devicePixelRatio, LOBBY_DPR[lobbyStep]));
      else renderer.setPixelRatio(Math.min(window.devicePixelRatio, phoneWork ? 1 : 1.25));
    }
    // No shadows behind the lobby and the menus. Measured on a laptop, the
    // lobby took 67 ms a frame with the lamp's shadow and 9 ms without: every
    // surface in the room looks the shadow up for every pixel, and the lobby
    // is the whole room at once. At a table they come back, drawn every
    // frame on a computer.
    key.castShadow = !on;
    renderer.shadowMap.autoUpdate = !on && !phoneWork;
    renderer.shadowMap.needsUpdate = true;
  }
  // Without the lamp's shadow the lobby is cheap to draw, so it starts sharp
  // (a phone's screen softened visibly at 1.25x) and steps down only if its
  // frames come slowly.
  const LOBBY_DPR = phoneWork ? [2, 1.75, 1.5, 1.25] : [1.75, 1.5, 1.25];
  let lobbyStep = 0;
  let backdropMode = 'table';
  // The lobby steps its resolution down too, judged on the gaps between
  // the frames it chose to draw: over 50 ms on average (under 20 a second)
  // for thirty frames, a step down.
  let lobbyGaps = [];
  let lobbyLast = 0;
  function adaptLobby(now) {
    const gap = now - lobbyLast;
    lobbyLast = now;
    if (import.meta.env.DEV && window.__holdQuality) return;
    if (backdropMode !== 'lobby' || document.hidden || gap > 1000 || now < settleUntil) return;
    lobbyGaps.push(gap);
    if (lobbyGaps.length < 30) return;
    const mean = lobbyGaps.reduce((a, b) => a + b, 0) / lobbyGaps.length;
    lobbyGaps = [];
    if (mean > 24 && post && post.degrade()) return;
    if (mean > 50 && lobbyStep < LOBBY_DPR.length - 1) {
      lobbyStep++;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, LOBBY_DPR[lobbyStep]));
    }
  }
  const viewFrustum = new THREE.Frustum();
  const viewMatrix = new THREE.Matrix4();
  function placeBackdropCamera(delta) {
    if (!stillMotion.matches) backdropT += delta;
    const half = room ? room.userData.dims.half : ROOM_HALF;
    const radius = Math.min(m(3.4), half - 3);
    const a = 0.6 + backdropT * 0.045;
    pointer.ex += (pointer.x - pointer.ex) * 0.04;
    pointer.ey += (pointer.y - pointer.ey) * 0.04;
    const lean = stillMotion.matches ? 0 : 0.18;
    camera.position.set(
      Math.sin(a + pointer.ex * lean) * radius,
      FLOOR_Y + m(1.8) + Math.sin(backdropT * 0.12) * m(0.08) - pointer.ey * m(0.12) * (lean ? 1 : 0),
      Math.cos(a + pointer.ex * lean) * radius,
    );
    // Level, past the table to the windows: the lit room and the city are
    // the picture, the table and the dealer part of it.
    backdropLook.set(0, FLOOR_Y + m(1.15), 0);
    camera.lookAt(backdropLook);
  }

  window.addEventListener('resize', onResize);

  // A perspective camera's fov is vertical, so on a narrow phone screen the
  // horizontal view collapses and the table falls out of frame at the
  // sides. Holding the *horizontal* field of view constant instead means
  // the table stays framed the same way at any aspect ratio, portrait
  // included — the view just gets taller rather than cropping inward.
  const BASE_FOV = 54;
  const BASE_ASPECT = 16 / 9;
  const H_FOV = 2 * Math.atan(Math.tan((BASE_FOV * Math.PI) / 360) * BASE_ASPECT);
  // On a phone held upright the aspect falls to about 0.46, and holding the
  // horizontal view fixed there demands a vertical fov of ~126°. The old
  // ceiling of 100° was still far too wide: it framed the table as a small
  // island with a third of the screen given to ceiling above and empty
  // carpet below. 80° is the tightest framing that still keeps every seat's
  // hand and bet spot comfortably on screen (checked by projecting the
  // outermost ones — they land at 0.57 and 0.78 of half-width), and it puts
  // the table, the dealer and the house sign where they belong.
  const MAX_FOV = 80;
  function onResize() {
    const aspect = window.innerWidth / window.innerHeight;
    camera.aspect = aspect;
    camera.fov = aspect < BASE_ASPECT
      ? Math.min(MAX_FOV, (2 * Math.atan(Math.tan(H_FOV / 2) / aspect) * 180) / Math.PI)
      : BASE_FOV;
    // A portrait screen's extra height went to the wall above the dealer
    // while the table sat low, under the action buttons. Shifting the
    // projection lifts the table up the screen without tilting the camera,
    // so the angle you look at the table from is the same on every device.
    if (aspect < 1) {
      const w = window.innerWidth, h = window.innerHeight;
      camera.setViewOffset(w, h, 0, h * 0.07, w, h);
    } else {
      camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
  onResize();

  // Watches how long frames are actually taking and gives up resolution only
  // if the device cannot hold a smooth one. It only ever steps down, never
  // back up: a system that also climbs will oscillate around whatever level
  // is marginal, and a picture that keeps changing sharpness is worse than
  // one that settles slightly soft. The first few seconds are ignored
  // because models and textures are still being decoded then, and judging
  // the device on that would downgrade everyone.
  const SETTLE_MS = 3000;
  const WINDOW_FRAMES = 30;
  const SLOW_FRAME_MS = 22;   // ~45fps; below this and it reads as juddery
  const EFFECT_FRAME_MS = 19.5;  // ~51fps: the effects' budget (see adaptQuality)
  let effectWindows = 0;
  let settleUntil = performance.now() + SETTLE_MS;
  let windowFrames = [];
  let slowWindows = 0;

  function adaptQuality(frameMs, now) {
    if (import.meta.env.DEV && window.__holdQuality) return;
    if (now < settleUntil || (dprStep >= DPR_STEPS.length - 1 && !post)) return;
    // A backgrounded tab has its frame callbacks throttled to a crawl or
    // stopped outright, so those gaps say nothing about how fast the device
    // is — counting them would quietly downgrade anyone who switched tabs.
    // Only gaps of a second or more are treated that way. This used to drop
    // anything over 100 ms, and a slow GPU's ordinary frames were over that,
    // so the one device that needed to step down never did.
    if (document.hidden || frameMs > 1000) { windowFrames = []; return; }
    windowFrames.push(frameMs);
    if (windowFrames.length < WINDOW_FRAMES) return;
    // The mean, not the median. A GPU that cannot keep up does not deliver
    // evenly slow frames: the browser queues several at 16 ms and then
    // blocks for 170 ms while the GPU catches up. The median of that is a
    // perfect 16.6 — measured on a laptop running at 17 fps — so it never
    // saw the problem. The mean is the real frame rate.
    const mean = windowFrames.reduce((a, b) => a + b, 0) / windowFrames.length;
    windowFrames = [];
    // The effects (post.js) are held to a stricter budget than the
    // resolution: under about 50 frames a second they start to go, one at a
    // time, most costly first, so a device lands on the richest picture it
    // can draw smoothly; only when they are all gone does sharpness follow.
    // Two bad windows in a row, so a single hiccup doesn't cost anything.
    // Far over budget is no hiccup, though: act at once.
    if (post && mean > EFFECT_FRAME_MS) {
      effectWindows++;
      if ((effectWindows >= 2 || mean > SLOW_FRAME_MS * 1.5) && post.degrade()) { effectWindows = 0; return; }
    } else effectWindows = 0;
    slowWindows = mean > SLOW_FRAME_MS ? slowWindows + 1 : 0;
    if (slowWindows >= 2 || mean > SLOW_FRAME_MS * 2) {
      slowWindows = 0;
      if (dprStep < DPR_STEPS.length - 1) { dprStep++; applyPixelRatio(); }
    }
  }

  const clock = new THREE.Clock();
  let roomFrame = 0;
  let roomDelta = 0;
  let lastFrame = performance.now();
  // Liftoff borrows the renderer for a scene of its own (crash/scene.js):
  // the rooms rest meanwhile.
  let paused = false;
  function animate() {
    requestAnimationFrame(animate);
    const now = performance.now();
    if (paused) {
      lastFrame = now;
      settleUntil = now + SETTLE_MS;
      clock.getDelta();
      return;
    }
    // main.js hides the canvas outside a table (sign-in, lobby). It used to
    // go on drawing the whole room behind them at full cost regardless.
    if (canvas.style.display === 'none') {
      lastFrame = now;
      settleUntil = now + SETTLE_MS;
      clock.getDelta();
      return;
    }
    if (backdrop) {
      // About thirty frames a second is plenty for a slow drift; the
      // carousel, while it glides, at full rate.
      if (!carousel.on && now - lastBackdropDraw < 32) return;
      lastBackdropDraw = now;
      lastFrame = now;
      settleUntil = now + SETTLE_MS;
      const d = Math.min(0.1, clock.getDelta());
      tickAnimations();
      updateDealerAnimations(d);
      service.update(d);
      if (room && room.userData.update) room.userData.update(d, now);
      if (carousel.on) {
        stepCarousel(d); placeCarouselCamera(d);
        camera.updateMatrixWorld();
        viewFrustum.setFromProjectionMatrix(viewMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        updateSeatedCharacters(d, viewFrustum);
      } else placeBackdropCamera(d);
      if (++shadowFrame % 8 === 0) renderer.shadowMap.needsUpdate = true;
      adaptLobby(now);
      frameExtras(now);
      draw(d);
      return;
    }
    adaptQuality(now - lastFrame, now);
    lastFrame = now;
    tickAnimations();
    const delta = clock.getDelta();
    updateDealerAnimations(delta);
    updateSeatedCharacters(delta);
    service.update(Math.min(0.1, delta));
    // Anything in the room that moves: the sea, a fire, the lights. A phone
    // moves them every other frame, with the time of both.
    roomDelta += delta;
    if (room && room.userData.update && (!phoneWork || ++roomFrame % 2 === 0)) {
      room.userData.update(Math.min(0.1, roomDelta), now);
      roomDelta = 0;
    }
    if (!cameraOverride.active) controls.update();
    if (phoneWork && ++shadowFrame % 4 === 0) renderer.shadowMap.needsUpdate = true;
    frameExtras(now);
    draw(delta);
  }
  function frameExtras(now) {
    for (let i = 0; i < blobUpdates.length; i++) blobUpdates[i]();
    if (atmosphere && atmosphere.visible) atmosphere.userData.update(now / 1000);
  }
  animate();

  // Dev-only handle for poking at the scene from the console. tickDealer is
  // this module's own bound copy of the animation step: importing the
  // dealer module from the console gets a second instance with its own
  // (empty) set of active dealers, so stepping it there silently does
  // nothing and makes the figure look frozen when it isn't.
  if (import.meta.env.DEV) {
    window.__nvgr = {
      scene, camera, dealer, shoe, discard, renderer, controls,
      tickDealer: updateDealerAnimations,
      // This module's own bound copies, for the same reason as tickDealer:
      // importing them from the console gets a second instance whose
      // animation queue nothing is draining.
      tickAnimations,
      setBackdrop: (on, opts) => setBackdrop(on, opts),
      setRoomTheme, setGame, post, get room() { return room; },
      service,
      shuffle: () => playShoeShuffle({ scene, dealer, shoe, discard, shoeLeft: 60, total: 312, cutAt: 70 }),
    };
  }

  return {
    scene, camera, renderer, controls, dealer, shoe, discard, chairsBySeat,
    setFeltTheme: table.userData.setFeltTheme,
    setDealerModel: (key) => setDealerModel(dealer, key),
    setRoomTheme,
    setGame,
    setBackdrop,
    setPaused: (v) => { paused = !!v; if (!paused) { applyPixelRatio(); onResize(); } },
    service,
    pokerChairs,
    setPokerFelt: pokerTable.userData.setFeltTheme,
    rouletteSet, rouletteTable, rouletteChairs,
    baccaratSet, baccaratTable, baccaratChairs,
    slotsSet, slotsSalon,
    crapsSet, crapsTable, crapsChairs,
    carouselTo, carouselHold,
    get carouselPos() { return carousel.pos; },
  };
}

