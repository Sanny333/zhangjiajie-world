/**
 * Solid things you cannot walk through.
 *
 * Trunks, fallen timber and boulders — not leaves, ferns or grass, which you
 * should be able to push straight through. Every obstacle is reduced to an
 * upright capsule-ish cylinder (centre, radius, and the span of height it
 * occupies), which is all the fidelity a 0.4 m-wide character can tell apart
 * and all that can be afforded for a hundred and fifty thousand of them.
 *
 * Stored in a flat uniform grid built once: counts, a prefix sum, then the
 * indices. A Map of arrays is the obvious structure and costs several times
 * the memory and a great deal more pressure on the collector.
 */

import { SPECIES } from './tree.js';

/** Grid cell edge, metres. Roughly the spacing of trees in thick forest. */
const CELL = 6;

export class ObstacleField {
  /**
   * @param {number} halfSize half-extent of the world, metres
   */
  constructor(halfSize) {
    this.origin = -halfSize;
    this.cols = Math.ceil((halfSize * 2) / CELL);
    this._pending = [];
    this.count = 0;
    this.built = false;
  }

  /**
   * Adds an upright cylinder.
   * @param {number} x @param {number} z
   * @param {number} radius
   * @param {number} y0 bottom of the solid part
   * @param {number} y1 top of it
   */
  add(x, z, radius, y0, y1) {
    this._pending.push(x, z, radius, y0, y1);
    this.count++;
  }

  /**
   * Adds a horizontal capsule as a short run of cylinders — fallen trunks
   * lie across the ground and a single upright cylinder cannot express that.
   */
  addLying(x, z, dirX, dirZ, length, radius, y0, y1) {
    const steps = Math.max(2, Math.round(length / (radius * 2.2)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps - 0.5;
      this.add(x + dirX * length * t, z + dirZ * length * t, radius, y0, y1);
    }
  }

  /** Freezes the pending obstacles into the grid. */
  build() {
    const n = this.count;
    const src = this._pending;
    this.ox = new Float32Array(n);
    this.oz = new Float32Array(n);
    this.orad = new Float32Array(n);
    this.oy0 = new Float32Array(n);
    this.oy1 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.ox[i] = src[i * 5];
      this.oz[i] = src[i * 5 + 1];
      this.orad[i] = src[i * 5 + 2];
      this.oy0[i] = src[i * 5 + 3];
      this.oy1[i] = src[i * 5 + 4];
    }
    this._pending = null;

    const cells = this.cols * this.cols;
    const counts = new Int32Array(cells + 1);

    // Pass one: how many obstacles touch each cell.
    for (let i = 0; i < n; i++) {
      this._forCells(this.ox[i], this.oz[i], this.orad[i], (c) => counts[c + 1]++);
    }
    // Prefix sum.
    for (let c = 0; c < cells; c++) counts[c + 1] += counts[c];
    this.cellStart = counts;

    // Pass two: fill.
    const cursor = new Int32Array(cells);
    this.items = new Int32Array(counts[cells]);
    for (let i = 0; i < n; i++) {
      this._forCells(this.ox[i], this.oz[i], this.orad[i], (c) => {
        this.items[counts[c] + cursor[c]++] = i;
      });
    }

    this.built = true;
    return this;
  }

  _forCells(x, z, r, fn) {
    const i0 = Math.max(0, Math.floor((x - r - this.origin) / CELL));
    const i1 = Math.min(this.cols - 1, Math.floor((x + r - this.origin) / CELL));
    const j0 = Math.max(0, Math.floor((z - r - this.origin) / CELL));
    const j1 = Math.min(this.cols - 1, Math.floor((z + r - this.origin) / CELL));
    for (let j = j0; j <= j1; j++) {
      const row = j * this.cols;
      for (let i = i0; i <= i1; i++) fn(row + i);
    }
  }

  /**
   * True when a body of `radius` spanning `y0`..`y1` would overlap something
   * solid at (x, z).
   */
  overlaps(x, z, radius, y0, y1) {
    if (!this.built) return false;
    const i0 = Math.max(0, Math.floor((x - radius - this.origin) / CELL));
    const i1 = Math.min(this.cols - 1, Math.floor((x + radius - this.origin) / CELL));
    const j0 = Math.max(0, Math.floor((z - radius - this.origin) / CELL));
    const j1 = Math.min(this.cols - 1, Math.floor((z + radius - this.origin) / CELL));

    for (let j = j0; j <= j1; j++) {
      const row = j * this.cols;
      for (let i = i0; i <= i1; i++) {
        const c = row + i;
        const end = this.cellStart[c + 1];
        for (let k = this.cellStart[c]; k < end; k++) {
          const o = this.items[k];
          if (y1 <= this.oy0[o] || y0 >= this.oy1[o]) continue;
          const dx = x - this.ox[o];
          const dz = z - this.oz[o];
          const reach = radius + this.orad[o];
          if (dx * dx + dz * dz < reach * reach) return true;
        }
      }
    }
    return false;
  }

  /**
   * Pushes a point out of anything solid it is inside. Mutates `pos`.
   *
   * @returns {boolean} whether anything had to move
   */
  resolve(pos, radius, y0, y1, normalOut = null) {
    if (!this.built) return false;
    let moved = false;

    // Two passes: pushing clear of one trunk can put you inside its neighbour.
    for (let pass = 0; pass < 2; pass++) {
      let any = false;
      const i0 = Math.max(0, Math.floor((pos.x - radius - this.origin) / CELL));
      const i1 = Math.min(this.cols - 1, Math.floor((pos.x + radius - this.origin) / CELL));
      const j0 = Math.max(0, Math.floor((pos.z - radius - this.origin) / CELL));
      const j1 = Math.min(this.cols - 1, Math.floor((pos.z + radius - this.origin) / CELL));

      for (let j = j0; j <= j1; j++) {
        const row = j * this.cols;
        for (let i = i0; i <= i1; i++) {
          const c = row + i;
          const end = this.cellStart[c + 1];
          for (let k = this.cellStart[c]; k < end; k++) {
            const o = this.items[k];
            if (y1 <= this.oy0[o] || y0 >= this.oy1[o]) continue;
            let dx = pos.x - this.ox[o];
            let dz = pos.z - this.oz[o];
            // A whisker beyond touching, so the very next overlap test is
            // unambiguous rather than landing exactly on the boundary.
            const reach = radius + this.orad[o] + 1e-3;
            let d2 = dx * dx + dz * dz;
            if (d2 >= reach * reach) continue;

            let d = Math.sqrt(d2);
            if (d < 1e-4) {
              dx = 1;
              dz = 0;
              d = 1;
            }
            pos.x = this.ox[o] + (dx / d) * reach;
            pos.z = this.oz[o] + (dz / d) * reach;
            if (normalOut) {
              normalOut.x += dx / d;
              normalOut.z += dz / d;
            }
            any = true;
            moved = true;
          }
        }
      }
      if (!any) break;
    }
    return moved;
  }

  /** Rough memory footprint, for the diagnostics. */
  get bytes() {
    if (!this.built) return 0;
    return (
      this.ox.byteLength * 5 + this.items.byteLength + this.cellStart.byteLength
    );
  }
}

/**
 * Builds the solid world from what was actually scattered into it.
 *
 * Only things with real bulk: trunks, boulders and fallen timber. Foliage,
 * ferns, grass and flowers are deliberately absent — walking through a fern
 * is correct, walking through an oak is not.
 */
export function buildObstacleField(world, trees, solids = {}) {
  const field = new ObstacleField(world.config.halfSize + 260);

  for (const t of trees) {
    const spec = SPECIES[t.species];
    if (!spec) continue;
    // The modelled trunk radius, widened a little for the root flare.
    const r = Math.max(0.17, spec.trunk.radius * t.height * 1.4);
    // Solid up the trunk, not into the crown: branches you brush past.
    field.add(t.x, t.z, r, t.y, t.y + t.height * spec.trunk.height * 0.95);
  }

  for (const b of solids.boulders ?? []) {
    const r = 0.46 * b.s * Math.max(b.sx ?? 1, b.sz ?? 1);
    field.add(b.x, b.z, r, b.y, b.y + b.s * 0.8);
  }

  for (const l of solids.logs ?? []) {
    // The log mesh lies along its local X, so a Y rotation of t points it at
    // (cos t, 0, -sin t).
    const dirX = Math.cos(l.rotY ?? 0);
    const dirZ = -Math.sin(l.rotY ?? 0);
    const r = 0.13 * l.s;
    field.addLying(l.x, l.z, dirX, dirZ, l.s * 0.92, r, l.y - r * 0.6, l.y + r * 1.7);
  }

  // Ruins. Walls reuse the fallen-log path — a wall is a horizontal run of
  // cylinders, which is exactly what addLying already builds — so no new
  // collision primitive is needed for them.
  for (const r of solids.ruins ?? []) {
    const base = r.baseY ?? 0;
    const y0 = base + (r.y0 ?? 0);
    if (r.type === 'wall') {
      // A Y rotation of t maps +X to (cos t, 0, -sin t), and the wall piece
      // is modelled along its own X.
      const dirX = Math.cos(r.rot);
      const dirZ = -Math.sin(r.rot);
      field.addLying(r.x, r.z, dirX, dirZ, r.length, r.radius, y0, y0 + r.height);
    } else {
      field.add(r.x, r.z, r.radius, y0, y0 + r.height);
    }
  }

  return field.build();
}

export { CELL as OBSTACLE_CELL };
