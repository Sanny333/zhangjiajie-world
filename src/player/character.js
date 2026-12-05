/**
 * The player character: a robed figure in the xianxia tradition, assembled
 * from primitives and animated procedurally — no skeletons, no clip data.
 *
 * Stands 1.8 m tall with its origin at the feet.
 *
 * The joint chain is hips → torso → head, with shoulder → elbow → wrist → hand
 * on each arm and hip → knee → ankle → foot on each leg. The wrists and ankles
 * matter more than they sound: without an ankle the foot is welded to the shin,
 * so it can never plant, roll or toe off, and every gait reads as stilts.
 *
 * Robe geometry is split at the waist. The skirt hangs off the hips and the
 * bodice off the torso, so the upper body can turn and lean independently of
 * the legs. A single rigid lathe over both was most of what made the figure
 * look blocky.
 */

import * as THREE from 'three';
import { Ribbon } from './ribbon.js';

const { lerp, clamp } = THREE.MathUtils;
const TAU = Math.PI * 2;

/**
 * GLSL argument order — (edge0, edge1, x) — which is how the pose envelopes
 * below are written. THREE.MathUtils.smoothstep takes (x, min, max), and
 * mixing the two silently returns zero for every envelope rather than
 * failing, which is a very quiet way to lose an entire animation.
 */
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

const COLORS = {
  robe: 0xeef2f7,
  robeInner: 0xcfe0ec,
  trim: 0x2f6670,
  trimLight: 0x58929c,
  sash: 0x55a58c,
  drape: 0x7fb8c4,
  hair: 0x1b1a22,
  skin: 0xe8c6a4,
  boot: 0x4a4554,
  gold: 0xc8a96a,
};

/** Cloth: no metalness, middling roughness, so silk takes a soft highlight. */
function silk(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.58,
    metalness: 0.0,
    fog: true,
    ...opts,
  });
}

/**
 * Metal. There is no environment map in this scene, so a fully metallic
 * surface would have nothing to reflect and would render black. Keeping
 * metalness low and roughness tight gets the highlight without the void.
 */
function metal(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.28,
    metalness: 0.35,
    fog: true,
    ...opts,
  });
}

/** Lathe profile for the skirt: from the sash down to a wide, soft hem. */
function skirtProfile() {
  const rows = [
    [1.08, 0.222],
    [1.00, 0.238],
    [0.90, 0.258],
    [0.79, 0.280],
    [0.68, 0.300],
    [0.60, 0.296],
    [0.54, 0.305],
    [0.50, 0.308],
  ];
  return rows.map(([y, r]) => new THREE.Vector2(r, y));
}

/** Lathe profile for the bodice: shoulders down to the sash, slightly bowed. */
function bodiceProfile() {
  const rows = [
    [1.50, 0.158],
    [1.44, 0.196],
    [1.36, 0.214],
    [1.26, 0.222],
    [1.16, 0.226],
    [1.08, 0.228],
    [1.00, 0.231],
  ];
  return rows.map(([y, r]) => new THREE.Vector2(r, y));
}

export class Character {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'character';

    const robeMat = silk(COLORS.robe, {
      emissive: new THREE.Color(0x1a2430),
      emissiveIntensity: 0.3,
      side: THREE.DoubleSide,
    });
    const innerMat = silk(COLORS.robeInner, { side: THREE.DoubleSide });
    const trimMat = silk(COLORS.trim, { roughness: 0.48, side: THREE.DoubleSide });
    const trimLightMat = silk(COLORS.trimLight, { roughness: 0.44 });
    const sashMat = silk(COLORS.sash, { roughness: 0.42 });
    const drapeMat = silk(COLORS.drape, { roughness: 0.4, side: THREE.DoubleSide });
    const skinMat = silk(COLORS.skin, { roughness: 0.72, emissive: new THREE.Color(0x201510), emissiveIntensity: 0.18 });
    const hairMat = silk(COLORS.hair, { roughness: 0.5, emissive: new THREE.Color(0x121018), emissiveIntensity: 0.35 });
    const bootMat = silk(COLORS.boot, { roughness: 0.62 });
    const goldMat = metal(COLORS.gold, { emissive: new THREE.Color(0x3a2d12), emissiveIntensity: 0.4 });
    this.materials = [
      robeMat, innerMat, trimMat, trimLightMat, sashMat,
      drapeMat, skinMat, hairMat, bootMat, goldMat,
    ];

    // --- hips: everything above the ankles hangs off this -----------
    this.hips = new THREE.Group();
    this.hips.position.y = 0.92;
    this.root.add(this.hips);

    // --- skirt (hips) -------------------------------------------------
    const skirtGeo = new THREE.LatheGeometry(skirtProfile(), 28);
    skirtGeo.translate(0, -0.92, 0);
    const skirt = new THREE.Mesh(skirtGeo, robeMat);
    skirt.name = 'skirt';
    this.hips.add(skirt);
    this.skirt = skirt;

    // An inner lining a shade darker, just proud of the hem, so the opening
    // reads as layered cloth rather than a single shell.
    const liningGeo = new THREE.CylinderGeometry(0.268, 0.282, 0.17, 28, 1, true);
    liningGeo.translate(0, 0.47 - 0.92, 0);
    this.hips.add(new THREE.Mesh(liningGeo, innerMat));

    const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.306, 0.317, 0.055, 28, 1, true), trimMat);
    hem.position.y = 0.52 - 0.92;
    this.hips.add(hem);

    // --- sash ----------------------------------------------------------
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.247, 0.251, 0.14, 28, 1, true), sashMat);
    belt.position.y = 1.05 - 0.92;
    this.hips.add(belt);

    const beltEdge = new THREE.Mesh(new THREE.TorusGeometry(0.2555, 0.012, 8, 28), trimMat);
    beltEdge.rotation.x = Math.PI / 2;
    beltEdge.position.y = 0.976 - 0.92;
    this.hips.add(beltEdge);

    const clasp = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), goldMat);
    clasp.scale.set(1, 1.5, 0.6);
    clasp.position.set(0, 1.05 - 0.92, -0.248);
    this.hips.add(clasp);

    // --- torso and head ---------------------------------------------
    this.torso = new THREE.Group();
    this.torso.position.y = 0.1;
    this.hips.add(this.torso);

    const bodiceGeo = new THREE.LatheGeometry(bodiceProfile(), 24);
    bodiceGeo.translate(0, -1.02, 0);
    this.torso.add(new THREE.Mesh(bodiceGeo, robeMat));

    // Crossed collar (交领) — two angled bands meeting at the sternum.
    for (const side of [1, -1]) {
      const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.44, 0.022), trimMat);
      lapel.position.set(side * 0.075, 0.33, -0.175);
      lapel.rotation.set(0.1, 0, side * 0.3);
      this.torso.add(lapel);
    }

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.168, 0.212, 0.13, 20, 1, true), trimMat);
    collar.position.y = 0.475;
    this.torso.add(collar);

    // Cloud shoulder (云肩): a short cape over the shoulders.
    const drapeGeo = new THREE.LatheGeometry(
      [[0.15, 0.475], [0.195, 0.43], [0.218, 0.38], [0.222, 0.335]].map(([r, y]) => new THREE.Vector2(r, y)),
      24
    );
    const drape = new THREE.Mesh(drapeGeo, drapeMat);
    this.torso.add(drape);

    const drapeEdge = new THREE.Mesh(new THREE.TorusGeometry(0.222, 0.009, 6, 24), trimLightMat);
    drapeEdge.rotation.x = Math.PI / 2;
    drapeEdge.position.y = 0.335;
    this.torso.add(drapeEdge);

    this.head = new THREE.Group();
    this.head.position.y = 0.6;
    this.torso.add(this.head);
    this._buildHead(skinMat, hairMat, goldMat);

    // --- limbs --------------------------------------------------------
    this.armL = this._buildArm(1, robeMat, trimMat, skinMat, innerMat);
    this.armR = this._buildArm(-1, robeMat, trimMat, skinMat, innerMat);
    this.torso.add(this.armL.shoulder, this.armR.shoulder);

    this.legL = this._buildLeg(1, bootMat, trimMat, goldMat);
    this.legR = this._buildLeg(-1, bootMat, trimMat, goldMat);
    this.hips.add(this.legL.hip, this.legR.hip);

    // --- cloth ---------------------------------------------------------
    // Four panels hang from the hem and swing free of the lathe, which is
    // what sells the skirt as silk rather than a cone.
    this.panels = [];
    const hemY = 0.535 - 0.92;
    const hemR = 0.285;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.5;
      // Width runs along the hem, not out from it, so each panel reads as a
      // separate fall of cloth.
      const p = new Ribbon({
        segments: 12, length: 0.3, width: 0.235, color: COLORS.robe,
        waveFreq: 3.0, waveSpeed: 2.3 + i * 0.09, taper: 0.08, twist: 0.18,
        widthDir: new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)),
      });
      p.anchor = new THREE.Vector3(Math.sin(a) * hemR, hemY, Math.cos(a) * hemR);
      p.phase = i * 1.07;
      this.panels.push(p);
      this.hips.add(p.mesh);
    }

    this.sash = new Ribbon({
      segments: 20, length: 0.95, width: 0.095, color: COLORS.sash,
      waveFreq: 5.0, waveSpeed: 3.4, twist: 0.6,
      widthDir: new THREE.Vector3(1, 0, 0),
    });
    this.hips.add(this.sash.mesh);

    // The long hanging cuff of a wide sleeve, one per arm.
    // taper near zero: a hanging sleeve stays wide all the way down, unlike
    // a sash, which narrows to a point.
    this.sleeveL = new Ribbon({
      segments: 12, length: 0.4, width: 0.22, color: COLORS.robe,
      waveFreq: 3.0, waveSpeed: 2.8, taper: 0.28, twist: 0.35,
      widthDir: new THREE.Vector3(1, 0, 0),
    });
    this.sleeveR = new Ribbon({
      segments: 12, length: 0.4, width: 0.22, color: COLORS.robe,
      waveFreq: 3.0, waveSpeed: 3.0, taper: 0.28, twist: 0.35,
      widthDir: new THREE.Vector3(1, 0, 0),
    });
    this.armL.elbow.add(this.sleeveL.mesh);
    this.armR.elbow.add(this.sleeveR.mesh);

    this.hairTail = new Ribbon({
      segments: 14, length: 0.68, width: 0.1, color: COLORS.hair,
      waveFreq: 4.0, waveSpeed: 3.0,
    });
    this.head.add(this.hairTail.mesh);

    // Scratch vectors reused every frame.
    this._v = new THREE.Vector3();
    this._flow = new THREE.Vector3();
    this.walkPhase = 0;
    this.swimPhase = 0;
    this.landCrouch = 0;
    this._wasAirborne = false;
  }

  _buildHead(skinMat, hairMat, goldMat) {
    const h = this.head;

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.07, 0.11, 12), skinMat);
    neck.position.y = -0.025;
    h.add(neck);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.113, 20, 16), skinMat);
    skull.scale.set(0.94, 1.12, 1.0);
    skull.position.y = 0.12;
    h.add(skull);

    // A jaw taper, so the head is not simply an egg.
    const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.088, 16, 12), skinMat);
    jaw.scale.set(0.92, 0.78, 0.95);
    jaw.position.set(0, 0.055, -0.012);
    h.add(jaw);

    // Nose and brow: enough to catch light and give the face a direction.
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.019, 0.055, 6), skinMat);
    nose.rotation.x = -Math.PI * 0.42;
    nose.position.set(0, 0.112, -0.102);
    h.add(nose);

    for (const side of [1, -1]) {
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.009, 0.012), hairMat);
      brow.position.set(side * 0.042, 0.153, -0.094);
      brow.rotation.z = side * -0.12;
      h.add(brow);

      // Closed, serene eyes: a thin dark line rather than a staring sphere.
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.007, 0.01), hairMat);
      eye.position.set(side * 0.043, 0.127, -0.096);
      eye.rotation.z = side * -0.06;
      h.add(eye);
    }

    // Hair: a close cap, side locks framing the face, a topknot and a pin.
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.121, 20, 16, 0, TAU, 0, Math.PI * 0.46), hairMat
    );
    cap.scale.set(0.99, 1.2, 1.05);
    cap.position.y = 0.128;
    cap.rotation.x = -0.12;
    h.add(cap);

    for (const side of [1, -1]) {
      const lock = new THREE.Mesh(new THREE.CapsuleGeometry(0.021, 0.14, 4, 8), hairMat);
      lock.scale.set(1, 1, 0.5);
      lock.position.set(side * 0.097, 0.085, 0.012);
      lock.rotation.set(0.1, 0, side * 0.08);
      h.add(lock);
    }

    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.057, 14, 12), hairMat);
    bun.scale.set(1, 0.88, 1);
    bun.position.set(0, 0.238, -0.012);
    h.add(bun);

    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.044, 0.045, 12, 1, true), goldMat);
    crown.position.set(0, 0.208, -0.012);
    h.add(crown);

    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.21, 6), goldMat);
    pin.rotation.z = Math.PI / 2;
    pin.position.set(0, 0.238, -0.012);
    h.add(pin);

    for (const side of [1, -1]) {
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), goldMat);
      tip.position.set(side * 0.105, 0.238, -0.012);
      h.add(tip);
    }
  }

  _buildArm(side, robeMat, trimMat, skinMat, innerMat) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.19, 0.42, 0);

    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.072, 12, 10), robeMat);
    shoulder.add(cap);

    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.058, 0.3, 12), robeMat);
    upper.position.y = -0.15;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.3;
    shoulder.add(elbow);

    // A wide, flaring sleeve — the silhouette that reads as "immortal".
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.165, 0.34, 16, 1, true), robeMat);
    sleeve.position.y = -0.17;
    elbow.add(sleeve);

    const sleeveIn = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.158, 0.1, 16, 1, true), innerMat);
    sleeveIn.position.y = -0.315;
    elbow.add(sleeveIn);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.162, 0.17, 0.048, 16, 1, true), trimMat);
    cuff.position.y = -0.352;
    elbow.add(cuff);

    const wrist = new THREE.Group();
    wrist.position.y = -0.37;
    elbow.add(wrist);

    const hand = new THREE.Mesh(new THREE.CapsuleGeometry(0.033, 0.045, 4, 10), skinMat);
    hand.scale.set(1, 1, 0.68);
    hand.position.y = -0.04;
    wrist.add(hand);

    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.028, 3, 6), skinMat);
    thumb.position.set(side * -0.028, -0.032, -0.012);
    thumb.rotation.z = side * 0.6;
    wrist.add(thumb);

    return { shoulder, elbow, wrist, hand, side };
  }

  _buildLeg(side, bootMat, trimMat, goldMat) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.085, 0, 0);

    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.062, 0.46, 12), trimMat);
    thigh.position.y = -0.23;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.46;
    hip.add(knee);

    const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), trimMat);
    knee.add(kneeCap);

    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.046, 0.38, 12), trimMat);
    shin.position.y = -0.19;
    knee.add(shin);

    // Boot wrap: the cuff of a tall boot, just below the knee.
    const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.058, 0.1, 12), bootMat);
    wrap.position.y = -0.3;
    knee.add(wrap);

    const ankle = new THREE.Group();
    ankle.position.y = -0.38;
    knee.add(ankle);

    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.086, 0.062, 0.155), bootMat);
    foot.position.set(0, -0.031, -0.018);
    ankle.add(foot);

    // The upturned toe of a court boot: a small wedge lifting at the front.
    const toe = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.08, 8), bootMat);
    toe.rotation.set(-Math.PI * 0.58, 0, 0);
    toe.scale.set(1, 1, 0.6);
    toe.position.set(0, -0.014, -0.096);
    ankle.add(toe);

    const band = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.008, 5, 12), goldMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = -0.345;
    knee.add(band);

    return { hip, knee, ankle, side };
  }

  /**
   * @param {object} s  pose state
   * @param {number} s.dt
   * @param {number} s.time
   * @param {number} s.speed        horizontal ground speed (m/s)
   * @param {boolean} s.grounded
   * @param {boolean} s.flying
   * @param {boolean} s.swimming
   * @param {number} s.flySpeed     total flight speed (m/s)
   * @param {number} s.bank         roll from turning, radians
   * @param {number} s.pitch        flight pitch, radians
   * @param {number} [s.dashT]      0..1 progress through a dash, if dashing
   * @param {number} [s.dashWeight] 0..1 how much the dash overrides the pose
   */
  update(s) {
    const { time, dt } = s;

    // A landing compresses the body and springs back. Detecting the moment
    // here rather than in the controller keeps the whole gait in one file.
    const airborne = !s.grounded && !s.flying && !s.swimming;
    if (this._wasAirborne && s.grounded) this.landCrouch = 1;
    this._wasAirborne = airborne;
    if (this.landCrouch > 0) this.landCrouch = Math.max(0, this.landCrouch - dt * 3.4);

    if (s.swimming) this._poseSwim(s);
    else if (s.flying) this._poseFlight(s);
    else if (!s.grounded) this._poseFall(s);
    else this._poseGround(s);

    if (s.dashWeight > 0.001) this._poseDash(s);

    this._updateCloth(s, time);
  }

  _updateCloth(s, time) {
    // Cloth in water moves as if it were always streaming, however slowly.
    const streaming = s.swimming
      ? 0.55 + Math.min(0.4, s.speed / 12)
      : s.flying
        ? Math.min(1, s.flySpeed / 45)
        : Math.min(1, s.speed / 14);
    const stretch = 1 + streaming * 0.75;
    const amp = 0.05 + streaming * 0.085;

    // Sash trails behind and down; the faster you go, the flatter it flies.
    this._flow.set(0, -1, 0).lerp(this._v.set(0, 0.1, 1), streaming * 0.92).normalize();
    this.sash.update(time, this._v.set(0.19, 0.08, -0.02), this._flow, amp, stretch);

    // Skirt panels: each lags a little differently so the hem never moves as
    // one piece. The swing also leans with the body's own motion.
    this._flow.set(0, -1, 0).lerp(this._v.set(0, 0.12, 1), streaming * 0.75).normalize();
    for (const p of this.panels) {
      p.update(time * 1.05 + p.phase, p.anchor, this._flow, amp * 0.7, 1 + streaming * 0.4);
    }

    // Sleeves hang from the cuff in the forearm's own frame, so they swing
    // with the arm rather than with the body.
    this._flow.set(0, -1, 0).lerp(this._v.set(0, -0.25, 1), streaming * 0.7).normalize();
    this.sleeveL.update(time * 1.11, this._v.set(0, -0.35, 0), this._flow, amp * 0.85, 1 + streaming * 0.55);
    this.sleeveR.update(time * 0.95, this._v.set(0, -0.35, 0), this._flow, amp * 0.85, 1 + streaming * 0.55);

    this._flow.set(0, -0.8, 0.4).lerp(this._v.set(0, 0.2, 1), streaming * 0.95).normalize();
    this.hairTail.update(
      time * 1.2, this._v.set(0, 0.2, -0.05), this._flow,
      0.045 + streaming * 0.07, 1 + streaming * 0.5
    );
  }

  /**
   * Walking, running and sprinting.
   *
   * Stride length grows with speed. It used to be a constant 1.9 m, which at
   * the 14.5 m/s sprint meant seven and a half leg cycles a second — the legs
   * became a blur and the gait read as panic rather than speed.
   *
   * Knees flex backwards (negative rotation.x, heel toward the seat) and the
   * swing leg drives its knee up in front, which is the shape that separates
   * a run from a fast walk.
   */
  _poseGround(s) {
    const { dt, time, speed } = s;
    const moving = speed > 0.3;
    const run = clamp((speed - 5.5) / 8.5, 0, 1);

    const stride = lerp(1.65, 3.35, run);
    if (moving) this.walkPhase += (speed / stride) * dt * TAU;
    else this.walkPhase += dt * 0.6;

    const p = this.walkPhase;
    const amp = moving ? lerp(0.46, 1.02, run) : 0.0;

    // Hips: one leg forward while the other is back.
    const hipL = Math.sin(p);
    const hipR = -Math.sin(p);
    this.legL.hip.rotation.x = hipL * amp;
    this.legR.hip.rotation.x = hipR * amp;
    this.legL.hip.rotation.z = 0.022;
    this.legR.hip.rotation.z = -0.022;

    // Knee drive: the swing leg folds hardest just after it passes under the
    // body, and the stance leg keeps a small flex to absorb the landing.
    const foldL = Math.max(0, Math.cos(p - 0.35));
    const foldR = Math.max(0, Math.cos(p - 0.35 + Math.PI));
    const drive = moving ? 0.5 + run * 1.75 : 0.0;
    const rest = moving ? 0.1 + run * 0.12 : 0.07;
    this.legL.knee.rotation.x = -(rest + foldL * drive);
    this.legR.knee.rotation.x = -(rest + foldR * drive);

    // Ankles: toe off as the leg leaves the ground, dorsiflex to clear it,
    // and flatten again for the next contact.
    const ankAmp = moving ? 0.26 + run * 0.4 : 0;
    this.legL.ankle.rotation.x = Math.sin(p + 0.6) * ankAmp + 0.05;
    this.legR.ankle.rotation.x = Math.sin(p + 0.6 + Math.PI) * ankAmp + 0.05;

    // Arms counter the legs, and bend more the faster you go.
    const armAmp = moving ? 0.34 + run * 0.62 : 0.0;
    const bend = moving ? 0.25 + run * 0.95 : 0.2;
    this.armL.shoulder.rotation.x = -hipL * armAmp;
    this.armR.shoulder.rotation.x = -hipR * armAmp;
    this.armL.shoulder.rotation.z = 0.15 + (moving ? 0.04 : Math.sin(time * 0.8) * 0.02) - run * 0.05;
    this.armR.shoulder.rotation.z = -0.15 - (moving ? 0.04 : Math.sin(time * 0.8 + 1) * 0.02) + run * 0.05;
    this.armL.elbow.rotation.x = -bend - Math.max(0, -hipL) * (0.3 + run * 0.5);
    this.armR.elbow.rotation.x = -bend - Math.max(0, -hipR) * (0.3 + run * 0.5);
    this.armL.wrist.rotation.x = -0.15;
    this.armR.wrist.rotation.x = -0.15;
    this.armL.shoulder.rotation.y = 0;
    this.armR.shoulder.rotation.y = 0;

    // Vertical bob, counter-rotation through the spine, and the forward lean
    // that makes a sprint look like one.
    const crouch = this.landCrouch * this.landCrouch * 0.22;
    const bob = moving ? Math.abs(Math.sin(p)) * (0.028 + run * 0.045) : Math.sin(time * 1.3) * 0.008;
    this.hips.position.y = 0.92 + bob - crouch;
    this.hips.rotation.z = moving ? Math.sin(p) * 0.035 : Math.sin(time * 0.7) * 0.012;
    this.hips.rotation.x = 0;
    this.hips.rotation.y = moving ? Math.sin(p) * 0.06 * run : 0;
    this.torso.rotation.y = moving ? -Math.sin(p) * (0.1 + run * 0.1) : Math.sin(time * 0.55) * 0.03;
    // Negative is forward: local forward is -Z, so a positive X rotation
    // would tip the chest away from the direction of travel.
    this.torso.rotation.x = -lerp(0.03, 0.32, run) - crouch * 1.1;
    this.torso.rotation.z = 0;
    // The head stays level against the lean rather than following it down.
    this.head.rotation.x = -this.torso.rotation.x * 0.78;
    this.head.rotation.y = moving ? Math.sin(p) * 0.04 : Math.sin(time * 0.4) * 0.06;
    this.head.rotation.z = 0;
  }

  /**
   * A breaststroke.
   *
   * The body is laid prone by the controller; this just drives the limbs.
   *
   * The kick is built from four named beats rather than one sine. Driving
   * tuck, spread and snap off the same wave — as this did before — meant the
   * legs spread while folding and closed while extending, which is the exact
   * reverse of a frog kick, so they never pushed against anything and the
   * whole stroke read as flailing. Real propulsion is the snap, and the glide
   * after it is what makes the kick legible at all.
   */
  _poseSwim(s) {
    const { dt, speed } = s;
    const moving = speed > 0.35;
    this.swimPhase += dt * (moving ? 0.5 + speed * 0.14 : 0.32);
    const u = this.swimPhase % 1;

    // Beats: tuck 0.00-0.26, spread 0.26-0.42, snap 0.42-0.58, glide 0.58-1.
    const tuck = smoothstep(0.0, 0.26, u) * (1 - smoothstep(0.42, 0.62, u));
    const spread = smoothstep(0.2, 0.42, u) * (1 - smoothstep(0.44, 0.58, u));
    const snap = smoothstep(0.42, 0.58, u) * (1 - smoothstep(0.6, 0.78, u));
    const glide = smoothstep(0.58, 0.72, u);

    // Legs. Knees fold back (negative), heels toward the seat, then the legs
    // sweep wide and whip together. The snap straightens them hard.
    const fold = tuck * 1.5;
    this.legL.hip.rotation.x = -0.1 + tuck * 0.55 - snap * 0.25;
    this.legR.hip.rotation.x = -0.1 + tuck * 0.55 - snap * 0.25;
    this.legL.hip.rotation.z = 0.08 + spread * 0.5 - snap * 0.1;
    this.legR.hip.rotation.z = -0.08 - spread * 0.5 + snap * 0.1;
    this.legL.knee.rotation.x = -(fold + spread * 0.5) * (1 - snap * 0.9);
    this.legR.knee.rotation.x = -(fold + spread * 0.5) * (1 - snap * 0.9);
    this.legL.ankle.rotation.x = 0.35 - spread * 0.5 + glide * 0.25;
    this.legR.ankle.rotation.x = 0.35 - spread * 0.5 + glide * 0.25;

    // Arms are a half-beat out of phase with the legs: you pull while the
    // legs are recovering and stretch out while the legs kick.
    const a = (u + 0.5) % 1;
    const aReach = smoothstep(0.55, 0.95, a);
    const aCatch = smoothstep(0.0, 0.18, a) * (1 - smoothstep(0.2, 0.42, a));
    const aPull = smoothstep(0.18, 0.4, a) * (1 - smoothstep(0.42, 0.62, a));
    const aRecover = smoothstep(0.42, 0.62, a) * (1 - smoothstep(0.62, 0.9, a));

    const extend = -1.55 + aCatch * 0.1 + aPull * 0.75 + aRecover * 0.55 - aReach * 0.1;
    this.armL.shoulder.rotation.x = extend;
    this.armR.shoulder.rotation.x = extend;
    this.armL.shoulder.rotation.z = 0.12 + aCatch * 0.75 + aPull * 0.6 - aRecover * 0.1;
    this.armR.shoulder.rotation.z = -(0.12 + aCatch * 0.75 + aPull * 0.6 - aRecover * 0.1);
    this.armL.shoulder.rotation.y = 0;
    this.armR.shoulder.rotation.y = 0;
    this.armL.elbow.rotation.x = -(0.12 + aPull * 0.95 + aRecover * 1.15);
    this.armR.elbow.rotation.x = -(0.12 + aPull * 0.95 + aRecover * 1.15);
    this.armL.wrist.rotation.x = -0.2 - aPull * 0.3;
    this.armR.wrist.rotation.x = -0.2 - aPull * 0.3;

    // The body undulates with the stroke and stretches out on the glide.
    this.hips.position.y = 0.92;
    this.hips.rotation.x = -0.06 + tuck * 0.12 - snap * 0.08;
    this.hips.rotation.y = 0;
    this.hips.rotation.z = 0;
    this.torso.rotation.set(-0.1 + aPull * 0.18 - glide * 0.06, 0, 0);
    // Head lifts to breathe on the pull, drops back down on the glide.
    this.head.rotation.set(-0.42 - aPull * 0.3 + glide * 0.12, 0, 0);
  }

  _poseFall(s) {
    const { time } = s;
    const t = time * 2.2;
    // Arms up, legs loose — a controlled, weightless fall.
    this.armL.shoulder.rotation.x = -1.9 + Math.sin(t) * 0.12;
    this.armR.shoulder.rotation.x = -1.9 + Math.sin(t + 1.3) * 0.12;
    this.armL.shoulder.rotation.z = 0.55;
    this.armR.shoulder.rotation.z = -0.55;
    this.armL.shoulder.rotation.y = 0;
    this.armR.shoulder.rotation.y = 0;
    this.armL.elbow.rotation.x = -0.35;
    this.armR.elbow.rotation.x = -0.35;
    this.armL.wrist.rotation.x = 0.2;
    this.armR.wrist.rotation.x = 0.2;
    this.legL.hip.rotation.x = -0.35 + Math.sin(t * 0.8) * 0.1;
    this.legR.hip.rotation.x = 0.2 + Math.sin(t * 0.8 + 2) * 0.1;
    this.legL.hip.rotation.z = 0.08;
    this.legR.hip.rotation.z = -0.08;
    this.legL.knee.rotation.x = -0.7;
    this.legR.knee.rotation.x = -0.35;
    this.legL.ankle.rotation.x = 0.3;
    this.legR.ankle.rotation.x = 0.25;
    this.hips.position.y = 0.92;
    this.hips.rotation.set(-0.18, 0, 0);
    this.torso.rotation.set(-0.1, 0, 0);
    this.head.rotation.set(0.15, 0, 0);
  }

  _poseFlight(s) {
    const { time, flySpeed, bank, pitch } = s;
    const fast = clamp(flySpeed / 60, 0, 1);
    const t = time;

    // Feet planted on the blade, front foot leading: the 御剑 riding stance.
    this.legL.hip.rotation.x = -0.26 - fast * 0.1;
    this.legR.hip.rotation.x = 0.3 + fast * 0.16;
    this.legL.hip.rotation.z = 0.06;
    this.legR.hip.rotation.z = -0.06;
    this.legL.knee.rotation.x = -0.42;
    this.legR.knee.rotation.x = -0.2;
    this.legL.ankle.rotation.x = 0.26;
    this.legR.ankle.rotation.x = 0.1;

    // One hand swept back, one raised in a sword mudra.
    this.armL.shoulder.rotation.x = 0.55 + fast * 0.5 + Math.sin(t * 1.1) * 0.03;
    this.armL.shoulder.rotation.z = 0.5 + fast * 0.35;
    this.armL.shoulder.rotation.y = 0;
    this.armL.elbow.rotation.x = -0.3;
    this.armL.wrist.rotation.x = -0.1;
    this.armR.shoulder.rotation.x = -0.75 - fast * 0.22;
    this.armR.shoulder.rotation.z = -0.3;
    this.armR.shoulder.rotation.y = 0;
    this.armR.elbow.rotation.x = -0.55;
    this.armR.wrist.rotation.x = -0.35;

    this.hips.position.y = 0.92 + Math.sin(t * 1.6) * 0.015;
    // Lean into the direction of travel, and roll with the turn.
    this.hips.rotation.x = -pitch * 0.35 - fast * 0.2;
    this.hips.rotation.y = 0;
    this.hips.rotation.z = bank * 0.55;
    this.torso.rotation.set(-fast * 0.12, bank * 0.25, 0);
    this.head.rotation.set(fast * 0.2 + pitch * 0.2, 0, -bank * 0.2);
  }

  /**
   * The dash: a short, committed lunge along the look direction.
   *
   * Three beats — coil, extend, settle — blended over whatever pose is
   * already running, so the same move reads from flight, from a sprint or
   * from the water without needing three versions of it.
   */
  _poseDash(s) {
    const t = clamp(s.dashT ?? 0, 0, 1);
    const w = clamp(s.dashWeight ?? 0, 0, 1);

    // Coil peaks early and is gone by the time the body extends.
    const coil = smoothstep(0.0, 0.12, t) * (1 - smoothstep(0.12, 0.3, t));
    const thrust = smoothstep(0.16, 0.34, t) * (1 - smoothstep(0.62, 1.0, t));
    const k = w * Math.max(coil, thrust);
    if (k < 0.001) return;

    const lead = this.armR;   // the sword hand
    const off = this.armL;

    // Coil: everything draws back and down. Thrust: everything commits
    // forward along the blade.
    const sx = -2.35 * thrust + 0.55 * coil;
    this._blend(lead.shoulder, sx, -0.15 * thrust, -0.12 - 0.3 * coil, k);
    this._blend(lead.elbow, -0.2 - 1.5 * coil, 0, 0, k);
    this._blend(lead.wrist, -0.1 - 0.4 * coil, 0, 0, k);

    this._blend(off.shoulder, 1.05 * thrust - 0.35 * coil, 0.2 * thrust, 0.75 + 0.3 * thrust, k);
    this._blend(off.elbow, -0.45 - 0.55 * coil, 0, 0, k);
    this._blend(off.wrist, -0.2, 0, 0, k);

    // Legs trail behind on the thrust and gather under the body on the coil.
    this._blend(this.legL.hip, -0.95 * thrust + 0.75 * coil, 0, 0.1, k);
    this._blend(this.legR.hip, -0.55 * thrust + 0.95 * coil, 0, -0.1, k);
    this._blend(this.legL.knee, -0.25 * thrust - 1.35 * coil, 0, 0, k);
    this._blend(this.legR.knee, -0.5 * thrust - 1.6 * coil, 0, 0, k);
    this._blend(this.legL.ankle, 0.45 * thrust + 0.2 * coil, 0, 0, k);
    this._blend(this.legR.ankle, 0.4 * thrust + 0.25 * coil, 0, 0, k);

    // The spine does the work: curl on the coil, stretch on the thrust.
    this._blend(this.hips, 0.42 * thrust - 0.3 * coil, 0.16 * thrust, 0, k);
    this._blend(this.torso, 0.3 * thrust - 0.42 * coil, -0.3 * thrust + 0.34 * coil, 0, k);
    this._blend(this.head, -0.35 * thrust + 0.1 * coil, -0.12 * thrust, 0, k);
    this.hips.position.y = lerp(this.hips.position.y, 0.92 - 0.1 * coil, k);
  }

  /** Lerp one joint toward a target orientation by weight w. */
  _blend(obj, x, y, z, w) {
    obj.rotation.x = lerp(obj.rotation.x, x, w);
    obj.rotation.y = lerp(obj.rotation.y, y, w);
    obj.rotation.z = lerp(obj.rotation.z, z, w);
  }

  dispose() {
    this.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
    });
    for (const m of this.materials) m.dispose();
  }
}
