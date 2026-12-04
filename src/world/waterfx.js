/**
 * Breaking the surface: splash rings, droplets, and the look of being under
 * the water.
 *
 * The underwater effect is done by bending the scene's own fog rather than by
 * adding a post-processing pass — water really is just very dense, very blue
 * fog, and doing it that way costs nothing and composites correctly with
 * everything already in the scene.
 */

import * as THREE from 'three';
import { getTextures } from './textures.js';

const RING_POOL = 6;
const DROPLETS = 90;

const UNDERWATER_FOG = new THREE.Color(0x11454f);
const UNDERWATER_DENSITY = 0.055;

export class WaterFx {
  constructor(scene, { water = null } = {}) {
    this.scene = scene;
    this.water = water;
    this.group = new THREE.Group();
    this.group.name = 'water-fx';
    scene.add(this.group);

    const tex = getTextures();

    // --- expanding rings on the surface ---------------------------
    this.ringMaterial = new THREE.MeshBasicMaterial({
      map: tex.ring,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      color: 0xdff2f4,
      fog: true,
    });
    const ringGeo = new THREE.PlaneGeometry(1, 1);
    ringGeo.rotateX(-Math.PI / 2);

    this.rings = [];
    for (let i = 0; i < RING_POOL; i++) {
      const mesh = new THREE.Mesh(ringGeo, this.ringMaterial.clone());
      mesh.name = 'splash-ring';
      mesh.visible = false;
      mesh.renderOrder = 6;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.rings.push({ mesh, t: 1, size: 1, life: 1 });
    }

    // --- droplets ---------------------------------------------------
    const positions = new Float32Array(DROPLETS * 3);
    const alphas = new Float32Array(DROPLETS);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);

    this.dropletUniforms = {
      uMap: { value: tex.glow },
      uSize: { value: 26 },
      uColor: { value: new THREE.Color(0xe8f6f8) },
    };
    const dropletMat = new THREE.ShaderMaterial({
      uniforms: this.dropletUniforms,
      vertexShader: /* glsl */ `
        attribute float alpha;
        uniform float uSize;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(uSize * (90.0 / max(-mv.z, 1.0)), 1.0, 40.0);
          vAlpha = alpha;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uMap;
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.01) discard;
          vec4 t = texture2D(uMap, gl_PointCoord);
          gl_FragColor = vec4(uColor * t.rgb, t.a * vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      fog: false,
    });
    this.droplets = new THREE.Points(geo, dropletMat);
    this.droplets.name = 'splash-droplets';
    this.droplets.frustumCulled = false;
    this.group.add(this.droplets);

    this.dropletState = [];
    for (let i = 0; i < DROPLETS; i++) {
      this.dropletState.push({ vx: 0, vy: 0, vz: 0, life: 0 });
    }
    this._nextDroplet = 0;

    // --- fog, saved so it can be restored -----------------------------
    this.baseFog = scene.fog
      ? { color: scene.fog.color.clone(), density: scene.fog.density }
      : null;
    this.submersion = 0;
    this._rand = () => Math.random();
  }

  /**
   * Breaks the surface.
   * @param {number} strength roughly the entry speed in m/s
   */
  splash(x, y, z, strength = 4) {
    const power = THREE.MathUtils.clamp(strength / 12, 0.25, 1.6);

    // Two rings: a quick bright one and a slower wide one.
    this._ring(x, y, z, 2.2 + power * 4, 0.75 + power * 0.25, 0.9);
    this._ring(x, y, z, 4.5 + power * 9, 1.5 + power * 0.6, 0.45);

    const count = Math.round(14 + power * 34);
    for (let i = 0; i < count; i++) {
      const d = this.dropletState[this._nextDroplet];
      const idx = this._nextDroplet;
      this._nextDroplet = (this._nextDroplet + 1) % DROPLETS;
      const a = this._rand() * Math.PI * 2;
      const spread = 1.2 + power * 3.2;
      d.vx = Math.cos(a) * this._rand() * spread;
      d.vz = Math.sin(a) * this._rand() * spread;
      d.vy = 2.2 + this._rand() * (2.5 + power * 5);
      d.life = 1;
      const pos = this.droplets.geometry.attributes.position.array;
      pos[idx * 3] = x + Math.cos(a) * 0.3;
      pos[idx * 3 + 1] = y + 0.1;
      pos[idx * 3 + 2] = z + Math.sin(a) * 0.3;
    }
  }

  /** A small ring, for the wake of something moving at the surface. */
  ripple(x, y, z, size = 1.6) {
    this._ring(x, y, z, size, 1.1, 0.28);
  }

  _ring(x, y, z, size, life, opacity) {
    let slot = this.rings.find((r) => r.t >= 1);
    if (!slot) slot = this.rings.reduce((a, b) => (a.t > b.t ? a : b));
    slot.t = 0;
    slot.size = size;
    slot.life = life;
    slot.opacity = opacity;
    slot.mesh.position.set(x, y + 0.06, z);
    slot.mesh.visible = true;
  }

  /**
   * @param {number} dt
   * @param {THREE.Camera} camera
   * @param {object} world
   * @returns {number} how submerged the camera is, 0 to 1
   */
  update(dt, camera, world) {
    // --- rings ------------------------------------------------------
    for (const r of this.rings) {
      if (r.t >= 1) {
        r.mesh.visible = false;
        continue;
      }
      r.t = Math.min(1, r.t + dt / r.life);
      const e = 1 - Math.pow(1 - r.t, 2.4);
      const s = 0.6 + e * r.size;
      r.mesh.scale.set(s, 1, s);
      r.mesh.material.opacity = (1 - r.t) * r.opacity;
    }

    // --- droplets ----------------------------------------------------
    const pos = this.droplets.geometry.attributes.position.array;
    const alpha = this.droplets.geometry.attributes.alpha.array;
    let anyAlive = false;
    for (let i = 0; i < DROPLETS; i++) {
      const d = this.dropletState[i];
      if (d.life <= 0) {
        alpha[i] = 0;
        continue;
      }
      anyAlive = true;
      d.life -= dt * 1.5;
      d.vy -= 19 * dt;
      pos[i * 3] += d.vx * dt;
      pos[i * 3 + 1] += d.vy * dt;
      pos[i * 3 + 2] += d.vz * dt;
      alpha[i] = Math.max(0, d.life);
    }
    this.droplets.geometry.attributes.position.needsUpdate = true;
    this.droplets.geometry.attributes.alpha.needsUpdate = true;
    this.droplets.visible = anyAlive;

    // --- underwater ---------------------------------------------------
    const surface = world.waterLevelAt(camera.position.x, camera.position.z);
    const bed = world.terrainHeight(camera.position.x, camera.position.z);
    const hasWater = surface - bed > 0.3;
    const target =
      hasWater && camera.position.y < surface
        ? THREE.MathUtils.clamp((surface - camera.position.y) / 1.2, 0, 1)
        : 0;
    // Ease it so breaking the surface is a swell rather than a switch.
    this.submersion += (target - this.submersion) * Math.min(1, dt * 9);
    if (this.submersion < 0.002) this.submersion = 0;

    if (this.baseFog && this.scene.fog) {
      this.scene.fog.color.copy(this.baseFog.color).lerp(UNDERWATER_FOG, this.submersion);
      this.scene.fog.density = THREE.MathUtils.lerp(
        this.baseFog.density,
        UNDERWATER_DENSITY,
        this.submersion
      );
      // The water surfaces do their own fog in a shader, so they need telling.
      if (this.water) {
        for (const m of this.water.materials) {
          if (!m.uniforms || !m.uniforms.uFogColor) continue;
          m.uniforms.uFogColor.value.copy(this.scene.fog.color);
          m.uniforms.uFogDensity.value = this.scene.fog.density;
        }
      }
    }

    return this.submersion;
  }
}
