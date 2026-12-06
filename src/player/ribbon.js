/**
 * A procedurally animated cloth ribbon: sashes, tassels, robe panels.
 * Rebuilt each frame from a travelling wave, in the parent's local space.
 */

import * as THREE from 'three';

export class Ribbon {
  constructor({
    segments = 18,
    length = 1.6,
    width = 0.12,
    color = 0x4f9e86,
    opacity = 1,
    waveFreq = 5.2,
    waveSpeed = 3.4,
    twistFreq = 3.0,
    taper = 0.55,
    twist = 0.85,
    widthDir = null,
    cross = false,
  } = {}) {
    this.segments = segments;
    this.length = length;
    this.width = width;
    this.waveFreq = waveFreq;
    this.waveSpeed = waveSpeed;
    this.twistFreq = twistFreq;
    this.taper = taper;
    this.twist = twist;
    /**
     * Which way the strip's width runs, in the parent's local space.
     *
     * Without this the frame comes from crossing the flow with an arbitrary
     * up vector, which is undefined when the cloth hangs straight down — so
     * several panels around a hem each picked a different facing and together
     * they read as a hoop rather than as separate panels.
     */
    this.widthDir = widthDir ? widthDir.clone().normalize() : null;
    /**
     * Build a second strip rolled a quarter turn about the flow axis.
     *
     * A single strip is a flat plane: edge-on it vanishes, and face-on it
     * reads as cardboard. Hair in particular needs to look like it has a
     * thickness from every angle, and two crossed strips cost one extra
     * quad row to get it — the same trick the foliage cards use.
     */
    this.cross = cross;
    this.planes = cross ? 2 : 1;

    const n = segments + 1;
    const planes = this.planes;
    const positions = new Float32Array(n * 2 * planes * 3);
    const colors = new Float32Array(n * 2 * planes * 3);
    const c = new THREE.Color(color);
    for (let pl = 0; pl < planes; pl++) {
      const base = pl * n * 2;
      // The crossed strip sits slightly darker so the two never read as one
      // flat surface when they happen to line up.
      const planeShade = pl === 0 ? 1 : 0.86;
      for (let i = 0; i < n; i++) {
        // Slightly darker toward the tip reads as depth without lighting.
        const k = (1 - (i / segments) * 0.35) * planeShade;
        for (const j of [0, 1]) {
          const idx = (base + i * 2 + j) * 3;
          colors[idx] = c.r * k;
          colors[idx + 1] = c.g * k;
          colors[idx + 2] = c.b * k;
        }
      }
    }

    const indices = new Uint16Array(segments * 6 * planes);
    let k = 0;
    for (let pl = 0; pl < planes; pl++) {
      const base = pl * n * 2;
      for (let i = 0; i < segments; i++) {
        const a = base + i * 2;
        indices[k++] = a;
        indices[k++] = a + 1;
        indices[k++] = a + 3;
        indices[k++] = a;
        indices[k++] = a + 3;
        indices[k++] = a + 2;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 12);

    this.geometry = geo;
    // Standard rather than Lambert: silk needs a specular highlight to read
    // as cloth, and Lambert has none at all.
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: opacity < 1,
      opacity,
      fog: true,
      roughness: 0.46,
      metalness: 0.0,
      emissive: new THREE.Color(color).multiplyScalar(0.1),
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'ribbon';

    this._origin = new THREE.Vector3();
    this._flow = new THREE.Vector3(0, -1, 0);
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._tmpUp = new THREE.Vector3(0, 1, 0);
  }

  /**
   * @param {number} t      seconds
   * @param {THREE.Vector3} origin  local-space attachment point
   * @param {THREE.Vector3} flow    local-space direction the cloth trails in
   * @param {number} amplitude      sideways wave size
   * @param {number} stretch        length multiplier (streams out when fast)
   */
  update(t, origin, flow, amplitude = 0.1, stretch = 1) {
    this._origin.copy(origin);
    this._flow.copy(flow).normalize();

    // Orthonormal frame around the flow direction.
    if (this.widthDir) {
      // Project the requested width direction onto the plane across the flow.
      this._right
        .copy(this.widthDir)
        .addScaledVector(this._flow, -this.widthDir.dot(this._flow));
      if (this._right.lengthSq() < 1e-6) this._right.set(1, 0, 0);
      this._right.normalize();
    } else {
      this._tmpUp.set(0, 1, 0);
      if (Math.abs(this._flow.dot(this._tmpUp)) > 0.97) this._tmpUp.set(1, 0, 0);
      this._right.crossVectors(this._flow, this._tmpUp).normalize();
    }
    this._up.crossVectors(this._right, this._flow).normalize();

    const pos = this.geometry.attributes.position.array;
    const n = this.segments + 1;
    const len = this.length * stretch;
    const planes = this.planes;

    for (let i = 0; i < n; i++) {
      const u = i / this.segments;
      const wave = Math.sin(u * this.waveFreq - t * this.waveSpeed) * amplitude * u;
      const wave2 = Math.cos(u * this.waveFreq * 0.7 - t * this.waveSpeed * 0.8) * amplitude * 0.55 * u;

      this._p
        .copy(this._origin)
        .addScaledVector(this._flow, u * len)
        .addScaledVector(this._right, wave)
        .addScaledVector(this._up, wave2);

      // Twist the strip so it catches the light like real silk.
      const twist = Math.sin(u * this.twistFreq - t * 2.3) * this.twist;
      const half = this.width * 0.5 * (1 - u * this.taper);

      for (let pl = 0; pl < planes; pl++) {
        const roll = twist + pl * Math.PI * 0.5;
        this._w
          .copy(this._right)
          .multiplyScalar(Math.cos(roll))
          .addScaledVector(this._up, Math.sin(roll))
          .multiplyScalar(half);

        const i0 = (pl * n + i) * 2 * 3;
        pos[i0] = this._p.x - this._w.x;
        pos[i0 + 1] = this._p.y - this._w.y;
        pos[i0 + 2] = this._p.z - this._w.z;
        pos[i0 + 3] = this._p.x + this._w.x;
        pos[i0 + 4] = this._p.y + this._w.y;
        pos[i0 + 5] = this._p.z + this._w.z;
      }
    }

    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }
}
