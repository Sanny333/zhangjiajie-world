/**
 * Builds the valley floor as a single vertex-coloured mesh.
 *
 * Heights come straight from world.terrainHeight, the same function the
 * physics uses, so the ground you see is the ground you walk on.
 */

import * as THREE from 'three';
import { clamp, smoothstep, fbm } from './noise.js';
import { getTextures } from './textures.js';
import { TRAIL_REACH } from './trails.js';
import { createBiome } from './scatter.js';

/**
 * Ground colours.
 *
 * These look lighter than you might expect because they are authored in sRGB
 * and used as linear albedo: a handsome dark forest green like #27401e is
 * barely 0.05 in linear light, which lands somewhere near black once the
 * valley floor is in shade.
 */
const C = {
  moss: new THREE.Color(0x5e8146),
  forest: new THREE.Color(0x425f2e),
  rock: new THREE.Color(0x9a9486),
  darkRock: new THREE.Color(0x6e685d),
  sand: new THREE.Color(0xb6a989),
  alpine: new THREE.Color(0x8e9186),
  jade: new THREE.Color(0x5d8d67),
  litter: new THREE.Color(0x836c49),
  meadow: new THREE.Color(0x8da952),
};

/**
 * The valley floor.
 *
 * Built as a grid of chunks rather than one sheet: a single mesh spanning
 * three and a half kilometres can never be frustum culled, so every triangle
 * is submitted no matter which way you look. Chunks share one material, and
 * neighbouring chunks sample the same height function at their shared edge,
 * so the seams are exact and need no skirts.
 */
export function buildTerrain(world, trails, { size = 3600, segments = 576, chunks = 8 } = {}) {
  const biome = createBiome(world);
  const group = new THREE.Group();
  group.name = 'terrain';
  const perChunk = Math.round(segments / chunks);
  const chunkSize = size / chunks;

  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    map: getTextures().ground,
    fog: true,
  });
  applyGroundDetail(material, trails, world);

  let triangleCount = 0;
  for (let cz = 0; cz < chunks; cz++) {
    for (let cx = 0; cx < chunks; cx++) {
      const originX = -size / 2 + cx * chunkSize;
      const originZ = -size / 2 + cz * chunkSize;
      const geo = buildChunk(world, biome, originX, originZ, chunkSize, perChunk);
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = `terrain-${cx}-${cz}`;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
      triangleCount += geo.index.count / 3;
    }
  }

  return { mesh: group, group, material, triangleCount, chunkCount: chunks * chunks };
}

function buildChunk(world, biome, originX, originZ, size, segments) {
  const step = size / segments;
  const n = segments + 1;
  const count = n * n;

  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const heights = new Float32Array(count);

  // One tile of the detail texture every DETAIL_TILE metres.
  const DETAIL_TILE = 11;

  const { terrainHeight } = world;
  const nVar = world.noise.detail;

  // Pass 1 — heights. Chunks overlap by one row of vertices on each shared
  // edge and evaluate the same function there, so the seams line up exactly.
  for (let j = 0; j < n; j++) {
    const z = originZ + j * step;
    for (let i = 0; i < n; i++) {
      const x = originX + i * step;
      heights[j * n + i] = terrainHeight(x, z);
    }
  }

  const tmp = new THREE.Color();
  const e = step;

  // Pass 2 — positions, normals from the grid itself, and geology colours.
  for (let j = 0; j < n; j++) {
    const z = originZ + j * step;
    for (let i = 0; i < n; i++) {
      const idx = j * n + i;
      const x = originX + i * step;
      const y = heights[idx];

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = x / DETAIL_TILE;
      uvs[idx * 2 + 1] = z / DETAIL_TILE;

      const hL = heights[j * n + Math.max(0, i - 1)];
      const hR = heights[j * n + Math.min(n - 1, i + 1)];
      const hD = heights[Math.max(0, j - 1) * n + i];
      const hU = heights[Math.min(n - 1, j + 1) * n + i];
      const dx = (hR - hL) / (2 * e);
      const dz = (hU - hD) / (2 * e);
      const len = Math.hypot(dx, 1, dz);
      normals[idx * 3] = -dx / len;
      normals[idx * 3 + 1] = 1 / len;
      normals[idx * 3 + 2] = -dz / len;

      const slope = Math.hypot(dx, dz);

      // Curvature: hollows collect shadow and leaf litter, ridges catch light.
      const curv = y - (hL + hR + hD + hU) * 0.25;

      const variation = fbm(nVar, x * 0.0075, z * 0.0075, 3);
      const patch = fbm(nVar, x * 0.03 + 90, z * 0.03, 2);
      // Under a closed canopy the floor is leaf litter and bare root; out in
      // the open it is grass. Matching the ground to the forest overhead is
      // most of what stops a valley reading as one flat green sheet.
      const canopy = biome.forestDensity(x, z);

      tmp.copy(C.moss);
      tmp.lerp(C.forest, clamp(0.45 + variation * 0.7, 0, 1));
      tmp.lerp(C.jade, clamp(patch * 0.45 + 0.1, 0, 0.45));
      tmp.lerp(C.meadow, clamp((1 - canopy) * 0.75 + patch * 0.2, 0, 0.7));
      tmp.lerp(C.litter, clamp(canopy * 0.62 + variation * 0.12, 0, 0.62));

      // Steep ground sheds soil and shows bare quartzite. The threshold is
      // deliberately high: at six metres between vertices a merely rolling
      // hillside already measures a respectable gradient.
      tmp.lerp(C.rock, smoothstep(0.95, 2.1, slope) * 0.9);
      // The high rim turns to pale alpine stone.
      tmp.lerp(C.alpine, smoothstep(120, 235, y) * 0.8);
      // Pebble banks along the stream.
      tmp.lerp(C.sand, (1 - smoothstep(world.config.waterLevel - 1.0, world.config.waterLevel + 6.5, y)) * 0.9);
      // Riverbed below the water stays dark and wet.
      tmp.lerp(C.darkRock, (1 - smoothstep(-7, world.config.waterLevel - 1.5, y)) * 0.55);

      const shade = clamp(1 + curv * 0.055 + variation * 0.08, 0.68, 1.22);
      colors[idx * 3] = tmp.r * shade;
      colors[idx * 3 + 1] = tmp.g * shade;
      colors[idx * 3 + 2] = tmp.b * shade;
    }
  }

  // Indices.
  const indices = new Uint32Array(segments * segments * 6);
  let k = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();

  return geo;
}

/**
 * Two things the vertex colours cannot do on their own.
 *
 * First, a second sample of the detail texture at a much larger scale, which
 * breaks up the obvious repeat of an 11 m tile stretched over a valley.
 *
 * Second, the footpaths. These are far too narrow to carve into a mesh whose
 * vertices are six metres apart, so they are painted from the trail distance
 * field: bare earth along the centre line, trampled ground either side.
 */
function applyGroundDetail(material, trails, world) {
  const mask = makeTrailTexture(trails);
  const region = makeBiomeTexture(world);

  material.onBeforeCompile = (shader) => {
    // Keep a handle so the running game can inspect and tweak these.
    material.__shader = shader;
    shader.uniforms.uTrail = { value: mask.texture };
    shader.uniforms.uPath = { value: getTextures().path };
    shader.uniforms.uTrailOrigin = { value: mask.origin };
    shader.uniforms.uTrailSpan = { value: mask.span };
    shader.uniforms.uDirt = { value: new THREE.Color(0xc2a271) };
    shader.uniforms.uDirtDark = { value: new THREE.Color(0x8d7349) };
    // The stony lip where trodden ground meets the undergrowth.
    shader.uniforms.uEdge = { value: new THREE.Color(0xcfc2a0) };
    // Scales the whole path effect. Only ever anything but 1 in a test.
    shader.uniforms.uTrailStrength = { value: 1 };
    // Region field: red burnt, green bamboo litter, blue heath. Forest is
    // the absence of all three.
    shader.uniforms.uRegion = { value: region.texture };
    shader.uniforms.uRegionOrigin = { value: region.origin };
    shader.uniforms.uRegionSpan = { value: region.span };
    shader.uniforms.uBurnt = { value: new THREE.Color(0xd9c49a) };
    shader.uniforms.uBurntAsh = { value: new THREE.Color(0x6f6659) };
    shader.uniforms.uLitter = { value: new THREE.Color(0x8c9150) };
    shader.uniforms.uHeath = { value: new THREE.Color(0x9c9a63) };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGroundPos;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n  vGroundPos = (modelMatrix * vec4(position, 1.0)).xyz;'
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGroundPos;
        uniform sampler2D uTrail;
        uniform float uTrailOrigin;
        uniform float uTrailSpan;
        uniform sampler2D uPath;
        uniform vec3 uDirt;
        uniform vec3 uDirtDark;
        uniform vec3 uEdge;
        uniform float uTrailStrength;
        uniform sampler2D uRegion;
        uniform float uRegionOrigin;
        uniform float uRegionSpan;
        uniform vec3 uBurnt;
        uniform vec3 uBurntAsh;
        uniform vec3 uLitter;
        uniform vec3 uHeath;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          // Macro variation: the same texture again, far larger, to hide the
          // tiling of the close-up detail.
          vec3 macro = texture2D(map, vGroundPos.xz / 53.0).rgb;
          diffuseColor.rgb *= mix(vec3(1.0), macro * 1.22, 0.55);
          vec3 grit0 = texture2D(uPath, vGroundPos.xz * 0.22).rgb;

          // Region colour goes on before the paths, so a trail still reads
          // as a trail wherever it crosses.
          vec2 ruv = (vGroundPos.xz - uRegionOrigin) / uRegionSpan;
          vec3 reg = texture2D(uRegion, ruv).rgb;
          {
            // Remap each weight so the middle of a region commits fully to
            // its own ground and only the borders blend. Mixing by the raw
            // weight washes every region toward forest, because a weight of
            // 0.45 is enough to be the dominant claim but not enough to
            // look like anything.
            float wBurnt = smoothstep(0.22, 0.66, reg.r);
            float wLitter = smoothstep(0.24, 0.68, reg.g);
            float wHeath = smoothstep(0.26, 0.72, reg.b);

            // Burnt ground is dry sand streaked with ash: the one surface
            // here that should not read as soil at all.
            float ashy = smoothstep(0.35, 0.75, macro.g);
            vec3 burnt = mix(uBurnt, uBurntAsh, ashy * 0.72);
            burnt *= (grit0 * 0.6 + 0.78);
            diffuseColor.rgb = mix(diffuseColor.rgb, burnt, wBurnt);
            diffuseColor.rgb = mix(diffuseColor.rgb, uLitter * (macro.r * 0.5 + 0.78), wLitter * 0.85);
            diffuseColor.rgb = mix(diffuseColor.rgb, uHeath * (macro.b * 0.45 + 0.82), wHeath * 0.8);
          }

          vec2 tuv = (vGroundPos.xz - uTrailOrigin) / uTrailSpan;
          float prox = texture2D(uTrail, tuv).r;
          float dist = (1.0 - prox) * ${TRAIL_REACH.toFixed(1)};
          // Three bands, from the centre line outward: trodden earth, a stony
          // lip that separates the path from the forest, then undergrowth
          // recovering back into ordinary forest floor.
          // The bands are wide on purpose: the distance field is stored at
          // under two metres a texel, so anything narrower than that just
          // dissolves into the filtering.
          float core  = 1.0 - smoothstep(2.0, 2.9, dist);
          float lip   = 1.0 - smoothstep(3.6, 4.4, dist);
          float verge = 1.0 - smoothstep(4.4, 9.5, dist);

          // The path surface is its own material, sampled far tighter than
          // the forest floor so it reads as gravel rather than tinted grass.
          vec3 grit = texture2D(uPath, vGroundPos.xz * 0.28).rgb;
          vec3 coarse = texture2D(uPath, vGroundPos.xz * 0.045).rgb;
          vec3 dirt = mix(uDirtDark, uDirt, macro.r) * (grit * 0.85 + coarse * 0.55);
          vec3 edge = uEdge * (grit * 0.7 + 0.5);

          float s = uTrailStrength;
          diffuseColor.rgb = mix(diffuseColor.rgb, dirt * 0.8, max(0.0, verge - lip) * 0.55 * s);
          diffuseColor.rgb = mix(diffuseColor.rgb, edge, max(0.0, lip - core) * 0.92 * s);
          diffuseColor.rgb = mix(diffuseColor.rgb, dirt, core * s);
        }`
      );
  };
  material.customProgramCacheKey = () => 'ground-detail';
  // Kept so the visual checks can prove the injected code is actually live.
  material.userData.groundDetail = { mask, region };
  return material;
}

/**
 * The region field, uploaded as a texture.
 *
 * Coarse on purpose: the biome noise has features hundreds of metres wide,
 * so seven metres a texel already resolves it far better than it needs, and
 * the bilinear filter gives the borders their softness for free.
 */
function makeBiomeTexture(world, size = 512, origin = -1800, span = 3600) {
  const baked = world.biomes.bake(size, origin, span);
  const tex = new THREE.DataTexture(baked.data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return { texture: tex, origin, span };
}

/**
 * The trail distance field, uploaded as a texture.
 *
 * Expanded to RGBA rather than kept as a single red channel: single-channel
 * data textures need matching internal formats and row alignment to upload
 * correctly, and getting that subtly wrong fails silently — the sampler just
 * returns zero and the paths quietly never appear.
 */
function makeTrailTexture(trails) {
  const m = trails.mask;
  const rgba = new Uint8Array(m.size * m.size * 4);
  for (let i = 0; i < m.data.length; i++) {
    const v = m.data[i];
    const o = i * 4;
    rgba[o] = v;
    rgba[o + 1] = v;
    rgba[o + 2] = v;
    rgba[o + 3] = 255;
  }
  const tex = new THREE.DataTexture(rgba, m.size, m.size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  // No mip chain. Averaging a distance field flattens its peaks, and at the
  // grazing angles you see a path from — walking along it — the blurred mip
  // pulls the centre line below the threshold and the path fades out from
  // under your feet. The field is smooth enough to sample flat without
  // shimmering.
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 1;
  tex.needsUpdate = true;
  return { texture: tex, origin: m.origin, span: m.span };
}
