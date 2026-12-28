import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { NOISE_GLSL } from './procedural.js';
import { FLOOR_Y } from './scale.js';

// A polished floor's reflection: the room drawn a second time from below the
// floor (three.js's Reflector), at half the screen's resolution, and laid
// over the floor's own colour as stone or lacquered wood shows it —
// faint looking straight down, strong at a glancing angle (Fresnel), and
// never a mirror: a procedural polish, noise across the floor, varies how
// sharp it is from patch to patch and ripples it a hair, as real polish
// does. Only rooms with hard floors have one (theme.gloss), and only where
// the device can draw the room twice (post.js's tier).

const Shader = {
  name: 'PolishedFloor',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    gloss: { value: 0.3 },
    texel: { value: new THREE.Vector2(1 / 512, 1 / 512) },
  },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorld;
    #include <common>
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 w = modelMatrix * vec4(position, 1.0);
      vWorld = w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: /* glsl */`
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    uniform float gloss;
    uniform vec2 texel;
    varying vec4 vUv;
    varying vec3 vWorld;
    ${NOISE_GLSL}
    void main() {
      vec2 xz = vWorld.xz;
      float polish = fbm2(xz * 0.55);
      float fine = fbm2(xz * 6.0);
      vec2 uv = vUv.xy / vUv.w;
      uv += (vec2(fbm2(xz * 1.3), fbm2(xz * 1.3 + 9.1)) - 0.5) * 0.0016;
      // Duller patches spread their reflection wider.
      float r = mix(0.6, 2.0, smoothstep(0.35, 0.75, polish));
      vec3 c = texture2D(tDiffuse, uv).rgb * 0.4;
      c += texture2D(tDiffuse, uv + texel * vec2(r, r)).rgb * 0.15;
      c += texture2D(tDiffuse, uv + texel * vec2(-r, r)).rgb * 0.15;
      c += texture2D(tDiffuse, uv + texel * vec2(r, -r)).rgb * 0.15;
      c += texture2D(tDiffuse, uv + texel * vec2(-r, -r)).rgb * 0.15;
      vec3 v = normalize(cameraPosition - vWorld);
      float glance = pow(1.0 - clamp(v.y, 0.0, 1.0), 2.5);
      float a = gloss * (0.4 + 0.6 * glance) * mix(0.7, 1.0, polish) * mix(0.9, 1.0, fine);
      gl_FragColor = vec4(c * color, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

/**
 * Lays a reflection over a room's floor: `radius` for a round floor, else
 * `size` square. Returns the Reflector, with setSize(w, h) for the render
 * size and dispose().
 */
export function createReflectiveFloor({ size, radius, gloss, tint = 0xffffff }) {
  const geo = radius ? new THREE.CircleGeometry(radius, 96) : new THREE.PlaneGeometry(size, size);
  const r = new Reflector(geo, { textureWidth: 512, textureHeight: 512, clipBias: 0.003, multisample: 0, shader: Shader, color: new THREE.Color(tint) });
  r.material.transparent = true;
  r.material.depthWrite = false;
  r.material.uniforms.gloss.value = gloss;
  r.rotation.x = -Math.PI / 2;
  // Just over the floor, and under the rugs (which sit 6 mm up).
  r.position.y = FLOOR_Y + 0.004;
  r.renderOrder = -1;
  r.userData.reflector = true;
  r.userData.setSize = (w, h) => {
    const rt = r.getRenderTarget();
    const tw = Math.max(64, Math.round(w * 0.5)), th = Math.max(64, Math.round(h * 0.5));
    if (rt.width !== tw || rt.height !== th) rt.setSize(tw, th);
    r.material.uniforms.texel.value.set(1 / tw, 1 / th);
  };
  return r;
}
