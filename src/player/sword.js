/**
 * The flying sword (御剑) and its light trail.
 *
 * Sheathed, it drifts at the player's back. Summoned, it grows, levels out
 * underfoot and leaves a ribbon of light across the valley.
 */

import * as THREE from 'three';
import { Ribbon } from './ribbon.js';
import { getTextures } from '../world/textures.js';

const BLADE_LENGTH = 1.55;
const HALF_WIDTH = 0.055;
const HALF_THICK = 0.017;
const ROWS = 20;

/** Full width most of the way, then a long elegant taper to the point. */
function widthAt(t) {
  const taper = t < 0.72 ? 1 - t * 0.14 : (1 - t) / 0.28;
  return HALF_WIDTH * Math.max(0.0, taper) * (0.82 + 0.18 * Math.sin(t * Math.PI));
}

function thickAt(t) {
  return HALF_THICK * Math.max(0.05, 1 - t * 0.75);
}

/**
 * Blade pointing along +Z, tip at z = length.
 *
 * The section is an eight-point fullered diamond rather than a plain one: a
 * pair of ridges either side of a shallow central groove. Two extra pairs of
 * vertices per ring buy a blade that catches light in three distinct bands
 * down its length instead of one flat facet.
 */
function buildBladeGeometry(length = BLADE_LENGTH) {
  const positions = [];
  const normals = [];

  // Section outline as (acrossFactor, upFactor) pairs, running from the left
  // edge over the top to the right edge, then back under.
  const section = [
    [-1.0, 0.0], [-0.62, 0.92], [-0.26, 0.48], [0.0, 0.62],
    [0.26, 0.48], [0.62, 0.92], [1.0, 0.0],
    [0.62, -0.92], [0.26, -0.48], [0.0, -0.62], [-0.26, -0.48], [-0.62, -0.92],
  ];
  const ring = section.length;

  for (let i = 0; i <= ROWS; i++) {
    const t = i / ROWS;
    const z = t * length;
    const w = widthAt(t);
    const th = thickAt(t);
    for (const [ax, uy] of section) {
      positions.push(ax * w, uy * th, z);
    }
    // Normals from the section outline: the average of the two adjacent edge
    // normals, which keeps the fuller shaded as a groove rather than a crease.
    for (let j = 0; j < ring; j++) {
      const prev = section[(j - 1 + ring) % ring];
      const next = section[(j + 1) % ring];
      const cur = section[j];
      let nx = 0, ny = 0;
      for (const [a, b] of [[prev, cur], [cur, next]]) {
        const ex = (b[0] - a[0]) * w;
        const ey = (b[1] - a[1]) * th;
        nx += ey;
        ny += -ex;
      }
      const l = Math.hypot(nx, ny) || 1;
      normals.push(nx / l, ny / l, 0.08);
    }
  }

  const indices = [];
  for (let i = 0; i < ROWS; i++) {
    for (let j = 0; j < ring; j++) {
      const j2 = (j + 1) % ring;
      const a = i * ring + j;
      const b = i * ring + j2;
      const c = (i + 1) * ring + j;
      const d = (i + 1) * ring + j2;
      indices.push(a, c, d, a, d, b);
    }
  }
  // Cap the heel so the blade is closed.
  for (let j = 1; j < ring - 1; j++) indices.push(0, j + 1, j);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * A narrow band of light laid into the fuller on each face. Built from the
 * same taper functions as the blade so it follows the groove all the way to
 * the point instead of poking through it.
 */
function buildInlayGeometry(length = BLADE_LENGTH) {
  const positions = [];
  const normals = [];
  const indices = [];

  for (const sign of [1, -1]) {
    const base = positions.length / 3;
    for (let i = 0; i <= ROWS; i++) {
      const t = i / ROWS;
      const z = 0.04 + t * (length * 0.9);
      const tt = z / length;
      const w = widthAt(tt) * 0.22;
      const h = thickAt(tt) * 0.66 * sign;
      positions.push(-w, h, z, w, h, z);
      normals.push(0, sign, 0, 0, sign, 0);
    }
    for (let i = 0; i < ROWS; i++) {
      const a = base + i * 2;
      if (sign > 0) indices.push(a, a + 2, a + 3, a, a + 3, a + 1);
      else indices.push(a, a + 3, a + 2, a, a + 1, a + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

export class Sword {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'sword';

    // Standard rather than Lambert so the blade has an actual highlight.
    // Metalness stays low: there is no environment map in this scene, and a
    // fully metallic surface with nothing to reflect renders black.
    this.bladeMat = new THREE.MeshStandardMaterial({
      color: 0xdff1fa,
      roughness: 0.16,
      metalness: 0.45,
      emissive: new THREE.Color(0x3fa7c8),
      emissiveIntensity: 0.85,
      fog: true,
    });
    this.inlayMat = new THREE.MeshBasicMaterial({
      color: 0x9fe8ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.auraMat = new THREE.MeshBasicMaterial({
      color: 0x7fd8ff,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd8b874,
      roughness: 0.26,
      metalness: 0.55,
      emissive: new THREE.Color(0x3a2d12),
      emissiveIntensity: 0.45,
      fog: true,
    });
    const jadeMat = new THREE.MeshStandardMaterial({
      color: 0x4f9e86,
      roughness: 0.22,
      metalness: 0.1,
      emissive: new THREE.Color(0x12332b),
      emissiveIntensity: 0.6,
      fog: true,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x27304a,
      roughness: 0.78,
      metalness: 0.0,
      fog: true,
    });
    const cordMat = new THREE.MeshStandardMaterial({
      color: 0x1b2438,
      roughness: 0.9,
      metalness: 0.0,
      fog: true,
    });

    const bladeGeo = buildBladeGeometry();
    this.blade = new THREE.Mesh(bladeGeo, this.bladeMat);
    this.blade.name = 'blade';
    this.root.add(this.blade);

    this.inlay = new THREE.Mesh(buildInlayGeometry(), this.inlayMat);
    this.inlay.renderOrder = 2;
    this.root.add(this.inlay);

    this.aura = new THREE.Mesh(bladeGeo, this.auraMat);
    this.aura.scale.set(2.6, 3.4, 1.005);
    this.aura.renderOrder = 3;
    this.root.add(this.aura);

    // --- hilt ---------------------------------------------------------
    // A swept crescent guard cupping back toward the hand, rather than the
    // slab of a box.
    const guard = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.016, 8, 24, Math.PI), goldMat);
    guard.rotation.x = Math.PI / 2;
    guard.position.z = -0.012;
    guard.scale.set(1, 1, 0.68);
    this.root.add(guard);

    // Collar where the blade enters the guard.
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.038, 0.05, 12), goldMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.z = 0.012;
    this.root.add(collar);

    for (const side of [1, -1]) {
      const quillon = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.05, 8), goldMat);
      quillon.rotation.z = side * Math.PI * 0.5;
      quillon.position.set(side * 0.108, 0, -0.012);
      this.root.add(quillon);
    }

    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.26, 12), gripMat);
    grip.rotation.x = Math.PI / 2;
    grip.position.z = -0.18;
    this.root.add(grip);

    // Cord wrap: a run of small rings down the grip.
    for (let i = 0; i < 7; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0245, 0.0055, 5, 12), cordMat);
      ring.position.z = -0.075 - i * 0.035;
      ring.rotation.y = i * 0.4;
      this.root.add(ring);
    }

    // Pommel: a jade disc capped in gold.
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.022, 16), jadeMat);
    disc.rotation.x = Math.PI / 2;
    disc.position.z = -0.312;
    this.root.add(disc);

    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 10), goldMat);
    cap.scale.set(1, 1, 0.7);
    cap.position.z = -0.332;
    this.root.add(cap);

    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.005, 6, 12), goldMat);
    loop.position.z = -0.348;
    this.root.add(loop);

    // Tassel at the pommel.
    this.tassel = new Ribbon({
      segments: 14,
      length: 0.54,
      width: 0.075,
      color: 0xc2434f,
      waveFreq: 4.6,
      waveSpeed: 4.0,
    });
    this.root.add(this.tassel.mesh);

    this.materials = [
      this.bladeMat, this.inlayMat, this.auraMat,
      goldMat, jadeMat, gripMat, cordMat,
    ];
    this._v = new THREE.Vector3();
    this._flow = new THREE.Vector3();
  }

  /**
   * @param {number} time
   * @param {number} charge 0 = sheathed and dim, 1 = fully summoned
   * @param {number} speed  flight speed, drives the aura and tassel
   */
  update(time, charge, speed) {
    const pulse = 0.78 + Math.sin(time * 2.4) * 0.12;
    this.bladeMat.emissiveIntensity = (0.35 + charge * 1.5) * pulse;
    this.inlayMat.opacity = (0.2 + charge * 0.75) * pulse;
    this.auraMat.opacity = (0.06 + charge * 0.3) * pulse;
    const flare = 1 + charge * 0.6 + Math.min(1, speed / 70) * 0.5;
    this.aura.scale.set(2.6 * flare, 3.4 * flare, 1.005);

    const streaming = Math.min(1, speed / 45);
    this._flow.set(0, -0.6, -1).lerp(this._v.set(0, 0.05, -1), streaming).normalize();
    this.tassel.update(
      time,
      this._v.set(0, 0, -0.36),
      this._flow,
      0.05 + streaming * 0.07,
      1 + streaming * 1.3
    );
  }
}

/* ------------------------------------------------------------------ *
 * Light trail
 * ------------------------------------------------------------------ */

export class SwordTrail {
  constructor({ samples = 46, width = 0.55 } = {}) {
    this.samples = samples;
    this.width = width;
    this.points = [];
    for (let i = 0; i < samples; i++) this.points.push(new THREE.Vector3());
    this.filled = 0;

    const n = samples;
    const positions = new Float32Array(n * 2 * 3);
    const colors = new Float32Array(n * 2 * 3);
    const uvs = new Float32Array(n * 2 * 2);
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      uvs[(i * 2) * 2] = u;
      uvs[(i * 2) * 2 + 1] = 0;
      uvs[(i * 2 + 1) * 2] = u;
      uvs[(i * 2 + 1) * 2 + 1] = 1;
    }
    const indices = new Uint16Array((n - 1) * 6);
    let k = 0;
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2;
      indices[k++] = a;
      indices[k++] = a + 1;
      indices[k++] = a + 3;
      indices[k++] = a;
      indices[k++] = a + 3;
      indices[k++] = a + 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);

    this.geometry = geo;
    this.material = new THREE.MeshBasicMaterial({
      map: getTextures().trail,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    this.mesh.name = 'sword-trail';
    this.mesh.visible = false;

    this._dir = new THREE.Vector3();
    this._toCam = new THREE.Vector3();
    this._side = new THREE.Vector3();
    this._color = new THREE.Color(0x8fe0ff);
    this._hot = new THREE.Color(0xffffff);
    this._scratch = new THREE.Color();
  }

  /** Snaps the whole history to one point — call when the sword teleports. */
  reset(pos) {
    for (const p of this.points) p.copy(pos);
    this.filled = this.samples;
  }

  /**
   * @param {THREE.Vector3} pos      current sword position
   * @param {THREE.Vector3} camPos   used to billboard the ribbon
   * @param {number} intensity       0 hides the trail, 1 is full brightness
   */
  update(pos, camPos, intensity) {
    // Shift the ring buffer (cheap at this size) and append.
    for (let i = this.points.length - 1; i > 0; i--) this.points[i].copy(this.points[i - 1]);
    this.points[0].copy(pos);

    if (intensity <= 0.001) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;

    const pos3 = this.geometry.attributes.position.array;
    const col3 = this.geometry.attributes.color.array;
    const n = this.samples;

    for (let i = 0; i < n; i++) {
      const p = this.points[i];
      const prev = this.points[Math.max(0, i - 1)];
      const next = this.points[Math.min(n - 1, i + 1)];
      this._dir.subVectors(next, prev);
      if (this._dir.lengthSq() < 1e-8) this._dir.set(0, 0, 1);
      this._dir.normalize();

      this._toCam.subVectors(camPos, p).normalize();
      this._side.crossVectors(this._dir, this._toCam);
      if (this._side.lengthSq() < 1e-8) this._side.set(1, 0, 0);
      this._side.normalize();

      const u = i / (n - 1);
      // Wide and bright at the sword, tapering to nothing behind.
      const w = this.width * (1 - u) * (0.35 + 0.65 * Math.sin((1 - u) * Math.PI * 0.6));
      const fade = Math.pow(1 - u, 1.7) * intensity;

      const i0 = i * 2 * 3;
      pos3[i0] = p.x - this._side.x * w;
      pos3[i0 + 1] = p.y - this._side.y * w;
      pos3[i0 + 2] = p.z - this._side.z * w;
      pos3[i0 + 3] = p.x + this._side.x * w;
      pos3[i0 + 4] = p.y + this._side.y * w;
      pos3[i0 + 5] = p.z + this._side.z * w;

      // Reuse one scratch colour; cloning here would allocate a few dozen
      // objects every frame the sword is drawn.
      this._scratch.copy(this._color).lerp(this._hot, Math.pow(1 - u, 3));
      for (const j of [0, 1]) {
        const ci = (i * 2 + j) * 3;
        col3[ci] = this._scratch.r * fade;
        col3[ci + 1] = this._scratch.g * fade;
        col3[ci + 2] = this._scratch.b * fade;
      }
    }

    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ *
 * Summon burst
 * ------------------------------------------------------------------ */

export class SummonBurst {
  constructor() {
    const tex = getTextures();
    this.material = new THREE.MeshBasicMaterial({
      map: tex.ring,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      color: 0x9fe4ff,
      fog: false,
    });
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'summon-burst';
    this.mesh.visible = false;
    this.mesh.renderOrder = 21;
    this.mesh.frustumCulled = false;
    this.t = 1;
  }

  fire(position) {
    this.mesh.position.copy(position);
    this.t = 0;
    this.mesh.visible = true;
  }

  update(dt) {
    if (this.t >= 1) {
      this.mesh.visible = false;
      return;
    }
    this.t = Math.min(1, this.t + dt * 1.35);
    const e = 1 - Math.pow(1 - this.t, 3);
    const s = 1 + e * 11;
    this.mesh.scale.set(s, 1, s);
    this.material.opacity = (1 - this.t) * 0.85;
    this.mesh.position.y += dt * 1.2;
  }
}
