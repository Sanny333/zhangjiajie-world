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

/** Diamond-section blade pointing along +Z, tip at z = length. */
function buildBladeGeometry(length = BLADE_LENGTH, halfWidth = 0.055, halfThick = 0.016) {
  const rows = 12;
  const ringCount = rows + 1;
  const positions = [];
  const normals = [];

  const widthAt = (t) => {
    // Full width most of the way, then a long elegant taper to the point.
    const taper = t < 0.72 ? 1 - t * 0.14 : (1 - t) / 0.28;
    return halfWidth * Math.max(0.0, taper) * (0.82 + 0.18 * Math.sin(t * Math.PI));
  };
  const thickAt = (t) => halfThick * Math.max(0.05, 1 - t * 0.75);

  for (let i = 0; i < ringCount; i++) {
    const t = i / rows;
    const z = t * length;
    const w = widthAt(t);
    const th = thickAt(t);
    // left, top-ridge, right, bottom-ridge
    const ring = [
      [-w, 0, z],
      [0, th, z],
      [w, 0, z],
      [0, -th, z],
    ];
    for (const p of ring) positions.push(p[0], p[1], p[2]);
    const nrm = [
      [-1, 0.25, 0],
      [0, 1, 0.1],
      [1, 0.25, 0],
      [0, -1, 0.1],
    ];
    for (const n of nrm) {
      const l = Math.hypot(n[0], n[1], n[2]);
      normals.push(n[0] / l, n[1] / l, n[2] / l);
    }
  }

  const indices = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < 4; j++) {
      const j2 = (j + 1) % 4;
      const a = i * 4 + j;
      const b = i * 4 + j2;
      const c = (i + 1) * 4 + j;
      const d = (i + 1) * 4 + j2;
      indices.push(a, c, d, a, d, b);
    }
  }
  // Cap the heel so the blade is closed.
  indices.push(0, 2, 1, 0, 3, 2);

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

    this.bladeMat = new THREE.MeshLambertMaterial({
      color: 0xd8ecf6,
      emissive: new THREE.Color(0x3fa7c8),
      emissiveIntensity: 0.85,
      fog: true,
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
    const goldMat = new THREE.MeshLambertMaterial({
      color: 0xc8a96a,
      emissive: new THREE.Color(0x3a2d12),
      emissiveIntensity: 0.5,
      fog: true,
    });
    const gripMat = new THREE.MeshLambertMaterial({ color: 0x27304a, fog: true });

    const bladeGeo = buildBladeGeometry();
    this.blade = new THREE.Mesh(bladeGeo, this.bladeMat);
    this.blade.name = 'blade';
    this.root.add(this.blade);

    this.aura = new THREE.Mesh(bladeGeo, this.auraMat);
    this.aura.scale.set(2.6, 3.4, 1.005);
    this.aura.renderOrder = 3;
    this.root.add(this.aura);

    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.045, 0.05), goldMat);
    guard.position.z = -0.025;
    this.root.add(guard);

    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.026, 0.26, 8), gripMat);
    grip.rotation.x = Math.PI / 2;
    grip.position.z = -0.18;
    this.root.add(grip);

    const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.034, 10, 8), goldMat);
    pommel.position.z = -0.32;
    this.root.add(pommel);

    // Tassel at the pommel.
    this.tassel = new Ribbon({
      segments: 12,
      length: 0.52,
      width: 0.07,
      color: 0xc2434f,
      waveFreq: 4.6,
      waveSpeed: 4.0,
    });
    this.root.add(this.tassel.mesh);

    this.materials = [this.bladeMat, this.auraMat, goldMat, gripMat];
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
    this.auraMat.opacity = (0.06 + charge * 0.3) * pulse;
    const flare = 1 + charge * 0.6 + Math.min(1, speed / 70) * 0.5;
    this.aura.scale.set(2.6 * flare, 3.4 * flare, 1.005);

    const streaming = Math.min(1, speed / 45);
    this._flow.set(0, -0.6, -1).lerp(this._v.set(0, 0.05, -1), streaming).normalize();
    this.tassel.update(
      time,
      this._v.set(0, 0, -0.34),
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
