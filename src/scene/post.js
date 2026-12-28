import * as THREE from 'three';

// The picture after the scene is drawn: bloom off whatever glows, motion
// blur while the camera moves, and a colour grade over the whole frame, in
// one pass of its own besides the bloom's.
//
// The scene is drawn first into a multisampled half-float target that
// three.js treats as the screen (isXRRenderTarget): every material is tone
// mapped exactly as it was when drawn straight to the canvas, and the ones
// that opt out (screens, scoreboards, the lit signs) keep their exact
// colours. So nothing about how a room was designed shifts; light that is
// brighter than white (lamps, the table's glow) survives in the half floats
// for the bloom to find.
//
// Then:
//   bloom   a soft threshold picks out what is brighter than the room, and
//           a chain of half-size steps down and back up spreads it (the
//           dual-filter blur: wide and smooth for a handful of texture
//           reads a pixel at each step).
//   blur    the depth buffer gives every pixel's place in the world; where
//           that place was on screen a frame ago, through last frame's
//           camera, is how far it has moved, and the pixel is smeared along
//           that path. Only the camera's motion: a still camera gives a
//           perfectly sharp frame, so the cards never blur.
//   grade   lift, gamma and gain, a gentle contrast curve, saturation, warm
//           highlights over neutral shadows, a vignette, and a whisper of
//           noise so the dark gradients never band.
//
// Everything is optional per device (see TIERS) and can be stepped down at
// run time (degrade), before the resolution itself is.

// Per device. `samples`: the antialiasing of the scene target, chosen by
// pixel count in setSize. `bloomLevels`: how many half-size steps (each
// one wider). `blurTaps`: motion blur samples, 0 for none.
export const TIERS = {
  high: { bloomLevels: 6, bloomStart: 2, blurTaps: 10, reflections: true, maxSamples: 4 },
  // A laptop's or desktop's integrated graphics: the same picture without
  // the second pass for reflections, and FXAA rather than multisampling (on
  // half floats that alone cost an Intel UHD 630 ten milliseconds a frame).
  lite: { bloomLevels: 6, bloomStart: 2, blurTaps: 8, reflections: false, maxSamples: 0 },
  mid: { bloomLevels: 5, bloomStart: 4, blurTaps: 0, reflections: false, maxSamples: 0 },
};

// The house grade: warm, rich, never neon. A room can lean it (rooms.js
// theme.grade), each field optional.
export const DEFAULT_GRADE = {
  lift: [0.004, 0.003, 0.006],   // shadows: a breath of blue-black, never grey
  gamma: [1.0, 1.0, 1.0],
  gain: [1.03, 1.0, 0.96],       // highlights toward warm gold
  contrast: 0.14,
  saturation: 1.04,
  vignette: 0.3,
  bloom: 0.55,
  threshold: 0.82,
};

const FULL = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Bloom, step one: the scene at half size, only what is brighter than the
// threshold (soft-kneed, so nothing switches on with a hard edge), and the
// four samples averaged by their brightness so one hot pixel can't flicker.
const PREFILTER = `
  uniform sampler2D tSrc; uniform vec2 texel; uniform float threshold; uniform float knee;
  varying vec2 vUv;
  vec3 pick(vec3 c) {
    float b = max(c.r, max(c.g, c.b));
    float s = clamp(b - threshold + knee, 0.0, 2.0 * knee);
    s = s * s / (4.0 * knee + 1e-4);
    return c * max(s, b - threshold) / max(b, 1e-4);
  }
  void main() {
    vec3 a = texture2D(tSrc, vUv + texel * vec2(-1.0, -1.0)).rgb;
    vec3 b = texture2D(tSrc, vUv + texel * vec2(1.0, -1.0)).rgb;
    vec3 c = texture2D(tSrc, vUv + texel * vec2(-1.0, 1.0)).rgb;
    vec3 d = texture2D(tSrc, vUv + texel * vec2(1.0, 1.0)).rgb;
    float wa = 1.0 / (1.0 + max(a.r, max(a.g, a.b)));
    float wb = 1.0 / (1.0 + max(b.r, max(b.g, b.b)));
    float wc = 1.0 / (1.0 + max(c.r, max(c.g, c.b)));
    float wd = 1.0 / (1.0 + max(d.r, max(d.g, d.b)));
    vec3 avg = (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
    gl_FragColor = vec4(min(pick(avg), vec3(64.0)), 1.0);
  }`;

const DOWN = `
  uniform sampler2D tSrc; uniform vec2 texel;
  varying vec2 vUv;
  void main() {
    vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
    s += texture2D(tSrc, vUv - texel).rgb;
    s += texture2D(tSrc, vUv + texel).rgb;
    s += texture2D(tSrc, vUv + vec2(texel.x, -texel.y)).rgb;
    s += texture2D(tSrc, vUv - vec2(texel.x, -texel.y)).rgb;
    gl_FragColor = vec4(s / 8.0, 1.0);
  }`;

const UP = `
  uniform sampler2D tSrc; uniform vec2 texel; uniform float weight;
  varying vec2 vUv;
  void main() {
    vec3 s = texture2D(tSrc, vUv + vec2(-texel.x * 2.0, 0.0)).rgb;
    s += texture2D(tSrc, vUv + vec2(-texel.x, texel.y)).rgb * 2.0;
    s += texture2D(tSrc, vUv + vec2(0.0, texel.y * 2.0)).rgb;
    s += texture2D(tSrc, vUv + vec2(texel.x, texel.y)).rgb * 2.0;
    s += texture2D(tSrc, vUv + vec2(texel.x * 2.0, 0.0)).rgb;
    s += texture2D(tSrc, vUv + vec2(texel.x, -texel.y)).rgb * 2.0;
    s += texture2D(tSrc, vUv + vec2(0.0, -texel.y * 2.0)).rgb;
    s += texture2D(tSrc, vUv + vec2(-texel.x, -texel.y)).rgb * 2.0;
    gl_FragColor = vec4(s / 12.0 * weight, 1.0);
  }`;

const FINAL = `
  uniform sampler2D tScene; uniform sampler2D tBloom; uniform sampler2D tDepth;
  uniform mat4 invViewProj; uniform mat4 prevViewProj;
  uniform float blur; uniform vec2 resolution; uniform float bloomStrength; uniform float frame;
  uniform vec3 lift; uniform vec3 gammaInv; uniform vec3 gain;
  uniform float contrast; uniform float saturation; uniform float vignette;
  varying vec2 vUv;

  // Interleaved gradient noise: a well-spread value per pixel, for the blur's
  // jitter and the dither.
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  vec3 toSRGB(vec3 c) {
    c = max(c, vec3(0.0));
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  }

  // Edge smoothing where the scene target has no multisampling: the
  // classic FXAA, on the tone-mapped colour's luma. A handful of reads; it
  // blends only across an edge, along it, so the cards' lettering stays crisp.
  #if FXAA
  vec3 fxaa(vec2 uv) {
    vec2 px = 1.0 / resolution;
    vec3 nw = texture2D(tScene, uv + vec2(-1.0, -1.0) * px).rgb;
    vec3 ne = texture2D(tScene, uv + vec2(1.0, -1.0) * px).rgb;
    vec3 sw = texture2D(tScene, uv + vec2(-1.0, 1.0) * px).rgb;
    vec3 se = texture2D(tScene, uv + vec2(1.0, 1.0) * px).rgb;
    vec3 m = texture2D(tScene, uv).rgb;
    vec3 L = vec3(0.299, 0.587, 0.114);
    float lnw = dot(min(nw, 1.0), L), lne = dot(min(ne, 1.0), L), lsw = dot(min(sw, 1.0), L), lse = dot(min(se, 1.0), L), lm = dot(min(m, 1.0), L);
    float lmin = min(lm, min(min(lnw, lne), min(lsw, lse)));
    float lmax = max(lm, max(max(lnw, lne), max(lsw, lse)));
    if (lmax - lmin < max(0.0312, lmax * 0.125)) return m;
    vec2 dir = vec2(-((lnw + lne) - (lsw + lse)), ((lnw + lsw) - (lne + lse)));
    float reduce = max((lnw + lne + lsw + lse) * 0.03125, 1.0 / 128.0);
    float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
    dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * px;
    vec3 a = 0.5 * (texture2D(tScene, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tScene, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
    vec3 b = a * 0.5 + 0.25 * (texture2D(tScene, uv - dir * 0.5).rgb + texture2D(tScene, uv + dir * 0.5).rgb);
    float lb = dot(min(b, 1.0), L);
    return (lb < lmin || lb > lmax) ? a : b;
  }
  #endif

  void main() {
    #if FXAA
    vec3 col = fxaa(vUv);
    #else
    vec3 col = texture2D(tScene, vUv).rgb;
    #endif

    #if TAPS > 0
    if (blur > 0.0) {
      float depth = texture2D(tDepth, vUv).x;
      vec4 world = invViewProj * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
      world /= world.w;
      vec4 prev = prevViewProj * world;
      vec2 prevUv = prev.xy / prev.w * 0.5 + 0.5;
      vec2 vel = (vUv - prevUv) * blur;
      float len = length(vel);
      if (len > 0.035) vel *= 0.035 / len;
      if (len * resolution.x > 1.0) {
        float j = ign(gl_FragCoord.xy + frame * 5.588) - 0.5;
        vec3 acc = col;
        for (int i = 0; i < TAPS; i++) {
          float t = (float(i) + j + 0.5) / float(TAPS) - 0.5;
          acc += texture2D(tScene, vUv + vel * t).rgb;
        }
        col = acc / float(TAPS + 1);
      }
    }
    #endif

    #if BLOOM
    col += texture2D(tBloom, vUv).rgb * bloomStrength;
    #endif

    // The grade, on the display's own curve, where these controls read the
    // way a colourist expects.
    vec3 c = toSRGB(col);
    c = gain * (c + lift * (1.0 - c));
    c = pow(max(c, vec3(0.0)), gammaInv);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, saturation);
    c = mix(c, c * c * (3.0 - 2.0 * c), contrast);
    vec2 v = vUv - 0.5;
    v.x *= resolution.x / resolution.y;
    c *= 1.0 - vignette * smoothstep(0.35, 1.15, length(v));
    c += (ign(gl_FragCoord.xy + frame * 1.37) - 0.5) / 255.0;
    gl_FragColor = vec4(c, 1.0);
  }`;

export function createPost(renderer, tierName) {
  const tier = { ...TIERS[tierName] };
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const pass = (mat, target) => {
    quad.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCam);
  };
  const shader = (frag, uniforms, extra = {}) => new THREE.ShaderMaterial({ vertexShader: FULL, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, ...extra });

  const sceneTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1) });
  // Drawn into as the screen is (see the top of this file).
  sceneTarget.isXRRenderTarget = true;
  sceneTarget.texture.colorSpace = THREE.LinearSRGBColorSpace;

  const mips = [];
  const prefilter = shader(PREFILTER, { tSrc: { value: null }, texel: { value: new THREE.Vector2() }, threshold: { value: DEFAULT_GRADE.threshold }, knee: { value: 0.3 } });
  const down = shader(DOWN, { tSrc: { value: null }, texel: { value: new THREE.Vector2() } });
  const up = shader(UP, { tSrc: { value: null }, texel: { value: new THREE.Vector2() }, weight: { value: 1 } }, { blending: THREE.AdditiveBlending, transparent: true });

  const finalMat = shader(FINAL, {
    tScene: { value: sceneTarget.texture }, tBloom: { value: null }, tDepth: { value: sceneTarget.depthTexture },
    invViewProj: { value: new THREE.Matrix4() }, prevViewProj: { value: new THREE.Matrix4() },
    blur: { value: 0 }, resolution: { value: new THREE.Vector2(1, 1) }, bloomStrength: { value: DEFAULT_GRADE.bloom }, frame: { value: 0 },
    lift: { value: new THREE.Vector3() }, gammaInv: { value: new THREE.Vector3(1, 1, 1) }, gain: { value: new THREE.Vector3(1, 1, 1) },
    contrast: { value: 0 }, saturation: { value: 1 }, vignette: { value: 0 },
  });
  function compileFinal() {
    finalMat.defines = { TAPS: tier.blurTaps, BLOOM: tier.bloomLevels > 0 ? 1 : 0, FXAA: sceneTarget.samples > 0 ? 0 : 1 };
    finalMat.needsUpdate = true;
  }
  compileFinal();

  const size = new THREE.Vector2();
  let width = 0, height = 0;
  function setSize(w, h) {
    width = w; height = h;
    // Antialiasing by how many pixels there are: four samples up to about a
    // 1440p frame, two up to about 4K's worth, none above (where the pixels
    // are fine enough to hide the edges, and the memory is better spent).
    const px = w * h;
    const samples = Math.min(tier.maxSamples, px <= 3.7e6 ? 4 : px <= 6.5e6 ? 2 : 0);
    if (samples !== sceneTarget.samples) {
      // A target's sample count is fixed when it is first made on the GPU.
      sceneTarget.dispose();
      sceneTarget.samples = samples;
    }
    sceneTarget.setSize(w, h);
    compileFinal();
    sceneTarget.depthTexture.image.width = w;
    sceneTarget.depthTexture.image.height = h;
    finalMat.uniforms.resolution.value.set(w, h);
    buildMips();
  }
  function buildMips() {
    mips.forEach((t) => t.dispose());
    mips.length = 0;
    let w = Math.max(1, Math.round(width / tier.bloomStart)), h = Math.max(1, Math.round(height / tier.bloomStart));
    for (let i = 0; i < tier.bloomLevels && w > 2 && h > 2; i++) {
      mips.push(new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false }));
      w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
    }
    finalMat.uniforms.tBloom.value = mips.length ? mips[0].texture : null;
  }

  function bloom() {
    if (!mips.length) return;
    prefilter.uniforms.tSrc.value = sceneTarget.texture;
    prefilter.uniforms.texel.value.set(0.5 / width * tier.bloomStart, 0.5 / height * tier.bloomStart);
    pass(prefilter, mips[0]);
    for (let i = 1; i < mips.length; i++) {
      down.uniforms.tSrc.value = mips[i - 1].texture;
      down.uniforms.texel.value.set(0.5 / mips[i - 1].width, 0.5 / mips[i - 1].height);
      pass(down, mips[i]);
    }
    // Back up, each level added onto the one above it.
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    for (let i = mips.length - 1; i > 0; i--) {
      up.uniforms.tSrc.value = mips[i].texture;
      up.uniforms.texel.value.set(0.5 / mips[i].width, 0.5 / mips[i].height);
      pass(up, mips[i - 1]);
    }
    renderer.autoClear = auto;
  }

  // The camera as it was last frame, for the blur.
  const viewProj = new THREE.Matrix4();
  const prevViewProj = new THREE.Matrix4();
  const prevPos = new THREE.Vector3();
  const prevQuat = new THREE.Quaternion();
  let havePrev = false;
  let frame = 0;
  const qa = new THREE.Quaternion();

  let grade = { ...DEFAULT_GRADE };
  function setGrade(over = {}) {
    grade = { ...DEFAULT_GRADE, ...over };
    const u = finalMat.uniforms;
    u.lift.value.fromArray(grade.lift);
    u.gammaInv.value.set(1 / grade.gamma[0], 1 / grade.gamma[1], 1 / grade.gamma[2]);
    u.gain.value.fromArray(grade.gain);
    u.contrast.value = grade.contrast;
    u.saturation.value = grade.saturation;
    u.vignette.value = grade.vignette;
    u.bloomStrength.value = grade.bloom;
    prefilter.uniforms.threshold.value = grade.threshold;
  }
  setGrade();

  function render(scene, camera, delta) {
    renderer.getDrawingBufferSize(size);
    if (size.x !== width || size.y !== height) setSize(size.x, size.y);
    const target = renderer.getRenderTarget();

    renderer.setRenderTarget(sceneTarget);
    renderer.render(scene, camera);
    bloom();

    camera.updateMatrixWorld();
    viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const u = finalMat.uniforms;
    u.invViewProj.value.copy(viewProj).invert();
    let b = 0;
    if (tier.blurTaps && havePrev) {
      // A cut (a new seat, a new room) isn't motion: no smear across it.
      const jump = camera.position.distanceTo(prevPos);
      const turn = 2 * Math.acos(Math.min(1, Math.abs(qa.copy(camera.quaternion).dot(prevQuat))));
      // As a film camera's half-open shutter at 60 frames a second, whatever
      // the real frame rate.
      if (jump < 1.2 && turn < 0.35) b = 0.5 * Math.min(1, (1 / 60) / Math.max(delta, 1 / 240));
    }
    u.blur.value = b;
    u.prevViewProj.value.copy(havePrev ? prevViewProj : viewProj);
    u.frame.value = (frame++) % 64;
    pass(finalMat, target);

    prevViewProj.copy(viewProj);
    prevPos.copy(camera.position);
    prevQuat.copy(camera.quaternion);
    havePrev = true;
  }

  // Gives something up so a slow device keeps its frame rate, cheapest to
  // lose first; false once there is nothing left to give.
  function degrade() {
    if (tier.reflections) { tier.reflections = false; return 'reflections'; }
    if (tier.maxSamples > 0) { tier.maxSamples = 0; width = 0; return 'msaa'; }
    if (tier.blurTaps) { tier.blurTaps = 0; compileFinal(); return 'blur'; }
    if (tier.bloomStart < 4) { tier.bloomStart = 4; buildMips(); return 'bloom'; }
    return false;
  }

  return {
    render, setGrade, degrade,
    get reflections() { return tier.reflections; },
    get tier() { return tier; },
    resetMotion() { havePrev = false; },
    // Re-reads the tier (sizes, samples, taps) on the next frame.
    rebuild() { width = 0; compileFinal(); },
  };
}

// Whether a device can take the pipeline at all, and which tier: asked of a
// throwaway context before the real renderer is made, because with the
// pipeline on the canvas itself needs no antialiasing (the pipeline does
// it), and that can only be chosen when the canvas's context is created.
// Half-float targets to draw into are required, and it is never a phone's
// browser (which has the memory for neither).
export function probePostTier({ phoneLite, phoneWork }) {
  if (phoneLite) return null;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return null;
    const ok = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    if (!ok) return null;
    // A phone, even in the app, draws the scene straight to its screen: the
    // pipeline's full-screen half-float passes cost a phone's GPU more than
    // the look is worth, and the app has to stay smooth above all.
    if (phoneWork) return null;
    // Integrated graphics, by name: Intel's (but not its Arc cards), and
    // software rendering.
    if ((/intel/i.test(gpu) && !/arc/i.test(gpu)) || /swiftshader|llvmpipe|basic render/i.test(gpu)) return 'lite';
    return 'high';
  } catch { return null; }
}
