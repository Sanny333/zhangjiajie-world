/**
 * Geometry for the quartz-sandstone columns of Wulingyuan.
 *
 * Each column is a lathe-like surface r(theta, t) with three scales of detail:
 * broad asymmetric lobes, vertical fluting, and horizontal bedding picked out
 * in the vertex colours. Collision in worldgen.js samples the *same* r().
 */

import * as THREE from 'three';
import { WORLD } from './worldgen.js';
import { clamp, smoothstep } from './noise.js';

const COL = {
  talus: new THREE.Color(0x4a5440),
  wetRock: new THREE.Color(0x6e6a5e),
  quartzite: new THREE.Color(0x9c9484),
  ochre: new THREE.Color(0xa8926e),
  bleached: new THREE.Color(0xbdb5a2),
  summit: new THREE.Color(0x3b5c31),
  stain: new THREE.Color(0x615c50),
};

/** Builds the side-surface + flat summit for one pillar. */
function buildPillarGeometry(world, p, sides, rows) {
  const { pillarRadius, pillarGrooveDepth } = world;

  const sideVerts = sides * (rows + 1);
  const capVerts = sides + 1;
  const total = sideVerts + capVerts;

  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);

  const H = p.height;
  const dTheta = (Math.PI * 2) / sides;
  const tmp = new THREE.Color();
  const dT = 1 / (rows * 2);
  const dTh = dTheta * 0.25;

  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const y = p.baseY + t * H;

    for (let i = 0; i < sides; i++) {
      const theta = i * dTheta;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const r = pillarRadius(p, theta, t);

      const idx = j * sides + i;
      positions[idx * 3] = p.x + r * ct;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = p.z + r * st;

      // Analytic normal of the parametric surface.
      const rTheta = (pillarRadius(p, theta + dTh, t) - pillarRadius(p, theta - dTh, t)) / (2 * dTh);
      const rT =
        (pillarRadius(p, theta, Math.min(1, t + dT)) - pillarRadius(p, theta, Math.max(0, t - dT))) /
        (Math.min(1, t + dT) - Math.max(0, t - dT));
      // d/dtheta x d/dt, negated so it faces outward.
      let nx = H * (rTheta * st + r * ct);
      let ny = -rT * r;
      let nz = -H * (rTheta * ct - r * st);
      const nl = Math.hypot(nx, ny, nz) || 1;
      normals[idx * 3] = nx / nl;
      normals[idx * 3 + 1] = ny / nl;
      normals[idx * 3 + 2] = nz / nl;

      // --- rock colouring -------------------------------------------
      const groove = pillarGrooveDepth(p, theta, t); // [-1, 1]
      // Height above the foot of the column, in metres.
      const metresUp = t * H;

      tmp.copy(COL.quartzite);
      // Warm ochre banding where iron has leached through the sandstone.
      tmp.lerp(COL.ochre, clamp(0.35 + groove * 0.4, 0, 0.75));
      // Horizontal bedding planes, the giveaway of layered quartzite.
      const bedding = Math.sin(metresUp * 0.21 + groove * 2.2) * 0.5 + 0.5;
      tmp.lerp(COL.stain, smoothstep(0.62, 1.0, bedding) * 0.4);
      // Dark vertical water stains running down the faces.
      tmp.lerp(COL.wetRock, smoothstep(0.35, 0.95, -groove) * 0.5);
      // Sun-bleached toward the summit, mossy at the foot. Both of these are
      // keyed to metres above the valley floor, not to a fraction of the
      // column's height — otherwise the bands line up across every column at
      // once and the whole valley gets a horizontal stripe through it.
      tmp.lerp(COL.bleached, smoothstep(0.58, 0.99, t) * 0.45);
      tmp.lerp(COL.talus, (1 - smoothstep(2.0, 34.0, metresUp)) * 0.85);

      // Ambient occlusion from the surrounding forest and neighbouring
      // columns: real, but only for the first fifty metres or so.
      const ao = 0.70 + 0.30 * smoothstep(0.0, 62.0, metresUp);
      const grooveShade = 1 + groove * 0.16;
      const shade = ao * grooveShade;

      colors[idx * 3] = tmp.r * shade;
      colors[idx * 3 + 1] = tmp.g * shade;
      colors[idx * 3 + 2] = tmp.b * shade;
    }
  }

  // Flat summit: its own vertices so the rim stays a crisp edge.
  const capBase = sideVerts;
  const topY = p.baseY + H;
  positions[capBase * 3] = p.x;
  positions[capBase * 3 + 1] = topY;
  positions[capBase * 3 + 2] = p.z;
  normals[capBase * 3] = 0;
  normals[capBase * 3 + 1] = 1;
  normals[capBase * 3 + 2] = 0;
  colors[capBase * 3] = COL.summit.r;
  colors[capBase * 3 + 1] = COL.summit.g;
  colors[capBase * 3 + 2] = COL.summit.b;

  for (let i = 0; i < sides; i++) {
    const theta = i * dTheta;
    const r = pillarRadius(p, theta, 1);
    const idx = capBase + 1 + i;
    positions[idx * 3] = p.x + r * Math.cos(theta);
    positions[idx * 3 + 1] = topY;
    positions[idx * 3 + 2] = p.z + r * Math.sin(theta);
    normals[idx * 3] = 0;
    normals[idx * 3 + 1] = 1;
    normals[idx * 3 + 2] = 0;
    // Soil at the centre, bare rock at the windswept rim.
    tmp.copy(COL.summit).lerp(COL.bleached, 0.45);
    colors[idx * 3] = tmp.r;
    colors[idx * 3 + 1] = tmp.g;
    colors[idx * 3 + 2] = tmp.b;
  }

  // Indices.
  const sideTris = sides * rows * 2;
  const capTris = sides;
  const indices = new Uint32Array((sideTris + capTris) * 3);
  let k = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < sides; i++) {
      const i2 = (i + 1) % sides;
      const v00 = j * sides + i;
      const v10 = j * sides + i2;
      const v01 = (j + 1) * sides + i;
      const v11 = (j + 1) * sides + i2;
      // Counter-clockwise when seen from outside the column.
      indices[k++] = v00;
      indices[k++] = v01;
      indices[k++] = v11;
      indices[k++] = v00;
      indices[k++] = v11;
      indices[k++] = v10;
    }
  }
  for (let i = 0; i < sides; i++) {
    const a = capBase + 1 + i;
    const b = capBase + 1 + ((i + 1) % sides);
    indices[k++] = capBase;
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

/**
 * All pillars, each wrapped in an LOD so distant columns cost almost nothing.
 */
export function buildPillars(world, { lodDistance = 620 } = {}) {
  const group = new THREE.Group();
  group.name = 'pillars';

  const material = new THREE.MeshLambertMaterial({ vertexColors: true, fog: true });

  let triangleCount = 0;
  const hiSides = WORLD.pillarSides;
  const hiRows = WORLD.pillarRows;
  const loSides = 12;
  const loRows = 16;

  for (const p of world.pillars) {
    const lod = new THREE.LOD();
    lod.name = `pillar-${p.id}`;

    const hiGeo = buildPillarGeometry(world, p, hiSides, hiRows);
    const hi = new THREE.Mesh(hiGeo, material);
    hi.name = `pillar-${p.id}-hi`;
    lod.addLevel(hi, 0);
    triangleCount += hiGeo.index.count / 3;

    const loGeo = buildPillarGeometry(world, p, loSides, loRows);
    const lo = new THREE.Mesh(loGeo, material);
    lo.name = `pillar-${p.id}-lo`;
    lod.addLevel(lo, lodDistance);

    // The geometry is already in world space; keep the LOD node at the column
    // centre purely so three.js measures the switch distance from there.
    lod.position.set(0, 0, 0);
    lod.matrixAutoUpdate = false;
    lod.updateMatrix();
    // Measure LOD distance from the column, not from the world origin.
    lod.getWorldPosition = (function (px, py, pz) {
      return function (target) {
        return target.set(px, py, pz);
      };
    })(p.x, p.baseY + p.height * 0.45, p.z);

    group.add(lod);
  }

  return { group, material, triangleCount };
}
