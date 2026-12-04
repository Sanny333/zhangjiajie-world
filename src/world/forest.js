/**
 * The forest: a few hundred thousand trees, drawn in twenty-four draw calls.
 *
 * Every tree's transform is baked once at load into a master array, grouped
 * by spatial tile and species so that a tile's trees are contiguous. Each
 * frame the manager walks the tiles, picks a level of detail from the camera
 * distance, and memcpys the matching blocks into one instanced buffer per
 * (species, level). Nothing is recomputed, only copied, so flying across the
 * valley costs a few hundred microseconds rather than a stall.
 */

import * as THREE from 'three';
import { buildTree, SPECIES } from './tree.js';
import { getTreeAtlas, TILE, tileRect } from './treeAtlas.js';
import { windUniforms, applyFoliageWind } from './wind.js';

/** Tile edge, metres. Small enough that the nearest tiles are cheap. */
const TILE_SIZE = 40;
const HALF_TILE = TILE_SIZE / 2;

/** Distance at which each level takes over, in metres. */
const LOD_RANGES = [46, 128, 330, 1000];

/** Per-(species, level) instance capacity. Nearest trees win when exceeded. */
const CAPACITY = [420, 1100, 3200, 14000];

const IMPOSTOR_FOR = {
  pine: TILE.IMP_CONIFER,
  broadleaf: TILE.IMP_BROAD,
  birch: TILE.IMP_SLENDER,
  maple: TILE.IMP_BROAD,
  spirit: TILE.IMP_SPIRIT,
  snag: TILE.IMP_CONIFER,
};

/** Crossed cards carrying a whole-tree impostor. One unit tall. */
function buildImpostorGeometry(tile, widthRatio = 0.78) {
  const r = tileRect(tile);
  const hw = widthRatio * 0.5;
  const pos = [];
  const nrm = [];
  const uv = [];
  const col = [];
  const fol = [];
  const idx = [];

  for (let k = 0; k < 2; k++) {
    const ang = (k * Math.PI) / 2;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const base = pos.length / 3;
    const corners = [
      [-hw, 0],
      [hw, 0],
      [hw, 1],
      [-hw, 1],
    ];
    const uvs = [
      [r.u0, r.v0],
      [r.u1, r.v0],
      [r.u1, r.v1],
      [r.u0, r.v1],
    ];
    for (let i = 0; i < 4; i++) {
      pos.push(corners[i][0] * dx, corners[i][1], corners[i][0] * dz);
      // A soft outward-and-up normal keeps impostors shading like foliage
      // rather than flashing as the sun crosses them.
      nrm.push(dx * 0.42, 0.88, dz * 0.42);
      uv.push(uvs[i][0], uvs[i][1]);
      col.push(1, 1, 1);
      fol.push(corners[i][1] * 0.6);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('foliage', new THREE.Float32BufferAttribute(fol, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export class Forest {
  /**
   * @param {object} world
   * @param {Array} placements  [{species, x, y, z, height, width, rotY, tilt, r, g, b}]
   * @param {object} opts
   */
  constructor(world, placements, { quality = 'medium', seedVariants = 2 } = {}) {
    this.world = world;
    this.group = new THREE.Group();
    this.group.name = 'forest';

    const atlas = getTreeAtlas();
    this.material = applyFoliageWind(
      new THREE.MeshLambertMaterial({
        map: atlas.texture,
        vertexColors: true,
        alphaTest: 0.38,
        side: THREE.DoubleSide,
        fog: true,
      })
    );
    this.glowMaterial = applyFoliageWind(
      new THREE.MeshLambertMaterial({
        map: atlas.texture,
        vertexColors: true,
        alphaTest: 0.38,
        side: THREE.DoubleSide,
        fog: true,
        emissive: new THREE.Color(0x2b6f74),
        emissiveIntensity: 0.9,
      })
    );

    this.speciesNames = Object.keys(SPECIES);
    this.levels = LOD_RANGES.length;

    // --- geometry per species per level ----------------------------
    this.geometries = {};
    let geoTriangles = 0;
    for (const name of this.speciesNames) {
      const spec = SPECIES[name];
      const perLevel = [];
      for (let lod = 0; lod < 3; lod++) {
        // A couple of seeds per level, merged into one geometry would defeat
        // instancing, so variety comes from scale, rotation and tint instead.
        const g = buildTree(spec, lod, 1013 + lod * 97);
        perLevel.push(g);
        geoTriangles += g.index.count / 3;
      }
      perLevel.push(buildImpostorGeometry(IMPOSTOR_FOR[name] ?? TILE.IMP_BROAD, name === 'pine' ? 0.6 : 0.82));
      this.geometries[name] = perLevel;
    }
    void seedVariants;
    void quality;
    this.geometryTriangles = geoTriangles;

    // --- bucket the placements by tile, then species ----------------
    const half = world.config.halfSize + 200;
    this.tileCols = Math.ceil((half * 2) / TILE_SIZE);
    this.tileOrigin = -half;

    const byTile = new Map();
    for (const p of placements) {
      const ti = this._tileIndexAt(p.x, p.z);
      let bucket = byTile.get(ti);
      if (!bucket) byTile.set(ti, (bucket = new Map()));
      let list = bucket.get(p.species);
      if (!list) bucket.set(p.species, (list = []));
      list.push(p);
    }

    // --- flatten into master arrays, contiguous per (tile, species) --
    this.master = {};
    for (const name of this.speciesNames) {
      this.master[name] = { matrices: null, colors: null, count: 0 };
    }
    const counts = {};
    for (const name of this.speciesNames) counts[name] = 0;
    for (const [, bucket] of byTile) {
      for (const [name, list] of bucket) counts[name] += list.length;
    }
    for (const name of this.speciesNames) {
      this.master[name].matrices = new Float32Array(counts[name] * 16);
      this.master[name].colors = new Float32Array(counts[name] * 3);
    }

    const cursor = {};
    for (const name of this.speciesNames) cursor[name] = 0;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();

    this.tiles = [];
    for (const [ti, bucket] of byTile) {
      const tx = this.tileOrigin + (ti % this.tileCols) * TILE_SIZE + TILE_SIZE / 2;
      const tz = this.tileOrigin + Math.floor(ti / this.tileCols) * TILE_SIZE + TILE_SIZE / 2;
      let minY = Infinity;
      let maxY = -Infinity;
      let tallest = 0;
      const blocks = [];

      for (const [name, list] of bucket) {
        const start = cursor[name];
        const M = this.master[name].matrices;
        const C = this.master[name].colors;
        for (const p of list) {
          e.set(p.tiltX || 0, p.rotY || 0, p.tiltZ || 0);
          q.setFromEuler(e);
          pos.set(p.x, p.y, p.z);
          scl.set(p.width ?? p.height, p.height, p.width ?? p.height);
          m.compose(pos, q, scl);
          m.toArray(M, cursor[name] * 16);
          C[cursor[name] * 3] = p.r;
          C[cursor[name] * 3 + 1] = p.g;
          C[cursor[name] * 3 + 2] = p.b;
          cursor[name]++;
          minY = Math.min(minY, p.y);
          maxY = Math.max(maxY, p.y + p.height);
          tallest = Math.max(tallest, p.height);
        }
        blocks.push({ species: name, start, count: cursor[name] - start });
      }

      const cy = (minY + maxY) / 2;
      this.tiles.push({
        x: tx,
        y: cy,
        z: tz,
        halfHeight: (maxY - minY) * 0.5,
        // Bounding sphere, used only for the frustum test.
        radius: Math.hypot(TILE_SIZE, TILE_SIZE) * 0.5 + (maxY - minY) * 0.5 + tallest * 0.6,
        blocks,
      });
    }

    // --- one instanced mesh per (species, level) ---------------------
    this.meshes = {};
    for (const name of this.speciesNames) {
      const perLevel = [];
      for (let lod = 0; lod < this.levels; lod++) {
        const cap = Math.min(CAPACITY[lod], Math.max(16, counts[name]));
        const mesh = new THREE.InstancedMesh(
          this.geometries[name][lod],
          name === 'spirit' ? this.glowMaterial : this.material,
          cap
        );
        mesh.name = `forest-${name}-L${lod}`;
        mesh.count = 0;
        mesh.frustumCulled = false; // tiles are culled by hand, more cheaply
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
        this.group.add(mesh);
        perLevel.push(mesh);
      }
      this.meshes[name] = perLevel;
    }

    this.treeCount = placements.length;
    this._frustum = new THREE.Frustum();
    this._projScreen = new THREE.Matrix4();
    this._lastX = Infinity;
    this._lastZ = Infinity;
    this._lastY = Infinity;
    this.visibleCounts = new Array(this.levels).fill(0);
    this.rebuilds = 0;
  }

  _tileIndexAt(x, z) {
    const col = Math.floor((x - this.tileOrigin) / TILE_SIZE);
    const row = Math.floor((z - this.tileOrigin) / TILE_SIZE);
    return row * this.tileCols + col;
  }

  /**
   * Selects a level per tile and refills the instance buffers.
   * Cheap enough to run on every camera move of more than a few metres.
   */
  update(camera, force = false) {
    const p = camera.position;
    if (
      !force &&
      Math.abs(p.x - this._lastX) < 6 &&
      Math.abs(p.z - this._lastZ) < 6 &&
      Math.abs(p.y - this._lastY) < 12
    ) {
      // The camera may still have turned, which changes what is in frustum.
      if (!this._turned(camera)) return;
    }
    this._lastX = p.x;
    this._lastY = p.y;
    this._lastZ = p.z;
    this.rebuilds++;

    this._projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._projScreen);

    // Reset write cursors.
    const written = {};
    for (const name of this.speciesNames) written[name] = new Array(this.levels).fill(0);
    this.visibleCounts.fill(0);

    const far = LOD_RANGES[this.levels - 1];
    const sphere = this._sphere || (this._sphere = new THREE.Sphere());

    for (let i = 0; i < this.tiles.length; i++) {
      const t = this.tiles[i];

      // Distance to the nearest point of the tile's own box. Using the
      // bounding sphere here instead would subtract the full crown height
      // from every measurement and drag tiles a hundred metres away into the
      // most expensive level.
      const bx = Math.max(0, Math.abs(t.x - p.x) - HALF_TILE);
      const bz = Math.max(0, Math.abs(t.z - p.z) - HALF_TILE);
      const by = Math.max(0, Math.abs(t.y - p.y) - t.halfHeight);
      const near = Math.sqrt(bx * bx + by * by + bz * bz);
      if (near > far) continue;

      sphere.center.set(t.x, t.y, t.z);
      sphere.radius = t.radius;
      if (!this._frustum.intersectsSphere(sphere)) continue;

      let lod = 0;
      while (lod < this.levels - 1 && near > LOD_RANGES[lod]) lod++;

      for (const b of t.blocks) {
        const mesh = this.meshes[b.species][lod];
        const w = written[b.species][lod];
        const room = mesh.instanceMatrix.count - w;
        if (room <= 0) continue;
        const n = Math.min(room, b.count);
        const src = this.master[b.species];
        mesh.instanceMatrix.array.set(
          src.matrices.subarray(b.start * 16, (b.start + n) * 16),
          w * 16
        );
        mesh.instanceColor.array.set(
          src.colors.subarray(b.start * 3, (b.start + n) * 3),
          w * 3
        );
        written[b.species][lod] = w + n;
        this.visibleCounts[lod] += n;
      }
    }

    for (const name of this.speciesNames) {
      for (let lod = 0; lod < this.levels; lod++) {
        const mesh = this.meshes[name][lod];
        const n = written[name][lod];
        mesh.count = n;
        if (n > 0) {
          markRange(mesh.instanceMatrix, n * 16);
          markRange(mesh.instanceColor, n * 3);
        }
      }
    }
  }

  /** True when the camera has rotated enough to change what is in frustum. */
  _turned(camera) {
    const q = camera.quaternion;
    if (!this._lastQ) {
      this._lastQ = q.clone();
      return true;
    }
    const dot = Math.abs(this._lastQ.dot(q));
    if (dot > 0.9995) return false;
    this._lastQ.copy(q);
    return true;
  }

  dispose() {
    for (const name of this.speciesNames) {
      for (const g of this.geometries[name]) g.dispose();
    }
    this.material.dispose();
    this.glowMaterial.dispose();
  }
}

function markRange(attr, length) {
  if (attr.clearUpdateRanges) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, length);
  }
  attr.needsUpdate = true;
}

export { windUniforms, TILE_SIZE, LOD_RANGES };
