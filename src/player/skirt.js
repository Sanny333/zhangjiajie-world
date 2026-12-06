/**
 * A skirt that gets out of the legs' way.
 *
 * A rigid lathe cannot work here. The thigh is 0.46 m long and swings up to
 * a radian off vertical at a sprint, which puts the knee nearly 0.4 m from
 * the hip joint — well outside any hem narrow enough to look like a robe. So
 * the leg punched through the cloth and the character read as two pieces
 * flying in loose formation.
 *
 * Instead the skirt is a ring grid rebuilt every frame. Each limb is sampled
 * as a short chain of spheres and the cloth is pushed outwards wherever one
 * of them reaches past the resting silhouette, with the displacement faded in
 * from the waist so the top stays put. The movement of the legs is then
 * *shown by the cloth* rather than in spite of it.
 *
 * It is not a cloth simulation — there is no relaxation and no collision
 * response between rings — but it is stable, costs about four thousand cheap
 * iterations a frame, and never tangles.
 */

import * as THREE from 'three';

const { clamp, lerp } = THREE.MathUtils;
const TAU = Math.PI * 2;

const ROWS = 15;
const COLS = 30;

/** Resting silhouette: waist down to the hem, flaring as it falls. */
function restRing(t) {
  return {
    y: lerp(1.085, 0.655, t),
    r: 0.214 + 0.052 * (0.32 * t + 0.68 * t * t),
  };
}

/**
 * The hem drops at the back and lifts a little at the front, so the robe is
 * not the same shape from both sides. theta is measured from +Z, which is
 * the character's back: local forward is -Z.
 */
function trainAt(theta, t) {
  const back = (1 + Math.cos(theta)) * 0.5;
  return (back * back * 0.115 - (1 - back) * 0.055) * t * t;
}

export class Skirt {
  /**
   * @param {THREE.Material} material
   * @param {object} limbs  { thigh, shin } segment lengths, metres
   */
  constructor(material, limbs = { thigh: 0.46, shin: 0.38 }) {
    this.limbs = limbs;

    const count = ROWS * COLS;
    this.positions = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const colors = new Float32Array(count * 3);

    for (let i = 0; i < ROWS; i++) {
      const t = i / (ROWS - 1);
      for (let j = 0; j < COLS; j++) {
        const k = i * COLS + j;
        uvs[k * 2] = (j / COLS) * 2.4;
        uvs[k * 2 + 1] = t * 1.5;
        // A faint vertical gradient: cloth is darker deep in its own folds.
        const shade = 1 - t * 0.14;
        colors[k * 3] = shade;
        colors[k * 3 + 1] = shade;
        colors[k * 3 + 2] = shade;
      }
    }

    const indices = [];
    for (let i = 0; i < ROWS - 1; i++) {
      for (let j = 0; j < COLS; j++) {
        const j2 = (j + 1) % COLS;
        const a = i * COLS + j;
        const b = i * COLS + j2;
        const c = (i + 1) * COLS + j;
        const d = (i + 1) * COLS + j2;
        indices.push(a, c, d, a, d, b);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    // The skirt never leaves the character, who is culled as a whole.
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.75, 0), 1.6);
    this.geometry = geo;

    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.name = 'skirt';
    this.mesh.frustumCulled = false;

    // Scratch: six spheres per leg, (x, y, z, radius).
    this._samples = [new Float32Array(24), new Float32Array(24)];
    this._sway = new THREE.Vector3();
    /**
     * Per-ring horizontal lag, (x, z) each.
     *
     * Each ring chases the one above it rather than all of them tracking the
     * body together, which is the difference between cloth and a traffic
     * cone: the displacement arrives at the hem a beat after the waist, so
     * the skirt trails, overshoots, and settles.
     */
    this._lag = new Float32Array(ROWS * 2);
    this._flare = 0;
    this._p = new THREE.Vector3();
    /** Hem positions, so trim and panels can follow the deformed edge. */
    this.hem = [];
    for (let j = 0; j < COLS; j++) this.hem.push(new THREE.Vector3());

    this.writeRest();
  }

  get cols() {
    return COLS;
  }

  /** Lay the skirt out in its resting shape, before any animation runs. */
  writeRest() {
    const pos = this.positions;
    for (let i = 0; i < ROWS; i++) {
      const t = i / (ROWS - 1);
      const ring = restRing(t);
      for (let j = 0; j < COLS; j++) {
        const theta = (j / COLS) * TAU;
        const k = (i * COLS + j) * 3;
        pos[k] = Math.sin(theta) * ring.r;
        pos[k + 1] = ring.y - 0.92 - trainAt(theta, t);
        pos[k + 2] = Math.cos(theta) * ring.r;
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }

  /**
   * Walk one leg's joint chain and drop spheres along it, expressed in the
   * hips' own space. Using the joints' local matrices rather than rebuilding
   * the rotations by hand keeps this honest about Euler order.
   */
  _sampleLeg(leg, out) {
    leg.hip.updateMatrix();
    leg.knee.updateMatrix();
    const { thigh, shin } = this.limbs;
    const p = this._p;
    let n = 0;

    const put = (radius) => {
      out[n++] = p.x;
      out[n++] = p.y;
      out[n++] = p.z;
      out[n++] = radius;
    };

    // Hip joint, then down the thigh.
    p.set(0, 0, 0).applyMatrix4(leg.hip.matrix);
    put(0.1);
    for (const u of [0.4, 0.75, 1.0]) {
      p.set(0, -thigh * u, 0).applyMatrix4(leg.hip.matrix);
      put(0.092);
    }
    // Down the shin: knee-local, then hip-local, then hips-local.
    for (const u of [0.55, 1.0]) {
      p.set(0, -shin * u, 0).applyMatrix4(leg.knee.matrix).applyMatrix4(leg.hip.matrix);
      put(0.072);
    }
  }

  /**
   * @param {number} dt
   * @param {object} s
   * @param {object} s.legL   { hip, knee }
   * @param {object} s.legR
   * @param {number} s.speed  metres per second, drives the trailing sway
   * @param {number} s.time
   * @param {number} [s.swimming]
   */
  update(dt, s) {
    this._sampleLeg(s.legL, this._samples[0]);
    this._sampleLeg(s.legR, this._samples[1]);

    // Body space: -Z is the front, so travelling forward drags the cloth
    // toward +Z. In water it billows rather than streams.
    const pace = s.swimming ? 0.25 : Math.min(1, s.speed / 11);
    const drift = s.swimming ? 0.05 : pace * 0.1;
    this._sway.z += (drift - this._sway.z) * Math.min(1, dt * 5);
    this._sway.x += (Math.sin(s.time * 0.9) * 0.016 - this._sway.x) * Math.min(1, dt * 3);

    // Moving opens the skirt a little, as air gets under it.
    this._flare += (pace * 0.045 - this._flare) * Math.min(1, dt * 3);

    // Walk the lag down the rings. Lower rings chase more slowly, so the
    // displacement travels down the cloth instead of arriving everywhere at
    // once.
    const lag = this._lag;
    lag[0] = this._sway.x;
    lag[1] = this._sway.z;
    for (let i = 1; i < ROWS; i++) {
      const k = Math.min(1, dt * (13 - i * 0.62));
      lag[i * 2] += (lag[(i - 1) * 2] - lag[i * 2]) * k;
      lag[i * 2 + 1] += (lag[(i - 1) * 2 + 1] - lag[i * 2 + 1]) * k;
    }

    const pos = this.positions;
    const wind = s.time * 1.7;

    for (let i = 0; i < ROWS; i++) {
      const t = i / (ROWS - 1);
      const ring = restRing(t);
      const localY = ring.y - 0.92;
      // Only the free part of the skirt moves; the waistband does not.
      const give = clamp((t - 0.08) / 0.5, 0, 1);
      const give2 = give * give;

      for (let j = 0; j < COLS; j++) {
        const theta = (j / COLS) * TAU;
        const dx = Math.sin(theta);
        const dz = Math.cos(theta);

        // How far does any limb reach outward along this bearing, at this
        // height? Each sample is treated as a sphere; the cloth takes the
        // furthest one.
        let push = 0;
        for (let L = 0; L < 2; L++) {
          const sm = this._samples[L];
          for (let o = 0; o < 24; o += 4) {
            const sx = sm[o];
            const sy = sm[o + 1];
            const sz = sm[o + 2];
            const sr = sm[o + 3];

            const dy = Math.abs(localY - sy);
            const band = sr + 0.14;
            if (dy > band) continue;

            const radial = sx * dx + sz * dz;
            if (radial < 0) continue;
            const ox = sx - radial * dx;
            const oz = sz - radial * dz;
            const lateral = Math.sqrt(ox * ox + oz * oz);
            const spread = sr * 2.3;
            if (lateral > spread) continue;

            // Smooth both falloffs: a linear one leaves a visible crease
            // where the influence of a limb stops.
            const lt = 1 - lateral / spread;
            const side = lt * lt * (3 - 2 * lt);
            const ft = 1 - dy / band;
            const fall = ft * ft * (3 - 2 * ft);
            const reach = radial + sr * (0.55 + side * 0.9);
            const want = (reach - ring.r) * fall * side;
            if (want > push) push = want;
          }
        }
        push *= give2;

        // Folds travel down the cloth as well as around it, so the surface
        // is never a dead lathe.
        const fold =
          Math.sin(theta * 3 + wind - t * 2.6) * 0.015 +
          Math.sin(theta * 5 - wind * 0.7 + t * 1.8) * 0.008 +
          Math.sin(theta * 8 + wind * 0.45) * 0.004;

        const r = ring.r + push + (fold + this._flare) * give;
        const k = (i * COLS + j) * 3;
        pos[k] = dx * r + lag[i * 2] * give2;
        // Cloth rides up where it is pushed out, and the back hem trails.
        pos[k + 1] = localY - trainAt(theta, t) + push * 0.22 + fold * give * 0.5;
        pos[k + 2] = dz * r + lag[i * 2 + 1] * give2;

        if (i === ROWS - 1) this.hem[j].set(pos[k], pos[k + 1], pos[k + 2]);
      }
    }

    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }

  dispose() {
    this.geometry.dispose();
  }
}
