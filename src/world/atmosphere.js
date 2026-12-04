/**
 * The sea of mist between the columns, drifting spirit motes, petals on the
 * wind, and the cranes that wheel over the valley.
 *
 * Motes and petals are GPU-resident: a static buffer is wrapped around the
 * player in the vertex shader, so an endless field costs nothing per frame.
 */

import * as THREE from 'three';
import { getTextures } from './textures.js';
import { lerp } from './noise.js';

/* ------------------------------------------------------------------ *
 * Sea of mist
 * ------------------------------------------------------------------ */

export function buildMist(world, quality = 'medium') {
  const tex = getTextures();
  const group = new THREE.Group();
  group.name = 'mist';

  // Kept deliberately sparse and faint: these stack multiplicatively when you
  // are between them, and three dense decks turn the valley into milk.
  // Six thin decks rather than three thick ones. A flat plane seen from the
  // side cuts a hard horizontal line across every column it crosses; spacing
  // several fainter layers closely together turns that step into a gradient.
  const layers = [
    { y: 20, opacity: 0.24, repeat: 11, speed: 0.0016, tint: 0xeff5f5 },
    { y: 44, opacity: 0.21, repeat: 9, speed: -0.0021, tint: 0xeef4f6 },
    { y: 72, opacity: 0.18, repeat: 7.5, speed: 0.0013, tint: 0xeff4f4 },
    { y: 106, opacity: 0.15, repeat: 6, speed: -0.0011, tint: 0xf4f2ee },
    { y: 150, opacity: 0.11, repeat: 5, speed: 0.0009, tint: 0xf8f4f0 },
    { y: 210, opacity: 0.08, repeat: 4.2, speed: -0.0007, tint: 0xfbf6f2 },
  ];
  // One size for all of them, far enough out that fog swallows the rim long
  // before the geometry ends.
  const MIST_SIZE = 6400;

  const used = quality === 'low' ? layers.filter((_, i) => i % 2 === 0) : layers;

  const planes = [];

  used.forEach((L, i) => {
    const map = (i % 2 === 0 ? tex.mistA : tex.mistB).clone();
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(L.repeat, L.repeat);
    map.needsUpdate = true;

    const geo = new THREE.PlaneGeometry(MIST_SIZE, MIST_SIZE, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map,
      transparent: true,
      opacity: L.opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      color: new THREE.Color(L.tint),
      fog: true,
      blending: THREE.NormalBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = L.y;
    mesh.renderOrder = 10 + i;
    mesh.frustumCulled = false;
    mesh.name = `mist-${i}`;
    group.add(mesh);
    planes.push({ mesh, map, speed: L.speed, baseOpacity: L.opacity, y: L.y });
  });

  return {
    group,
    planes,
    update(dt, camera) {
      for (const p of planes) {
        p.map.offset.x += p.speed * dt * 60;
        p.map.offset.y += p.speed * 0.6 * dt * 60;
        p.mesh.position.x = camera.position.x;
        p.mesh.position.z = camera.position.z;
        // Thin the layer you are standing in, so it never fogs the camera out,
        // and thin it again from high above so the valley stays readable when
        // you are up among the islands looking down.
        const d = camera.position.y - p.y;
        const inside = THREE.MathUtils.smoothstep(Math.abs(d), 3, 36);
        const fromAbove = 1 - THREE.MathUtils.smoothstep(d, 70, 340) * 0.62;
        p.mesh.material.opacity = p.baseOpacity * inside * fromAbove;
      }
    },
  };
}

/* ------------------------------------------------------------------ *
 * Drifting particles
 * ------------------------------------------------------------------ */

const PARTICLE_VERT = /* glsl */ `
attribute vec3 seed;
attribute float scale;
uniform float uTime;
uniform vec3 uCenter;
uniform float uRange;
uniform float uSize;
uniform float uRise;
uniform float uSwirl;
uniform float uAltLo;
uniform float uAltHi;
varying float vFade;
varying float vSeed;

void main() {
  vec3 p = position;
  float tp = uTime;
  p.x += sin(tp * 0.23 + seed.x * 31.4) * uSwirl;
  p.z += cos(tp * 0.19 + seed.z * 27.1) * uSwirl;
  p.y += sin(tp * 0.31 + seed.y * 19.7) * (uSwirl * 0.4) + tp * uRise * (0.4 + seed.z);

  // Wrap the field into a box that travels with the player.
  vec3 rel = p - uCenter;
  rel = mod(rel + uRange * 0.5, uRange) - uRange * 0.5;
  vec3 world = uCenter + rel;

  vec4 mv = modelViewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mv;

  float dist = -mv.z;
  // Clamp, or a mote drifting past the lens fills the screen.
  gl_PointSize = clamp(uSize * scale * (260.0 / max(dist, 1.0)), 1.0, 34.0);
  // Fade at both ends of the box so nothing pops in or out, and fade out
  // anything close enough to read as a blob rather than a speck.
  float edge = 1.0 - smoothstep(uRange * 0.26, uRange * 0.5, length(rel));
  float near = smoothstep(1.5, 9.0, dist);
  // Each field lives in its own altitude band: petals near the forest floor,
  // sparkles up among the islands.
  float band = smoothstep(uAltLo - 60.0, uAltLo, world.y) *
               (1.0 - smoothstep(uAltHi, uAltHi + 140.0, world.y));
  vFade = edge * near * band * (1.0 - smoothstep(10.0, 200.0, dist) * 0.55);
  vSeed = seed.x;
}
`;

const PARTICLE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uOpacity;
varying float vFade;
varying float vSeed;

void main() {
  vec4 t = texture2D(uMap, gl_PointCoord);
  if (t.a < 0.01) discard;
  vec3 col = mix(uColorA, uColorB, fract(vSeed * 7.31));
  gl_FragColor = vec4(col * t.rgb, t.a * vFade * uOpacity);
}
`;

function makeParticleField({
  count,
  range,
  map,
  colorA,
  colorB,
  size,
  opacity,
  rise,
  swirl,
  blending,
  seedBase,
  altLo = -400,
  altHi = 4000,
}) {
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  let s = seedBase >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rnd() - 0.5) * range;
    positions[i * 3 + 1] = (rnd() - 0.5) * range;
    positions[i * 3 + 2] = (rnd() - 0.5) * range;
    seeds[i * 3] = rnd();
    seeds[i * 3 + 1] = rnd();
    seeds[i * 3 + 2] = rnd();
    scales[i] = lerp(0.5, 1.8, rnd() * rnd());
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seeds, 3));
  geo.setAttribute('scale', new THREE.BufferAttribute(scales, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e8);

  const uniforms = {
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector3() },
    uRange: { value: range },
    uSize: { value: size },
    uRise: { value: rise },
    uSwirl: { value: swirl },
    uMap: { value: map },
    uColorA: { value: new THREE.Color(colorA) },
    uColorB: { value: new THREE.Color(colorB) },
    uOpacity: { value: opacity },
    uAltLo: { value: altLo },
    uAltHi: { value: altHi },
  };

  const mat = new THREE.ShaderMaterial({
    vertexShader: PARTICLE_VERT,
    fragmentShader: PARTICLE_FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending,
    fog: false,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, uniforms };
}

export function buildParticles(quality = 'medium') {
  const tex = getTextures();
  const group = new THREE.Group();
  group.name = 'particles';
  const mul = quality === 'low' ? 0.4 : quality === 'high' ? 1.6 : 1;

  // Spirit motes: warm sparks that rise slowly through the forest.
  const motes = makeParticleField({
    count: Math.round(1100 * mul),
    range: 230,
    map: tex.glow,
    colorA: 0xfff0c8,
    colorB: 0x9fe8ff,
    size: 3.6,
    opacity: 0.42,
    rise: 0.7,
    swirl: 2.6,
    blending: THREE.AdditiveBlending,
    seedBase: 4242,
    altLo: -200,
    altHi: 230,
  });
  motes.points.name = 'motes';
  group.add(motes.points);

  // Petals: larger, cooler, drifting downward.
  const petals = makeParticleField({
    count: Math.round(170 * mul),
    range: 150,
    map: tex.petal,
    colorA: 0xffd9e8,
    colorB: 0xfff4f8,
    size: 5,
    opacity: 0.26,
    rise: -0.55,
    swirl: 4.5,
    blending: THREE.NormalBlending,
    seedBase: 909,
    altLo: -200,
    altHi: 150,
  });
  petals.points.name = 'petals';
  group.add(petals.points);

  // High-altitude sparkles, visible only when you fly up among the islands.
  const high = makeParticleField({
    count: Math.round(500 * mul),
    range: 460,
    map: tex.glow,
    colorA: 0xdff2ff,
    colorB: 0xfffbe8,
    size: 3.6,
    opacity: 0.5,
    rise: 0.25,
    swirl: 6,
    blending: THREE.AdditiveBlending,
    seedBase: 777,
    altLo: 150,
    altHi: 900,
  });
  high.points.name = 'high-motes';
  group.add(high.points);

  const fields = [motes, petals, high];

  return {
    group,
    update(dt, camera) {
      for (const f of fields) {
        f.uniforms.uTime.value += dt;
        f.uniforms.uCenter.value.copy(camera.position);
      }
    },
  };
}

/* ------------------------------------------------------------------ *
 * Spore sparkles
 * ------------------------------------------------------------------ */

const SPARK_VERT = /* glsl */ `
attribute vec3 tint;
attribute float phase;
attribute float scale;
uniform float uTime;
uniform float uSize;
varying vec3 vTint;
varying float vFade;

void main() {
  vec3 p = position;
  // Drift lazily upward and around, as spores do over a damp forest floor.
  float t = uTime + phase * 12.0;
  p.x += sin(t * 0.7) * 0.35;
  p.z += cos(t * 0.53) * 0.35;
  p.y += 0.5 + 0.45 * sin(t * 0.41);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  gl_PointSize = clamp(uSize * scale * (120.0 / max(dist, 1.0)), 1.0, 22.0);

  // Twinkle, then fade out well before the fog would have to.
  float twinkle = 0.45 + 0.55 * pow(max(0.0, sin(t * 1.9 + phase * 6.283)), 2.0);
  vFade = twinkle * (1.0 - smoothstep(55.0, 115.0, dist)) * smoothstep(1.5, 7.0, dist);
  vTint = tint;
}
`;

const SPARK_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
varying vec3 vTint;
varying float vFade;
void main() {
  vec4 t = texture2D(uMap, gl_PointCoord);
  if (t.a < 0.02 || vFade < 0.01) discard;
  gl_FragColor = vec4(vTint * t.rgb, t.a * vFade);
}
`;

/**
 * Motes of light hanging over the luminous fungi.
 *
 * Positions are fixed in the world and come straight from where the
 * mushrooms were placed, so the glow belongs to the plants rather than
 * following the camera around.
 */
export function buildSparkles(seeds, fungiColors, quality = 'medium') {
  const take = quality === 'low' ? 0.45 : quality === 'high' ? 1 : 0.75;
  const n = Math.max(1, Math.floor(seeds.length * take));
  const positions = new Float32Array(n * 3);
  const tints = new Float32Array(n * 3);
  const phases = new Float32Array(n);
  const scales = new Float32Array(n);
  const col = new THREE.Color();

  let s = 20250601;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  for (let i = 0; i < n; i++) {
    const seed = seeds[(i * 7919) % seeds.length];
    positions[i * 3] = seed.x + (rnd() - 0.5) * seed.s * 2.2;
    positions[i * 3 + 1] = seed.y + rnd() * seed.s * 1.6;
    positions[i * 3 + 2] = seed.z + (rnd() - 0.5) * seed.s * 2.2;
    col.setHex(fungiColors[seed.kind % fungiColors.length].cap);
    tints[i * 3] = col.r;
    tints[i * 3 + 1] = col.g;
    tints[i * 3 + 2] = col.b;
    phases[i] = rnd();
    scales[i] = lerp(0.6, 1.6, rnd() * rnd());
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('tint', new THREE.BufferAttribute(tints, 3));
  geo.setAttribute('phase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('scale', new THREE.BufferAttribute(scales, 1));
  geo.computeBoundingSphere();

  const uniforms = {
    uTime: { value: 0 },
    uSize: { value: 11 },
    uMap: { value: getTextures().glow },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader: SPARK_VERT,
    fragmentShader: SPARK_FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });

  const points = new THREE.Points(geo, mat);
  points.name = 'sparkles';
  points.frustumCulled = true;

  return {
    points,
    count: n,
    update(dt) {
      uniforms.uTime.value += dt;
    },
  };
}
