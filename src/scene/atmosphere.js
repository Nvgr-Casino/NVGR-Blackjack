import * as THREE from 'three';
import { NOISE_GLSL } from './procedural.js';

// The air over the table: the light from the ceiling made faintly visible as
// it falls, as it is in any room with a little haze in it, and the dust
// drifting through it catching the light.
//
//   the shaft   a cone modelled to the lamp's own spread (its radius at the
//               top and the floor from the spot's angle), drawn additively:
//               brightest where you look through the most of it (its
//               middle), fading at its rim, towards the floor, and through
//               slow-moving procedural noise so the haze has body.
//   the motes   a few hundred specks, one instanced draw: every speck's path
//               is worked out on the GPU from its seed and the time, so they
//               cost the CPU nothing at all. Each glints only while inside
//               the cone, as dust does.

const SHAFT_VERT = /* glsl */`
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vH;
  uniform float height;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vH = position.y / height + 0.5;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const SHAFT_FRAG = /* glsl */`
  uniform vec3 color; uniform float strength; uniform float time;
  varying vec3 vWorld; varying vec3 vNormal; varying float vH;
  ${NOISE_GLSL}
  void main() {
    vec3 v = normalize(cameraPosition - vWorld);
    float through = pow(abs(dot(normalize(vNormal), v)), 1.6);
    float fall = smoothstep(0.0, 0.45, vH) * (0.55 + 0.45 * vH);
    vec2 q = vec2(vWorld.x * 0.9 + vWorld.z * 0.4, vWorld.y * 0.7 - time * 0.05);
    float haze = 0.65 + 0.35 * (n2(q) * 0.65 + n2(q * 2.7 + 5.3) * 0.35);
    // Only the cone's inner face is drawn (one layer of it over any pixel),
    // so it counts for both.
    gl_FragColor = vec4(color * strength * 2.0 * through * fall * haze, 1.0);
  }`;

const MOTE_VERT = /* glsl */`
  attribute vec4 seed;
  uniform float time; uniform float topY; uniform float floorY; uniform float rTop; uniform float rBottom;
  uniform vec3 apex; uniform float size;
  varying float vGlint; varying vec2 vUv;
  void main() {
    float h = topY - floorY;
    // Each speck drifts down slowly and sways, and comes round again.
    float y = mod(seed.y * h - time * (0.025 + seed.w * 0.03), h);
    float a = seed.x * 6.2831 + time * (0.05 + seed.z * 0.08);
    float rr = sqrt(seed.z) * 1.15;
    float t = 1.0 - y / h;
    float coneR = mix(rTop, rBottom, t);
    vec3 p = vec3(apex.x + cos(a) * coneR * rr, floorY + y, apex.z + sin(a) * coneR * rr);
    p.x += sin(time * 0.3 + seed.w * 20.0) * 0.08;
    float inside = 1.0 - smoothstep(0.75, 1.1, rr);
    float tw = 0.5 + 0.5 * sin(time * (1.5 + seed.w * 2.5) + seed.x * 40.0);
    vGlint = inside * (0.35 + 0.65 * tw) * smoothstep(0.0, 0.25, y / h) * smoothstep(1.0, 0.85, y / h);
    vUv = position.xy + 0.5;
    vec4 mv = viewMatrix * vec4(p, 1.0);
    mv.xy += position.xy * size * (0.6 + seed.w * 0.8);
    gl_Position = projectionMatrix * mv;
  }`;
const MOTE_FRAG = /* glsl */`
  uniform vec3 color; uniform float strength;
  varying float vGlint; varying vec2 vUv;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    float core = exp(-d * d * 5.0);
    if (core < 0.01) discard;
    gl_FragColor = vec4(color * core * vGlint * strength, 1.0);
  }`;

/**
 * The shaft and the motes under a spot light at (x, topY, z) shining down
 * with cone half-angle `angle`. Returns a Group with userData.update(t),
 * userData.setLight(color, topY), userData.setStrength(k).
 */
export function createAtmosphere({ x = 0, z = -0.4, topY, floorY, angle = 0.78, motes = 220, color = 0xffe7c8 }) {
  const group = new THREE.Group();
  group.name = 'atmosphere';
  const spread = Math.tan(angle) * 0.62;
  const h = topY - floorY;
  const rTop = 0.55, rBottom = rTop + spread * h;

  const shaftMat = new THREE.ShaderMaterial({
    vertexShader: SHAFT_VERT, fragmentShader: SHAFT_FRAG,
    uniforms: { color: { value: new THREE.Color(color) }, strength: { value: 0.05 }, time: { value: 0 }, height: { value: h } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide, toneMapped: false, fog: false,
  });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, 64, 1, true), shaftMat);
  shaft.position.set(x, floorY + h / 2, z);
  shaft.renderOrder = 5;
  group.add(shaft);

  const geo = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  const seeds = new Float32Array(motes * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = motes;
  const moteMat = new THREE.ShaderMaterial({
    vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG,
    uniforms: {
      time: { value: 0 }, topY: { value: topY - 0.4 }, floorY: { value: floorY + 0.7 }, rTop: { value: rTop }, rBottom: { value: rBottom },
      apex: { value: new THREE.Vector3(x, topY, z) }, size: { value: 0.012 }, color: { value: new THREE.Color(color) }, strength: { value: 1.6 },
    },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
  });
  const dust = new THREE.Mesh(geo, moteMat);
  dust.frustumCulled = false;
  dust.renderOrder = 6;
  group.add(dust);

  group.userData.update = (t) => { shaftMat.uniforms.time.value = t; moteMat.uniforms.time.value = t; };
  group.userData.setLight = (c, top) => {
    shaftMat.uniforms.color.value.setHex(c);
    moteMat.uniforms.color.value.setHex(c);
    const nh = top - floorY;
    const nb = rTop + spread * nh;
    shaft.geometry.dispose();
    shaft.geometry = new THREE.CylinderGeometry(rTop, nb, nh, 64, 1, true);
    shaft.position.y = floorY + nh / 2;
    shaftMat.uniforms.height.value = nh;
    moteMat.uniforms.topY.value = top - 0.4;
    moteMat.uniforms.rBottom.value = nb;
    moteMat.uniforms.apex.value.y = top;
  };
  group.userData.setStrength = (k) => {
    shaftMat.uniforms.strength.value = 0.05 * k;
    moteMat.uniforms.strength.value = 1.6 * k;
    group.visible = k > 0;
  };
  return group;
}
