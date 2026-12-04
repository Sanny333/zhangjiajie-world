/**
 * Floating islands — the surreal counterpoint to the very real geology below.
 * A domed deck of soil over a teardrop of hanging rock, with trailing roots.
 */

import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { islandHullRadius, islandYAt } from './worldgen.js';
import { smoothstep } from './noise.js';

const ROWS = 16;
const SIDES = 24;

const C = {
  soil: new THREE.Color(0x44683a),
  rim: new THREE.Color(0x7d7360),
  rock: new THREE.Color(0x8b8372),
  deepRock: new THREE.Color(0x4f4a41),
  glow: new THREE.Color(0x8fd8e0),
};

function buildIslandGeometry(isl, noise) {
  const sideVerts = SIDES * (ROWS + 1);
  const deckVerts = SIDES + 1;
  const total = sideVerts + deckVerts;

  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const dTheta = (Math.PI * 2) / SIDES;
  const tmp = new THREE.Color();

  const radiusAt = (theta, v) => islandHullRadius(isl, theta, v, noise);
  const yAt = (v) => islandYAt(isl, v);

  for (let j = 0; j <= ROWS; j++) {
    const v = j / ROWS;
    const y = yAt(v);
    for (let i = 0; i < SIDES; i++) {
      const theta = i * dTheta;
      const r = radiusAt(theta, v);
      const idx = j * SIDES + i;
      positions[idx * 3] = isl.x + r * Math.cos(theta);
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = isl.z + r * Math.sin(theta);

      // Finite-difference normal of the parametric hull.
      const dv = 0.5 / ROWS;
      const dth = dTheta * 0.3;
      const rT = (radiusAt(theta + dth, v) - radiusAt(theta - dth, v)) / (2 * dth);
      const v0 = Math.max(0, v - dv);
      const v1 = Math.min(1, v + dv);
      const rV = (radiusAt(theta, v1) - radiusAt(theta, v0)) / (v1 - v0);
      const yV = (yAt(v1) - yAt(v0)) / (v1 - v0);
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      // d/dtheta x d/dv, oriented outward.
      let nx = -(yV * (rT * st + r * ct));
      let ny = rV * r;
      let nz = yV * (rT * ct - r * st);
      const nl = Math.hypot(nx, ny, nz) || 1;
      normals[idx * 3] = nx / nl;
      normals[idx * 3 + 1] = ny / nl;
      normals[idx * 3 + 2] = nz / nl;

      tmp.copy(C.rock);
      const band = Math.sin(y * 0.3 + theta * 1.7) * 0.5 + 0.5;
      tmp.lerp(C.deepRock, smoothstep(0.45, 1.0, band) * 0.45);
      tmp.lerp(C.deepRock, v * 0.55);
      tmp.lerp(C.rim, (1 - smoothstep(0.0, 0.16, v)) * 0.8);
      // A faint mineral glow deep in the keel.
      tmp.lerp(C.glow, smoothstep(0.72, 1.0, v) * 0.35);

      const shade = 0.72 + 0.28 * (1 - v);
      colors[idx * 3] = tmp.r * shade;
      colors[idx * 3 + 1] = tmp.g * shade;
      colors[idx * 3 + 2] = tmp.b * shade;
    }
  }

  // Domed soil deck. Matches islandDeckAt so you land exactly on it.
  const deckBase = sideVerts;
  positions[deckBase * 3] = isl.x;
  positions[deckBase * 3 + 1] = isl.deckY + 2.2;
  positions[deckBase * 3 + 2] = isl.z;
  normals[deckBase * 3 + 1] = 1;
  colors[deckBase * 3] = C.soil.r;
  colors[deckBase * 3 + 1] = C.soil.g;
  colors[deckBase * 3 + 2] = C.soil.b;

  for (let i = 0; i < SIDES; i++) {
    const theta = i * dTheta;
    const r = radiusAt(theta, 0);
    const idx = deckBase + 1 + i;
    positions[idx * 3] = isl.x + r * Math.cos(theta);
    positions[idx * 3 + 1] = isl.deckY;
    positions[idx * 3 + 2] = isl.z + r * Math.sin(theta);
    normals[idx * 3] = 0;
    normals[idx * 3 + 1] = 1;
    normals[idx * 3 + 2] = 0;
    tmp.copy(C.soil).lerp(C.rim, 0.5);
    colors[idx * 3] = tmp.r;
    colors[idx * 3 + 1] = tmp.g;
    colors[idx * 3 + 2] = tmp.b;
  }

  const indices = new Uint32Array((SIDES * ROWS * 2 + SIDES) * 3);
  let k = 0;
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < SIDES; i++) {
      const i2 = (i + 1) % SIDES;
      const v00 = j * SIDES + i;
      const v10 = j * SIDES + i2;
      const v01 = (j + 1) * SIDES + i;
      const v11 = (j + 1) * SIDES + i2;
      // v increases downward, so the winding is mirrored versus the pillars.
      indices[k++] = v00;
      indices[k++] = v11;
      indices[k++] = v01;
      indices[k++] = v00;
      indices[k++] = v10;
      indices[k++] = v11;
    }
  }
  for (let i = 0; i < SIDES; i++) {
    const a = deckBase + 1 + i;
    const b = deckBase + 1 + ((i + 1) % SIDES);
    indices[k++] = deckBase;
    indices[k++] = b;
    indices[k++] = a;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

/** Thin roots trailing from the keel. */
function buildRoots(isl, noise) {
  const parts = [];
  const n = 7;
  for (let i = 0; i < n; i++) {
    const theta = (i / n) * Math.PI * 2 + isl.phaseA;
    const v = 0.45 + (noise(isl.x * 0.02 + i, isl.z * 0.02) * 0.5 + 0.5) * 0.4;
    const r = islandHullRadius(isl, theta, v, noise) * 0.8;
    const len = isl.depth * (0.3 + (noise(i * 3.1, isl.z * 0.01) * 0.5 + 0.5) * 0.7);
    const g = new THREE.CylinderGeometry(0.12, 0.5, len, 4, 1, true).toNonIndexed();
    g.translate(0, -len / 2, 0);
    g.rotateX((noise(i, 1) * 0.18));
    g.translate(
      isl.x + Math.cos(theta) * r,
      islandYAt(isl, v),
      isl.z + Math.sin(theta) * r
    );
    const cnt = g.attributes.position.count;
    const col = new Float32Array(cnt * 3);
    for (let c = 0; c < cnt; c++) {
      col[c * 3] = 0.29;
      col[c * 3 + 1] = 0.25;
      col[c * 3 + 2] = 0.2;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    parts.push(g);
  }
  return BufferGeometryUtils.mergeGeometries(parts, false);
}

export function buildIslands(world) {
  const group = new THREE.Group();
  group.name = 'islands';
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, fog: true });
  const noise = world.noise.rock;

  let triangleCount = 0;
  for (const isl of world.islands) {
    const geo = buildIslandGeometry(isl, noise);
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = `island-${isl.id}`;
    group.add(mesh);
    triangleCount += geo.index.count / 3;

    const roots = new THREE.Mesh(buildRoots(isl, noise), material);
    roots.name = `island-${isl.id}-roots`;
    group.add(roots);
  }

  return { group, material, triangleCount };
}
