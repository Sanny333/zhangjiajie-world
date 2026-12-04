/**
 * The player character: a robed figure in the xianxia tradition, assembled
 * from primitives and animated procedurally — no skeletons, no clip data.
 *
 * Stands 1.8 m tall with its origin at the feet.
 */

import * as THREE from 'three';
import { Ribbon } from './ribbon.js';

const COLORS = {
  robe: 0xeef2f7,
  robeShade: 0xc3d2e0,
  trim: 0x2f6670,
  sash: 0x55a58c,
  hair: 0x1b1a22,
  skin: 0xe8c6a4,
  boot: 0x3b3744,
};

function mat(color, opts = {}) {
  return new THREE.MeshLambertMaterial({
    color,
    fog: true,
    ...opts,
  });
}

/** A lathe profile for the robe: narrow at the shoulders, flared at the hem. */
function robeProfile() {
  const pts = [];
  const rows = [
    [0.26, 0.42],
    [0.42, 0.37],
    [0.6, 0.33],
    [0.78, 0.29],
    [0.92, 0.25],
    [1.02, 0.22],
    [1.16, 0.235],
    [1.3, 0.235],
    [1.42, 0.205],
    [1.48, 0.16],
  ];
  for (const [y, r] of rows) pts.push(new THREE.Vector2(r, y));
  return pts;
}

export class Character {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'character';

    const robeMat = mat(COLORS.robe, { emissive: new THREE.Color(0x1a2430), emissiveIntensity: 0.35 });
    const trimMat = mat(COLORS.trim);
    const skinMat = mat(COLORS.skin, { emissive: new THREE.Color(0x201510), emissiveIntensity: 0.2 });
    const hairMat = mat(COLORS.hair, { emissive: new THREE.Color(0x121018), emissiveIntensity: 0.4 });
    const bootMat = mat(COLORS.boot);
    this.materials = [robeMat, trimMat, skinMat, hairMat, bootMat];

    // --- hips: everything above the ankles hangs off this -----------
    this.hips = new THREE.Group();
    this.hips.position.y = 0.92;
    this.root.add(this.hips);

    // --- robe -------------------------------------------------------
    const robeGeo = new THREE.LatheGeometry(robeProfile(), 14);
    robeGeo.translate(0, -0.92, 0);
    const robe = new THREE.Mesh(robeGeo, robeMat);
    robe.name = 'robe';
    this.hips.add(robe);
    this.robe = robe;

    // Hem trim.
    const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.425, 0.445, 0.07, 14, 1, true), trimMat);
    hem.position.y = 0.26 - 0.92 + 0.02;
    this.hips.add(hem);

    // Waist sash.
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.235, 0.12, 14, 1, true), mat(COLORS.sash));
    belt.position.y = 1.02 - 0.92;
    this.hips.add(belt);

    // --- torso and head ---------------------------------------------
    this.torso = new THREE.Group();
    this.torso.position.y = 0.1;
    this.hips.add(this.torso);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.215, 0.14, 12, 1, true), trimMat);
    collar.position.y = 0.48;
    this.torso.add(collar);

    this.head = new THREE.Group();
    this.head.position.y = 0.6;
    this.torso.add(this.head);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.07, 0.1, 8), skinMat);
    neck.position.y = -0.02;
    this.head.add(neck);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12), skinMat);
    skull.scale.set(0.94, 1.1, 1.0);
    skull.position.y = 0.12;
    this.head.add(skull);

    // Hair: a close cap, a topknot, and a long tail.
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.124, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat);
    cap.scale.set(0.98, 1.12, 1.04);
    cap.position.y = 0.115;
    cap.rotation.x = -0.1;
    this.head.add(cap);

    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), hairMat);
    bun.position.set(0, 0.235, -0.015);
    this.head.add(bun);

    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.2, 5), mat(0xd9c48a));
    pin.rotation.z = Math.PI / 2;
    pin.position.set(0, 0.235, -0.015);
    this.head.add(pin);

    // --- arms --------------------------------------------------------
    this.armL = this._buildArm(1, robeMat, trimMat, skinMat);
    this.armR = this._buildArm(-1, robeMat, trimMat, skinMat);
    this.torso.add(this.armL.shoulder, this.armR.shoulder);

    // --- legs ---------------------------------------------------------
    this.legL = this._buildLeg(1, bootMat, trimMat);
    this.legR = this._buildLeg(-1, bootMat, trimMat);
    this.hips.add(this.legL.hip, this.legR.hip);

    // --- cloth ---------------------------------------------------------
    this.sash = new Ribbon({ segments: 20, length: 1.5, width: 0.16, color: COLORS.sash, waveFreq: 5.0 });
    this.hips.add(this.sash.mesh);

    this.panelL = new Ribbon({ segments: 14, length: 0.95, width: 0.2, color: COLORS.robe, waveFreq: 3.4, waveSpeed: 2.4 });
    this.panelR = new Ribbon({ segments: 14, length: 0.95, width: 0.2, color: COLORS.robe, waveFreq: 3.4, waveSpeed: 2.6 });
    this.hips.add(this.panelL.mesh, this.panelR.mesh);

    this.hairTail = new Ribbon({ segments: 12, length: 0.62, width: 0.1, color: COLORS.hair, waveFreq: 4.0, waveSpeed: 3.0 });
    this.head.add(this.hairTail.mesh);

    // Scratch vectors reused every frame.
    this._v = new THREE.Vector3();
    this._flow = new THREE.Vector3();
    this.walkPhase = 0;
  }

  _buildArm(side, robeMat, trimMat, skinMat) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.19, 0.42, 0);

    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.058, 0.3, 8), robeMat);
    upper.position.y = -0.15;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.3;
    shoulder.add(elbow);

    // A wide, flaring sleeve — the silhouette that reads as "immortal".
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.155, 0.34, 10, 1, true), robeMat);
    sleeve.position.y = -0.17;
    elbow.add(sleeve);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.152, 0.16, 0.05, 10, 1, true), trimMat);
    cuff.position.y = -0.345;
    elbow.add(cuff);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), skinMat);
    hand.position.y = -0.37;
    elbow.add(hand);

    return { shoulder, elbow, hand, side };
  }

  _buildLeg(side, bootMat, trimMat) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.085, 0, 0);

    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.062, 0.46, 7), trimMat);
    thigh.position.y = -0.23;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.46;
    hip.add(knee);

    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.05, 0.38, 7), trimMat);
    shin.position.y = -0.19;
    knee.add(shin);

    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.2), bootMat);
    boot.position.set(0, -0.4, 0.035);
    knee.add(boot);

    return { hip, knee, side };
  }

  /**
   * @param {object} s  pose state
   * @param {number} s.dt
   * @param {number} s.time
   * @param {number} s.speed        horizontal ground speed (m/s)
   * @param {boolean} s.grounded
   * @param {boolean} s.flying
   * @param {number} s.flySpeed     total flight speed (m/s)
   * @param {number} s.bank         roll from turning, radians
   * @param {number} s.pitch        flight pitch, radians
   */
  update(s) {
    const { time } = s;

    if (s.swimming) this._poseSwim(s);
    else if (s.flying) this._poseFlight(s);
    else if (!s.grounded) this._poseFall(s);
    else this._poseGround(s);

    // --- cloth ---------------------------------------------------------
    // Cloth in water moves as if it were always streaming, however slowly.
    const streaming = s.swimming
      ? 0.55 + Math.min(0.4, s.speed / 12)
      : s.flying
        ? Math.min(1, s.flySpeed / 45)
        : Math.min(1, s.speed / 14);
    const stretch = 1 + streaming * 1.5;
    const amp = 0.06 + streaming * 0.1;

    // Sash trails behind and down; the faster you go, the flatter it flies.
    this._flow.set(0, -1, 0).lerp(this._v.set(0, 0.1, 1), streaming * 0.92).normalize();
    this.sash.update(time, this._v.set(0.19, 0.08, -0.02), this._flow, amp, stretch);

    this._flow.set(0, -1, 0).lerp(this._v.set(0, 0.05, 1), streaming * 0.8).normalize();
    this.panelL.update(time * 1.07, this._v.set(0.2, 0.06, 0.16), this._flow, amp * 0.7, stretch);
    this.panelR.update(time * 0.93, this._v.set(-0.2, 0.06, 0.16), this._flow, amp * 0.7, stretch);

    this._flow.set(0, -0.8, 0.4).lerp(this._v.set(0, 0.2, 1), streaming * 0.95).normalize();
    this.hairTail.update(time * 1.2, this._v.set(0, 0.2, -0.05), this._flow, 0.05 + streaming * 0.08, 1 + streaming * 0.9);
  }

  _poseGround(s) {
    const { dt, time, speed } = s;
    const moving = speed > 0.3;

    // Advance the cycle by distance so the feet never skate.
    const strideLength = 1.9;
    if (moving) this.walkPhase += (speed / strideLength) * dt * Math.PI * 2;
    else this.walkPhase += dt * 0.6;

    const p = this.walkPhase;
    const run = THREE.MathUtils.clamp((speed - 6) / 8, 0, 1);
    const amp = moving ? THREE.MathUtils.lerp(0.42, 0.78, run) : 0.0;

    this.legL.hip.rotation.x = Math.sin(p) * amp;
    this.legR.hip.rotation.x = -Math.sin(p) * amp;
    this.legL.knee.rotation.x = Math.max(0, -Math.sin(p + 0.9)) * (0.55 + run * 0.5);
    this.legR.knee.rotation.x = Math.max(0, Math.sin(p + 0.9)) * (0.55 + run * 0.5);

    const armAmp = moving ? 0.3 + run * 0.35 : 0.0;
    this.armL.shoulder.rotation.x = -Math.sin(p) * armAmp;
    this.armR.shoulder.rotation.x = Math.sin(p) * armAmp;
    this.armL.shoulder.rotation.z = 0.14 + (moving ? 0.03 : Math.sin(time * 0.8) * 0.02);
    this.armR.shoulder.rotation.z = -0.14 - (moving ? 0.03 : Math.sin(time * 0.8 + 1) * 0.02);
    this.armL.elbow.rotation.x = -0.22 - Math.max(0, Math.sin(p)) * 0.3;
    this.armR.elbow.rotation.x = -0.22 - Math.max(0, -Math.sin(p)) * 0.3;

    // Vertical bob and a touch of counter-rotation through the spine.
    const bob = moving ? Math.abs(Math.sin(p)) * (0.03 + run * 0.035) : Math.sin(time * 1.3) * 0.008;
    this.hips.position.y = 0.92 + bob;
    this.hips.rotation.z = moving ? Math.sin(p) * 0.03 : Math.sin(time * 0.7) * 0.012;
    this.torso.rotation.y = moving ? -Math.sin(p) * 0.1 : Math.sin(time * 0.55) * 0.03;
    this.torso.rotation.x = THREE.MathUtils.lerp(0.02, 0.16, run);
    this.head.rotation.x = -this.torso.rotation.x * 0.7;
    this.head.rotation.y = moving ? Math.sin(p) * 0.04 : Math.sin(time * 0.4) * 0.06;
    this.hips.rotation.x = 0;
  }

  /**
   * A breaststroke.
   *
   * The body is laid prone by the controller; this just drives the limbs.
   * The cycle advances with speed so the stroke matches how fast you are
   * actually moving, and idles into a slow tread when you stop.
   */
  _poseSwim(s) {
    const { dt, time, speed } = s;
    const moving = speed > 0.35;
    this.swimPhase = (this.swimPhase || 0) + dt * (moving ? 1.6 + speed * 0.55 : 1.0);
    const p = this.swimPhase;

    // Arms: reach forward together, sweep wide, pull back under the chest.
    const reach = Math.sin(p);
    const sweep = Math.cos(p * 1.0);
    const pull = Math.max(0, -reach);
    this.armL.shoulder.rotation.x = -1.15 - reach * 0.75;
    this.armR.shoulder.rotation.x = -1.15 - reach * 0.75;
    this.armL.shoulder.rotation.z = 0.35 + sweep * 0.55 + pull * 0.3;
    this.armR.shoulder.rotation.z = -0.35 - sweep * 0.55 - pull * 0.3;
    this.armL.elbow.rotation.x = -0.35 - pull * 0.8;
    this.armR.elbow.rotation.x = -0.35 - pull * 0.8;

    // Legs: a frog kick, a half beat behind the arms. A little asymmetry
    // and a resting splay stop the two legs reading as one trailing tail.
    const kick = Math.sin(p - 0.9);
    const tuck = Math.max(0, kick);
    const flutter = Math.sin(p * 2.3) * 0.12;
    this.legL.hip.rotation.x = 0.2 + tuck * 0.8 + flutter;
    this.legR.hip.rotation.x = 0.2 + tuck * 0.8 - flutter;
    this.legL.hip.rotation.z = 0.24 + tuck * 0.5;
    this.legR.hip.rotation.z = -0.24 - tuck * 0.5;
    this.legL.knee.rotation.x = tuck * 1.6 + Math.max(0, flutter) * 0.8;
    this.legR.knee.rotation.x = tuck * 1.6 + Math.max(0, -flutter) * 0.8;

    // The body undulates gently with the stroke.
    this.hips.position.y = 0.92;
    this.hips.rotation.x = Math.sin(p * 2) * 0.05;
    this.hips.rotation.z = 0;
    this.torso.rotation.set(-0.12 + Math.sin(p * 2 + 1) * 0.05, 0, 0);
    // Head lifts to clear the water on the recovery, drops on the glide.
    this.head.rotation.set(-0.55 + Math.max(0, reach) * -0.25, 0, 0);
    void time;
  }

  _poseFall(s) {
    const { time } = s;
    const t = time * 2.2;
    // Arms up, legs loose — a controlled, weightless fall.
    this.armL.shoulder.rotation.x = -1.9 + Math.sin(t) * 0.12;
    this.armR.shoulder.rotation.x = -1.9 + Math.sin(t + 1.3) * 0.12;
    this.armL.shoulder.rotation.z = 0.55;
    this.armR.shoulder.rotation.z = -0.55;
    this.armL.elbow.rotation.x = -0.35;
    this.armR.elbow.rotation.x = -0.35;
    this.legL.hip.rotation.x = -0.35 + Math.sin(t * 0.8) * 0.1;
    this.legR.hip.rotation.x = 0.2 + Math.sin(t * 0.8 + 2) * 0.1;
    this.legL.knee.rotation.x = 0.7;
    this.legR.knee.rotation.x = 0.35;
    this.hips.position.y = 0.92;
    this.hips.rotation.x = -0.18;
    this.hips.rotation.z = 0;
    this.torso.rotation.set(-0.1, 0, 0);
    this.head.rotation.set(0.15, 0, 0);
  }

  _poseFlight(s) {
    const { time, flySpeed, bank, pitch } = s;
    const fast = THREE.MathUtils.clamp(flySpeed / 60, 0, 1);
    const t = time;

    // Feet planted on the blade, front foot leading: the 御剑 riding stance.
    this.legL.hip.rotation.x = -0.26 - fast * 0.1;
    this.legR.hip.rotation.x = 0.3 + fast * 0.16;
    this.legL.knee.rotation.x = 0.42;
    this.legR.knee.rotation.x = 0.2;
    this.legL.hip.rotation.z = 0.06;
    this.legR.hip.rotation.z = -0.06;

    // One hand swept back, one raised in a sword mudra.
    this.armL.shoulder.rotation.x = 0.55 + fast * 0.5 + Math.sin(t * 1.1) * 0.03;
    this.armL.shoulder.rotation.z = 0.5 + fast * 0.35;
    this.armL.elbow.rotation.x = -0.3;
    this.armR.shoulder.rotation.x = -0.75 - fast * 0.22;
    this.armR.shoulder.rotation.z = -0.3;
    this.armR.elbow.rotation.x = -0.55;

    this.hips.position.y = 0.92 + Math.sin(t * 1.6) * 0.015;
    // Lean into the direction of travel, and roll with the turn.
    this.hips.rotation.x = -pitch * 0.35 + fast * 0.2;
    this.hips.rotation.z = bank * 0.55;
    this.torso.rotation.set(fast * 0.12, bank * 0.25, 0);
    this.head.rotation.set(-fast * 0.2 + pitch * 0.2, 0, -bank * 0.2);
  }

  dispose() {
    this.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
    });
    for (const m of this.materials) m.dispose();
  }
}
