/**
 * Everything that grows below head height: ferns, luminous fungi, flowers,
 * bushes, reeds, lilies, boulders and fallen timber — plus the grass field
 * that follows the player.
 *
 * All the leafy things share the foliage atlas and therefore one material, so
 * the whole understorey is a handful of draw calls.
 */

import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { getTreeAtlas, TILE, tileRect } from './treeAtlas.js';
import { applyWind, windUniforms } from './wind.js';
import { createBiome, sweep, rngFor } from './scatter.js';
import { clamp, lerp, smoothstep, fbm } from './noise.js';

export { windUniforms };

/** Luminous fungi come in several colours; each gets its own emissive. */
const FUNGI = [
  { name: 'cyan', cap: 0x6fd8ff, glow: 0x2aa6c8, stem: 0xe7e2d6 },
  { name: 'violet', cap: 0xc39bff, glow: 0x6b3fa8, stem: 0xeae3f2 },
  { name: 'amber', cap: 0xffc87a, glow: 0xb86a1e, stem: 0xf0e7d2 },
  { name: 'rose', cap: 0xff9fc0, glow: 0xb43a66, stem: 0xf5e2e8 },
  { name: 'jade', cap: 0x9feec0, glow: 0x2f9460, stem: 0xe6f2e4 },
];

/* ------------------------------------------------------------------ *
 * Geometry kit
 * ------------------------------------------------------------------ */

/** Crossed cards carrying one atlas tile. Height 1, width `w`. */
function crossedCards(tile, w = 1, blades = 2) {
  const r = tileRect(tile);
  const pos = [];
  const nrm = [];
  const uv = [];
  const col = [];
  const idx = [];
  for (let k = 0; k < blades; k++) {
    const ang = (k / blades) * Math.PI;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const base = pos.length / 3;
    const corners = [
      [-w / 2, 0],
      [w / 2, 0],
      [w / 2, 1],
      [-w / 2, 1],
    ];
    const uvs = [
      [r.u0, r.v0],
      [r.u1, r.v0],
      [r.u1, r.v1],
      [r.u0, r.v1],
    ];
    for (let i = 0; i < 4; i++) {
      pos.push(corners[i][0] * dx, corners[i][1], corners[i][0] * dz);
      // Face up and outward so ground plants catch the sky light.
      nrm.push(dx * 0.3, 0.92, dz * 0.3);
      uv.push(uvs[i][0], uvs[i][1]);
      col.push(1, 1, 1);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

function paintSolid(geo, color, variance = 0, seed = 1) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  const c = new THREE.Color(color);
  const rand = rngFor(seed);
  for (let i = 0; i < n; i++) {
    const v = 1 + (rand() * 2 - 1) * variance;
    arr[i * 3] = c.r * v;
    arr[i * 3 + 1] = c.g * v;
    arr[i * 3 + 2] = c.b * v;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g;
}

/** A glowing mushroom: swollen stem, domed cap, gills underneath. */
function mushroomGeometry(colors) {
  const parts = [];
  const stem = new THREE.CylinderGeometry(0.075, 0.13, 0.62, 6, 2, true);
  // Pinch the stem in the middle so it is not a plain tube.
  const sp = stem.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    const y = sp.getY(i);
    const k = 1 - 0.22 * Math.sin(((y + 0.31) / 0.62) * Math.PI);
    sp.setXYZ(i, sp.getX(i) * k, y, sp.getZ(i) * k);
  }
  stem.computeVertexNormals();
  stem.translate(0, 0.31, 0);
  parts.push(paintSolid(stem, colors.stem, 0.07, 13));

  const cap = new THREE.SphereGeometry(0.36, 10, 4, 0, Math.PI * 2, 0, Math.PI * 0.55);
  cap.scale(1, 0.78, 1);
  cap.translate(0, 0.58, 0);
  parts.push(paintSolid(cap, colors.cap, 0.09, 17));

  // Gills: a flat ring under the cap, darker.
  const gills = new THREE.RingGeometry(0.1, 0.345, 10, 1);
  gills.rotateX(Math.PI / 2);
  gills.translate(0, 0.565, 0);
  parts.push(paintSolid(gills, new THREE.Color(colors.cap).multiplyScalar(0.55), 0.06, 19));

  return BufferGeometryUtils.mergeGeometries(parts, false);
}

function boulderGeometry(seed = 99, detail = 0) {
  const g = new THREE.IcosahedronGeometry(0.5, detail);
  const pos = g.attributes.position;
  const rand = rngFor(seed);
  for (let i = 0; i < pos.count; i++) {
    const k = 0.74 + rand() * 0.52;
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k * 0.76, pos.getZ(i) * k);
  }
  g.computeVertexNormals();
  return paintSolid(g, 0x8a8273, 0.16, 41);
}

/** A fallen trunk, half sunk into the leaf litter and furred with moss. */
function logGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.1, 0.14, 1, 8, 3, false);
  const tp = trunk.attributes.position;
  const rand = rngFor(77);
  for (let i = 0; i < tp.count; i++) {
    const k = 0.9 + rand() * 0.2;
    tp.setXYZ(i, tp.getX(i) * k, tp.getY(i), tp.getZ(i) * k);
  }
  trunk.computeVertexNormals();
  trunk.rotateZ(Math.PI / 2);
  parts.push(paintSolid(trunk, 0x5a4a37, 0.16, 61));

  // A couple of broken stubs where branches snapped off.
  for (const [at, ang] of [[-0.22, 0.9], [0.3, -1.3]]) {
    const b = new THREE.CylinderGeometry(0.03, 0.05, 0.26, 5, 1, true);
    b.translate(0, 0.13, 0);
    b.rotateZ(ang);
    b.translate(at, 0.05, 0);
    parts.push(paintSolid(b, 0x4e4030, 0.12, 67));
  }
  return BufferGeometryUtils.mergeGeometries(parts, false);
}

/** Flat pads floating on still water. */
function lilyGeometry() {
  const parts = [];
  const pad = new THREE.CircleGeometry(0.5, 11, 0.35, Math.PI * 2 - 0.7);
  pad.rotateX(-Math.PI / 2);
  parts.push(paintSolid(pad, 0x3f7a4a, 0.14, 71));
  const bud = new THREE.SphereGeometry(0.12, 7, 5);
  bud.scale(1, 1.5, 1);
  bud.translate(0.16, 0.11, 0.1);
  parts.push(paintSolid(bud, 0xf2d9e6, 0.08, 73));
  return BufferGeometryUtils.mergeGeometries(parts, false);
}

/* ------------------------------------------------------------------ *
 * Tiled instancing
 * ------------------------------------------------------------------ */

const TILE_M = 110;

/**
 * Static instanced scenery, bucketed into tiles and culled by hand.
 *
 * Frustum culling alone is not enough for the understorey: a boulder four
 * hundred metres away is a pixel, but it still costs its triangles. Each tile
 * carries a draw distance, and tiles past it are switched off wholesale —
 * which three.js skips in one test rather than per instance.
 */
class TileSet {
  constructor(name, geometry, material, placements, drawDistance) {
    if (!geometry) throw new Error(`vegetation: geometry for "${name}" failed to build`);
    this.group = new THREE.Group();
    this.group.name = name;
    this.drawDistance = drawDistance;
    this.tiles = [];

    const buckets = new Map();
    for (const pl of placements) {
      const key = `${Math.floor(pl.x / TILE_M)}:${Math.floor(pl.z / TILE_M)}`;
      let t = buckets.get(key);
      if (!t) buckets.set(key, (t = []));
      t.push(pl);
    }

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const col = new THREE.Color();

    for (const [, list] of buckets) {
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      mesh.name = `${name}-tile`;
      mesh.frustumCulled = false; // the tile does the culling
      let cx = 0;
      let cy = 0;
      let cz = 0;
      let maxS = 0;
      for (let i = 0; i < list.length; i++) {
        const pl = list[i];
        e.set(pl.tiltX || 0, pl.rotY || 0, pl.tiltZ || 0);
        q.setFromEuler(e);
        v.set(pl.x, pl.y, pl.z);
        sc.set(pl.sx ?? pl.s, pl.s, pl.sz ?? pl.s);
        m.compose(v, q, sc);
        mesh.setMatrixAt(i, m);
        col.setRGB(pl.cr ?? 1, pl.cg ?? 1, pl.cb ?? 1);
        mesh.setColorAt(i, col);
        cx += pl.x;
        cy += pl.y;
        cz += pl.z;
        maxS = Math.max(maxS, pl.s);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      const n = list.length;
      this.group.add(mesh);
      this.tiles.push({
        mesh,
        x: cx / n,
        y: cy / n,
        z: cz / n,
        radius: TILE_M * 0.75 + maxS * 1.5,
        count: n,
      });
    }
    this.count = placements.length;
  }

  update(camera, frustum) {
    const p = camera.position;
    const far = this.drawDistance;
    let shown = 0;
    for (let i = 0; i < this.tiles.length; i++) {
      const t = this.tiles[i];
      const dx = t.x - p.x;
      const dy = t.y - p.y;
      const dz = t.z - p.z;
      const near = Math.sqrt(dx * dx + dy * dy + dz * dz) - t.radius;
      let on = near <= far;
      if (on && frustum) {
        _sphere.center.set(t.x, t.y, t.z);
        _sphere.radius = t.radius;
        on = frustum.intersectsSphere(_sphere);
      }
      t.mesh.visible = on;
      if (on) shown += t.count;
    }
    this.visible = shown;
  }
}

const _sphere = new THREE.Sphere();

/* ------------------------------------------------------------------ *
 * Ground cover that follows the player
 * ------------------------------------------------------------------ */

/**
 * A field of small plants anchored to a fixed world grid.
 *
 * Each instance owns a cell, chosen as the representative of its index
 * nearest the player — so a plant stays exactly where it is as you walk past,
 * and only wraps when it leaves the far edge of the window, where the fog
 * has it anyway. Nothing is stored per plant: position, size, rotation and
 * tint all come from hashing the cell, so a dense carpet of undergrowth costs
 * one instanced draw call and no memory.
 */
export class GroundCover {
  constructor(world, trails, opts) {
    const {
      name,
      geometry,
      material,
      cols = 64,
      spacing = 3,
      size = [0.5, 1.2],
      salt = 0,
      chance = 0.5,
      /** (ctx) => number in 0..1, scaling the chance for this cell. */
      weight = null,
      sink = 0.06,
      tint = 0.22,
      lean = 0,
      /** Nothing grows where the ground is trodden harder than this. */
      maxWear = 0.8,
    } = opts;

    this.world = world;
    this.trails = trails;
    this.cols = cols;
    this.spacing = spacing;
    this.count = cols * cols;
    this.size = size;
    this.salt = salt;
    this.chance = chance;
    this.weight = weight;
    this.sink = sink;
    this.tintAmount = tint;
    this.lean = lean;
    this.maxWear = maxWear;
    this.radius = (cols * spacing) / 2;

    this.mesh = new THREE.InstancedMesh(geometry, material, this.count);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(this.count * 3),
      3
    );
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);

    this._cellX = new Int32Array(this.count).fill(0x7fffffff);
    this._cellZ = new Int32Array(this.count).fill(0x7fffffff);
    this._visible = new Uint8Array(this.count);

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._v = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._c = new THREE.Color();
    this._biome = createBiome(world);
    // Reused so the per-tuft region lookup stays allocation free.
    this._region = {};
    this._lastCx = 0x7fffffff;
    this._lastCz = 0x7fffffff;
    this.placed = 0;
  }

  /** Deterministic value from a world cell, so a plant never moves. */
  static hash(ix, iz, salt) {
    let h = (ix * 374761393 + iz * 668265263 + salt * 2246822519) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  update(px, pz) {
    const S = this.spacing;
    const cx = Math.floor(px / S);
    const cz = Math.floor(pz / S);
    if (cx === this._lastCx && cz === this._lastCz) return;
    this._lastCx = cx;
    this._lastCz = cz;

    const cols = this.cols;
    const w = this.world;
    const salt = this.salt;
    let placed = 0;
    let dirty = false;

    for (let i = 0; i < this.count; i++) {
      const ix = i % cols;
      const iz = (i / cols) | 0;
      const ax = ix + cols * Math.round((cx - ix) / cols);
      const az = iz + cols * Math.round((cz - iz) / cols);
      if (ax === this._cellX[i] && az === this._cellZ[i]) {
        if (this._visible[i]) placed++;
        continue;
      }
      this._cellX[i] = ax;
      this._cellZ[i] = az;
      dirty = true;

      const x = (ax + GroundCover.hash(ax, az, salt + 1)) * S;
      const z = (az + GroundCover.hash(ax, az, salt + 2)) * S;

      const ty = w.terrainHeight(x, z);
      // Local water line: lakes stand well above the river's.
      let ok = ty > w.waterLevelAt(x, z) + 0.4;
      // Nothing grows inside a column.
      if (ok && w.surfaceHeight(x, z) > ty + 1.4) ok = false;

      let scale = 0;
      const wear = this.trails ? this.trails.mask.sample(x, z) : 0;
      // The centre of a path is bare earth; that is what makes it a path.
      if (wear > this.maxWear) ok = false;
      if (ok) {
        const ctx = {
          x,
          z,
          y: ty,
          wear,
          density: this._biome.forestDensity(x, z),
          moisture: this._biome.moisture(x, z, ty),
          region: w.biomes.coresAt(x, z, ty, this._region),
          paddy: w.paddyWeight ? w.paddyWeight(x, z) : 0,
        };
        const p = this.chance * (this.weight ? this.weight(ctx) : 1);
        if (GroundCover.hash(ax, az, salt + 3) < p) {
          scale =
            lerp(this.size[0], this.size[1], GroundCover.hash(ax, az, salt + 4)) *
            (1 - wear * 0.75);
        }
      }

      const leanX = this.lean ? (GroundCover.hash(ax, az, salt + 7) - 0.5) * this.lean : 0;
      const leanZ = this.lean ? (GroundCover.hash(ax, az, salt + 8) - 0.5) * this.lean : 0;
      this._e.set(leanX, GroundCover.hash(ax, az, salt + 5) * Math.PI * 2, leanZ);
      this._q.setFromEuler(this._e);
      this._v.set(x, ty - this.sink, z);
      this._s.set(scale, scale, scale);
      this._m.compose(this._v, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);

      const v = 1 + (GroundCover.hash(ax, az, salt + 6) * 2 - 1) * this.tintAmount;
      this._c.setRGB(v * 0.97, v, v * 0.93);
      this.mesh.setColorAt(i, this._c);
      this._visible[i] = scale > 0 ? 1 : 0;
      if (scale > 0) placed++;
    }

    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
    this.placed = placed;
  }
}

function tint(rand, spread) {
  const v = 1 + (rand() * 2 - 1) * spread;
  return { cr: v, cg: v, cb: v };
}

/* ------------------------------------------------------------------ *
 * The understorey: static scenery, culled by tile
 * ------------------------------------------------------------------ */

export function buildUndergrowth(world, trails, quality = 'medium') {
  const atlas = getTreeAtlas();
  const group = new THREE.Group();
  group.name = 'undergrowth';
  const biome = createBiome(world);
  const scale = quality === 'low' ? 0.6 : quality === 'high' ? 1.4 : 1;

  const cardMat = applyWind(
    new THREE.MeshLambertMaterial({
      map: atlas.texture,
      vertexColors: true,
      alphaTest: 0.4,
      side: THREE.DoubleSide,
      fog: true,
    }),
    0.1,
    0.3
  );
  const rockMat = new THREE.MeshLambertMaterial({ vertexColors: true, fog: true });
  const woodMat = new THREE.MeshLambertMaterial({ vertexColors: true, fog: true });
  const materials = [cardMat, rockMat, woodMat];

  const bushGeo = crossedCards(TILE.LEAF_BROAD, 1.2, 3);
  const reedGeo = crossedCards(TILE.GRASS, 0.7, 2);
  const boulderGeo = boulderGeometry(99, 0);
  const logGeo = logGeometry();
  const lilyGeo = lilyGeometry();

  const buckets = { bush: [], reed: [], boulder: [], log: [], fungi: FUNGI.map(() => []) };
  /** Where the sparkles that hang around the luminous fungi should live. */
  const sparkSeeds = [];

  sweep(world, {
    step: 6.2 / Math.sqrt(scale),
    seed: 31415,
    needSlope: true,
    accept: (c) => c.slope < 1.7,
    visit: (c) => {
      const rand = c.rand;
      const { x, y, z, slope } = c;
      const density = biome.forestDensity(x, z);
      const moisture = biome.moisture(x, z, y);
      const wear = trails.mask.sample(x, z);
      // Anything solid enough to walk into is kept off the path entirely,
      // rather than merely thinned — a boulder in the middle of a footpath
      // is exactly what a footpath is not.
      const onPath = smoothstep(0.52, 0.76, wear);

      // Bushes crowd the edges of clearings, where the light gets in.
      if (rand() < 0.16 * (1 - Math.abs(density - 0.55) * 1.6) * (1 - onPath)) {
        buckets.bush.push({
          x, y: y - 0.12, z,
          s: lerp(1.2, 3.1, rand()),
          rotY: rand() * Math.PI * 2,
          ...tint(rand, 0.22),
        });
      }

      // Reeds stand in the shallows.
      const toWater = Math.min(world.distanceToStream(x, z), Math.max(0, world.distanceToLake(x, z)));
      if (toWater < 11 && rand() < 0.6 * (1 - onPath)) {
        buckets.reed.push({
          x, y: y - 0.1, z,
          s: lerp(0.9, 2.3, rand()),
          rotY: rand() * Math.PI * 2,
          ...tint(rand, 0.2),
        });
      }

      // Luminous fungi: deep shade and damp hollows.
      const fungal = moisture * density * (1 - onPath);
      if (rand() < fungal * 0.22 + 0.008) {
        const kind = Math.floor(
          clamp(
            (fbm(world.noise.place, x * 0.004 + 50, z * 0.004, 2) * 0.5 + 0.5) * FUNGI.length +
              rand() * 1.4,
            0,
            FUNGI.length - 0.001
          )
        );
        const s = lerp(0.3, 1.25, Math.pow(rand(), 1.8));
        buckets.fungi[kind].push({
          x, y: y - 0.04, z,
          s,
          rotY: rand() * Math.PI * 2,
          tiltX: (rand() - 0.5) * 0.22,
          tiltZ: (rand() - 0.5) * 0.22,
          ...tint(rand, 0.18),
        });
        if (sparkSeeds.length < 7000 && rand() < 0.7) {
          sparkSeeds.push({ x, y: y + s * 0.75, z, kind, s });
        }
      }

      if (rand() < (0.07 + slope * 0.12) * (1 - onPath)) {
        buckets.boulder.push({
          x, y: y - lerp(0.3, 1.4, rand()), z,
          s: lerp(0.9, 4.6, Math.pow(rand(), 2)),
          sx: lerp(0.8, 1.4, rand()),
          sz: lerp(0.8, 1.4, rand()),
          rotY: rand() * Math.PI * 2,
          tiltX: (rand() - 0.5) * 0.5,
          tiltZ: (rand() - 0.5) * 0.5,
          ...tint(rand, 0.16),
        });
      }
      if (rand() < 0.03 * density * (1 - onPath)) {
        buckets.log.push({
          x, y: y + 0.12, z,
          s: lerp(2.5, 7, rand()),
          rotY: rand() * Math.PI * 2,
          tiltZ: (rand() - 0.5) * 0.12,
          ...tint(rand, 0.18),
        });
      }
    },
  });

  // --- lily pads on the still water ----------------------------------
  const lilies = [];
  const lrand = rngFor(2718);
  for (const L of world.lakes) {
    const n = Math.round(Math.PI * L.radius * L.radius * 0.004 * scale);
    for (let i = 0; i < n; i++) {
      const th = lrand() * Math.PI * 2;
      const r = Math.sqrt(lrand()) * L.radius * 0.95;
      const x = L.x + Math.cos(th) * r;
      const z = L.z + Math.sin(th) * r;
      // Lilies root in the shallows, not out in the deep middle.
      const depth = L.level - world.terrainHeight(x, z);
      if (depth < 0.4 || depth > 5) continue;
      lilies.push({
        x, y: L.level + 0.06, z,
        s: lerp(0.9, 2.3, lrand()),
        rotY: lrand() * Math.PI * 2,
        ...tint(lrand, 0.2),
      });
    }
  }

  const sets = [
    new TileSet('bushes', bushGeo, cardMat, buckets.bush, 300),
    new TileSet('reeds', reedGeo, cardMat, buckets.reed, 220),
    new TileSet('boulders', boulderGeo, rockMat, buckets.boulder, 460),
    new TileSet('logs', logGeo, woodMat, buckets.log, 280),
  ];
  if (lilies.length) sets.push(new TileSet('lilies', lilyGeo, woodMat, lilies, 340));

  FUNGI.forEach((f, i) => {
    const mat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      fog: true,
      emissive: new THREE.Color(f.glow),
      emissiveIntensity: 1.3,
    });
    materials.push(mat);
    sets.push(new TileSet(`fungi-${f.name}`, mushroomGeometry(f), mat, buckets.fungi[i], 320));
  });

  for (const s of sets) group.add(s.group);

  const stats = {
    bushes: buckets.bush.length,
    reeds: buckets.reed.length,
    boulders: buckets.boulder.length,
    logs: buckets.log.length,
    lilies: lilies.length,
    mushrooms: buckets.fungi.reduce((a, b) => a + b.length, 0),
  };

  const frustum = new THREE.Frustum();
  const proj = new THREE.Matrix4();

  return {
    group,
    sets,
    stats,
    materials,
    sparkSeeds,
    fungiColors: FUNGI,
    /** The scenery with enough bulk to be worth colliding with. */
    solids: { boulders: buckets.boulder, logs: buckets.log },
    update(camera) {
      proj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(proj);
      let visible = 0;
      for (const s of sets) {
        s.update(camera, frustum);
        visible += s.visible;
      }
      this.visible = visible;
    },
  };
}

/* ------------------------------------------------------------------ *
 * Ground cover: dense, near, and anchored to the world
 * ------------------------------------------------------------------ */

export function buildGroundCover(world, trails, quality = 'medium') {
  const atlas = getTreeAtlas();
  const group = new THREE.Group();
  group.name = 'ground-cover';
  const k = quality === 'low' ? 0.68 : quality === 'high' ? 1.35 : 1;

  const mat = (sway, phase) =>
    applyWind(
      new THREE.MeshLambertMaterial({
        map: atlas.texture,
        vertexColors: true,
        alphaTest: 0.42,
        side: THREE.DoubleSide,
        fog: true,
      }),
      sway,
      phase
    );

  const grassMat = mat(0.22, 0.5);
  const plantMat = mat(0.12, 0.34);
  const materials = [grassMat, plantMat];

  const fields = [
    new GroundCover(world, trails, {
      name: 'grass',
      geometry: crossedCards(TILE.GRASS, 1.1, 2),
      material: grassMat,
      cols: Math.round(118 * k),
      spacing: 0.92,
      size: [0.42, 0.95],
      salt: 100,
      chance: 0.95,
      // Grass likes open ground and gives way under foot. Heath is almost
      // nothing but grass; burnt ground keeps a dry stubble of it; a bamboo
      // floor is litter, not turf.
      weight: (c) =>
        (0.45 + (1 - c.density) * 0.55) *
        (c.wear > 0.8 ? 0.1 : 1) *
        (1 + c.region.heath * 1.5 - c.region.dead * 0.45 - c.region.bamboo * 0.55) *
        (1 - c.paddy * 0.55),
      sink: 0.06,
      tint: 0.2,
    }),
    new GroundCover(world, trails, {
      name: 'ferns',
      geometry: crossedCards(TILE.FROND, 1, 2),
      material: plantMat,
      cols: Math.round(76 * k),
      spacing: 1.85,
      size: [0.6, 1.8],
      salt: 200,
      chance: 0.85,
      // Ferns want shade and damp, and want nothing at all to do with
      // burnt ground or open heath.
      weight: (c) =>
        (0.25 + c.density * 0.75) *
        (0.4 + c.moisture * 0.8) *
        Math.max(0, 1 - c.region.dead * 1.1 - c.region.heath * 0.85) *
        (1 + c.region.bamboo * 0.6) *
        Math.max(0, 1 - c.paddy * 1.4),
      sink: 0.1,
      tint: 0.26,
      lean: 0.18,
    }),
    new GroundCover(world, trails, {
      name: 'leafy',
      geometry: crossedCards(TILE.UNDERGROWTH, 1.1, 2),
      material: plantMat,
      cols: Math.round(84 * k),
      spacing: 1.5,
      size: [0.4, 1.15],
      salt: 300,
      chance: 0.8,
      weight: (c) =>
        (0.3 + c.density * 0.7) *
        Math.max(0, 1 - c.region.dead * 1.2 - c.region.heath * 0.5) *
        Math.max(0, 1 - c.paddy * 1.5),
      sink: 0.05,
      tint: 0.3,
      lean: 0.22,
    }),
    new GroundCover(world, trails, {
      name: 'flowers',
      geometry: crossedCards(TILE.BLOSSOM, 0.9, 2),
      material: plantMat,
      cols: Math.round(46 * k),
      spacing: 3.6,
      size: [0.2, 0.42],
      salt: 400,
      chance: 0.55,
      // Flowers want light: clearings, the trodden verges of the paths, and
      // above all the open heath. Nothing flowers on burnt ground.
      weight: (c) =>
        ((1 - c.density) * 0.8 + (c.wear > 0.25 && c.wear < 0.72 ? 0.5 : 0) + c.region.heath * 0.9) *
        Math.max(0, 1 - c.region.dead * 1.4),
      sink: 0.03,
      tint: 0.16,
    }),
  ];

  for (const f of fields) group.add(f.mesh);

  return {
    group,
    fields,
    materials,
    get placed() {
      return fields.reduce((a, f) => a + f.placed, 0);
    },
    update(px, pz) {
      for (const f of fields) f.update(px, pz);
    },
  };
}

export { clamp, smoothstep };
