/**
 * The valley's water: a river and its brooks, still lakes on the terraces,
 * and the falls that pour off the highest columns.
 *
 * Rivers and lakes are real surfaces rather than one world-sized plane. Each
 * vertex carries the depth of water beneath it, baked at build time from the
 * same terrain function the physics uses. That one attribute does a lot of
 * work: it darkens the deep channels, draws a foam line along every shore,
 * and fades the sheet out exactly where the bed rises above the surface, so
 * no shoreline ever has to be cut by hand.
 */

import * as THREE from 'three';
import { getTextures } from './textures.js';
import { WATERWAYS } from './worldgen.js';

const WATER_VERT = /* glsl */ `
attribute float depth;
varying float vDepth;
varying vec3 vWorld;
void main() {
  vDepth = depth;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_FRAG = /* glsl */ `
precision highp float;
varying float vDepth;
varying vec3 vWorld;

uniform float uTime;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uSky;
uniform vec3 uSunDir;
uniform vec3 uCamera;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uFlow;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453123); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main() {
  vec2 p = vWorld.xz;
  float t = uTime;

  // Two ripple fields drifting against each other; moving water runs faster.
  float r1 = vnoise(p * 0.24 + vec2(t * 0.30 * uFlow, t * 0.10 * uFlow));
  float r2 = vnoise(p * 0.55 - vec2(t * 0.17 * uFlow, t * 0.38 * uFlow));
  float r3 = vnoise(p * 1.4 + vec2(t * 0.5 * uFlow, -t * 0.3 * uFlow));
  float ripple = (r1 - 0.5) * 0.6 + (r2 - 0.5) * 0.28 + (r3 - 0.5) * 0.12;

  float d = max(vDepth, 0.0);
  // Beer's law, roughly: colour saturates toward the deep tone with depth.
  float deepness = 1.0 - exp(-d * 0.5);

  vec3 n = normalize(vec3(ripple * 1.5, 1.0, ripple * 1.1));
  vec3 viewDir = normalize(uCamera - vWorld);
  float fres = pow(1.0 - clamp(dot(n, viewDir), 0.0, 1.0), 3.0);

  vec3 col = mix(uShallow, uDeep, deepness);
  col = mix(col, uSky, clamp(fres * 0.6 + 0.04, 0.0, 0.7));

  vec3 h = normalize(uSunDir + viewDir);
  col += vec3(1.0, 0.96, 0.86) * pow(max(dot(n, h), 0.0), 160.0) * 1.7;

  // Foam where the water runs out onto the shore, and where ripples pinch.
  float shore = 1.0 - smoothstep(0.0, 0.7, d);
  float churn = smoothstep(0.26, 0.42, abs(ripple));
  float foam = max(shore * (0.55 + 0.45 * vnoise(p * 2.2 + t * 0.6)), churn * 0.3);
  col = mix(col, vec3(0.90, 0.95, 0.95), clamp(foam, 0.0, 1.0) * 0.6);

  float alpha = clamp(0.3 + deepness * 0.6 + fres * 0.25 + foam * 0.2, 0.0, 0.95);
  // Vanish exactly where the bed rises above the surface.
  alpha *= smoothstep(-0.04, 0.3, vDepth);
  if (alpha < 0.01) discard;

  float dist = length(uCamera - vWorld);
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

  gl_FragColor = vec4(col, alpha);
}
`;

function makeWaterMaterial(sky, flow) {
  const uniforms = {
    uTime: { value: 0 },
    uShallow: { value: new THREE.Color(0x6aa89a) },
    uDeep: { value: new THREE.Color(0x0f3038) },
    uSky: { value: new THREE.Color(0x9ab8cc) },
    uSunDir: { value: sky.sunDir.clone() },
    uCamera: { value: new THREE.Vector3() },
    uFogColor: { value: new THREE.Color(0xc6d4d7) },
    uFogDensity: { value: 0.00085 },
    uFlow: { value: flow },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  return { mat, uniforms };
}

/** A ribbon of water following a waterway's centre line. */
function buildWaterway(world, w) {
  const level = world.config.waterLevel;
  const ALONG = 7;
  const ACROSS = 14;
  const halfSpan = w.halfWidth * 1.9;

  const steps = Math.max(2, Math.floor((w.to - w.from) / ALONG));
  const cols = ACROSS + 1;
  const positions = new Float32Array((steps + 1) * cols * 3);
  const depths = new Float32Array((steps + 1) * cols);
  const indices = [];

  for (let i = 0; i <= steps; i++) {
    const s = w.from + ((w.to - w.from) * i) / steps;
    const centre = w.fn(s);
    for (let j = 0; j <= ACROSS; j++) {
      const off = (j / ACROSS - 0.5) * 2 * halfSpan;
      const x = w.axis === 'z' ? centre + off : s;
      const z = w.axis === 'z' ? s : centre + off;
      const idx = i * cols + j;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = level;
      positions[idx * 3 + 2] = z;
      depths[idx] = level - world.terrainHeight(x, z);
    }
  }

  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < ACROSS; j++) {
      const a = i * cols + j;
      indices.push(a, a + cols, a + cols + 1, a, a + cols + 1, a + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('depth', new THREE.BufferAttribute(depths, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/** A lake surface, tessellated enough to carry its depth gradient. */
function buildLakeSurface(world, lake) {
  const RINGS = 16;
  const SEG = 48;
  const positions = new Float32Array((RINGS + 1) * SEG * 3 + 3);
  const depths = new Float32Array((RINGS + 1) * SEG + 1);
  const indices = [];

  // Centre vertex.
  positions[0] = lake.x;
  positions[1] = lake.level;
  positions[2] = lake.z;
  depths[0] = lake.level - world.terrainHeight(lake.x, lake.z);

  for (let r = 0; r <= RINGS; r++) {
    // Push the outermost ring past the shore; the depth fade trims it.
    const rad = (lake.radius * 1.08 * (r + 1)) / (RINGS + 1);
    for (let s = 0; s < SEG; s++) {
      const a = (s / SEG) * Math.PI * 2;
      const x = lake.x + Math.cos(a) * rad;
      const z = lake.z + Math.sin(a) * rad;
      const idx = 1 + r * SEG + s;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = lake.level;
      positions[idx * 3 + 2] = z;
      depths[idx] = lake.level - world.terrainHeight(x, z);
    }
  }

  for (let s = 0; s < SEG; s++) {
    indices.push(0, 1 + s, 1 + ((s + 1) % SEG));
  }
  for (let r = 0; r < RINGS; r++) {
    for (let s = 0; s < SEG; s++) {
      const a = 1 + r * SEG + s;
      const b = 1 + r * SEG + ((s + 1) % SEG);
      const c = a + SEG;
      const d = b + SEG;
      indices.push(a, c, d, a, d, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('depth', new THREE.BufferAttribute(depths, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

export function buildWater(world, sky) {
  const group = new THREE.Group();
  group.name = 'water';

  const river = makeWaterMaterial(sky, 1.0);
  const still = makeWaterMaterial(sky, 0.28);
  still.uniforms.uShallow.value.setHex(0x5d9c92);
  still.uniforms.uDeep.value.setHex(0x0d2b34);

  let triangleCount = 0;
  for (const w of WATERWAYS) {
    const geo = buildWaterway(world, w);
    const mesh = new THREE.Mesh(geo, river.mat);
    mesh.name = `water-${w.name}`;
    mesh.renderOrder = 5;
    group.add(mesh);
    triangleCount += geo.index.count / 3;
  }

  for (const lake of world.lakes) {
    const geo = buildLakeSurface(world, lake);
    const mesh = new THREE.Mesh(geo, still.mat);
    mesh.name = `lake-${lake.name}`;
    mesh.renderOrder = 5;
    group.add(mesh);
    triangleCount += geo.index.count / 3;
  }

  // --- waterfalls off the tallest columns ---------------------------
  const tex = getTextures();
  const falls = [];
  const tall = world.pillars
    .slice()
    .sort((a, b) => b.height - a.height)
    .slice(0, 8);

  const fallMat = new THREE.MeshBasicMaterial({
    map: tex.waterfall,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: true,
    color: new THREE.Color(0xeef8fa),
  });
  fallMat.map.repeat.set(1, 8);

  /**
   * A curtain of water that follows the rock face.
   *
   * A flat plane will not do: these columns are markedly wider at the foot
   * than at the summit, so a plane hung at the summit radius is swallowed by
   * the rock for most of its drop. Each vertex takes the column's own radius
   * at its own bearing and height instead.
   */
  function buildFallGeometry(p, theta, tTop, tBottom, width) {
    const ROWS = 26;
    // The curtain spans roughly twenty degrees of arc, and the rock's fluting
    // varies over about that same angle, so a two-facet strip cannot follow
    // it. Nine columns resolve the bumps and still cost only a few hundred
    // triangles per fall.
    const COLS = 9;
    const n = (ROWS + 1) * COLS;
    const positions = new Float32Array(n * 3);
    const uvs = new Float32Array(n * 2);
    const indices = new Uint16Array(ROWS * (COLS - 1) * 6);

    for (let j = 0; j <= ROWS; j++) {
      const f = j / ROWS;
      const t = tTop + (tBottom - tTop) * f;
      const y = p.baseY + t * p.height;
      const rCentre = world.pillarRadius(p, theta, t);
      const half = (width * (0.72 + 0.45 * f)) / 2 / Math.max(rCentre, 1);

      for (let c = 0; c < COLS; c++) {
        const u = c / (COLS - 1);
        const a = theta + (u * 2 - 1) * half;
        const r = world.pillarRadius(p, a, t) + 0.7;
        const idx = j * COLS + c;
        positions[idx * 3] = p.x + Math.cos(a) * r;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = p.z + Math.sin(a) * r;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = f;
      }
    }

    let k = 0;
    for (let j = 0; j < ROWS; j++) {
      for (let c = 0; c < COLS - 1; c++) {
        const a = j * COLS + c;
        const b = a + 1;
        const d = a + COLS;
        const e = d + 1;
        indices[k++] = a;
        indices[k++] = b;
        indices[k++] = e;
        indices[k++] = a;
        indices[k++] = e;
        indices[k++] = d;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  for (const p of tall) {
    const theta = (p.phaseA % (Math.PI * 2)) + 0.6;
    const tTop = 0.985;
    const rTop = world.pillarRadius(p, theta, tTop);
    const groundY = world.terrainHeight(p.x + Math.cos(theta) * rTop, p.z + Math.sin(theta) * rTop);
    const tBottom = Math.max(0, Math.min(tTop, (groundY - p.baseY) / p.height));
    const drop = (tTop - tBottom) * p.height;
    if (drop < 70) continue;

    const width = Math.min(13, Math.max(5, p.radius * 0.55));
    const mesh = new THREE.Mesh(buildFallGeometry(p, theta, tTop, tBottom, width), fallMat);
    mesh.name = 'waterfall';
    mesh.renderOrder = 4;
    group.add(mesh);

    const veil = new THREE.Mesh(buildFallGeometry(p, theta, tTop, tBottom, width * 1.9), fallMat);
    veil.name = 'waterfall-veil';
    veil.renderOrder = 3;
    group.add(veil);

    falls.push({
      mesh,
      pillar: p,
      theta,
      x: p.x + Math.cos(theta) * rTop,
      y: groundY,
      z: p.z + Math.sin(theta) * rTop,
      width,
      drop,
      topY: p.baseY + tTop * p.height,
    });
  }

  return {
    group,
    falls,
    triangleCount,
    materials: [river.mat, still.mat, fallMat],
    update(dt, camera) {
      river.uniforms.uTime.value += dt;
      still.uniforms.uTime.value += dt;
      river.uniforms.uCamera.value.copy(camera.position);
      still.uniforms.uCamera.value.copy(camera.position);
      fallMat.map.offset.y -= dt * 0.75;
    },
  };
}
