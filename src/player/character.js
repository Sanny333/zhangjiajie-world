/**
 * The player character: a robed figure in the xianxia tradition, assembled
 * from primitives and animated procedurally — no skeletons, no clip data.
 *
 * Stands 1.8 m tall with its origin at the feet.
 *
 * The joint chain is hips → spine → torso → neck → head, with
 * shoulder → elbow → wrist → hand and hip → knee → ankle → foot. The extra
 * links are not decoration: a single rigid segment between the pelvis and
 * the shoulders means every pelvic movement is transmitted straight to the
 * head, which is what made the walk waddle. With a spine in between, the
 * pelvis can list and counter-rotate while the shoulders stay level, the way
 * a real one does.
 *
 * The skirt is not geometry hung off the hips — it is rebuilt each frame
 * around the legs (see skirt.js), so a swinging knee pushes the cloth out
 * instead of passing through it.
 *
 * ## Which way is forward
 *
 * The controller sets the character's yaw to `atan2(velocity.x, velocity.z)`,
 * so in the *root's* frame +Z is the direction of travel and -Z is the back
 * the camera normally looks at.
 *
 * The body is authored the other way round — facing -Z, the usual convention
 * for a model file — and `this.body` carries the half turn that reconciles
 * the two. Everything below is therefore in body space, where **-Z is the
 * front**: the face, the crossed collar and the knot are at -Z, the ponytail
 * and the spine band at +Z, and a forward lean is a negative rotation about
 * X. Nothing outside this class sees body space: the controller positions
 * and orients `root`, and offsets it computes (the sheathed sword) are in
 * root space, where +Z is forward.
 */

import * as THREE from 'three';
import { Ribbon } from './ribbon.js';
import { Skirt } from './skirt.js';
import { getFabric } from './fabric.js';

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

/** Exponential smoothing that behaves itself at any frame rate. */
function approach(current, target, rate, dt) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

const COLORS = {
  robe: 0xeef2f7,
  robeInner: 0xcfe0ec,
  trim: 0x2f6670,
  trimLight: 0x58929c,
  sash: 0x55a58c,
  drape: 0x7fb8c4,
  hair: 0x1b1a22,
  hairSheen: 0x2e2b3a,
  skin: 0xe8c6a4,
  boot: 0x4a4554,
  gold: 0xc8a96a,
};

const THIGH = 0.46;
const SHIN = 0.38;

/** Cloth: no metalness, middling roughness, so silk takes a soft highlight. */
function silk(color, opts = {}) {
  const { silk: map, bump } = getFabric();
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.58,
    metalness: 0.0,
    fog: true,
    ...(map ? { map, bumpMap: bump, bumpScale: 0.012 } : {}),
    ...opts,
  });
}

/** Plain surfaces — skin, hair, leather — that should not read as woven. */
function matte(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.65,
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

/** Lathe profile for the bodice: shoulders down to the sash, slightly bowed. */
function bodiceProfile() {
  const rows = [
    [1.50, 0.158],
    [1.44, 0.194],
    [1.36, 0.211],
    [1.26, 0.218],
    [1.16, 0.221],
    [1.10, 0.222],
    [1.045, 0.222],
  ];
  return rows.map(([y, r]) => new THREE.Vector2(r, y));
}

export class Character {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'character';

    // The half turn between root space (+Z forward, set by the controller)
    // and body space (-Z forward, how everything below is authored).
    this.body = new THREE.Group();
    this.body.name = 'body';
    this.body.rotation.y = Math.PI;
    this.root.add(this.body);

    const robeMat = silk(COLORS.robe, {
      emissive: new THREE.Color(0x1a2430),
      emissiveIntensity: 0.3,
      side: THREE.DoubleSide,
    });
    const skirtMat = silk(COLORS.robe, {
      emissive: new THREE.Color(0x1a2430),
      emissiveIntensity: 0.3,
      side: THREE.DoubleSide,
      vertexColors: true,
    });
    const innerMat = silk(COLORS.robeInner, { side: THREE.DoubleSide });
    const trimMat = silk(COLORS.trim, { roughness: 0.48, side: THREE.DoubleSide });
    const trimLightMat = silk(COLORS.trimLight, { roughness: 0.44 });
    const sashMat = silk(COLORS.sash, { roughness: 0.42 });
    const drapeMat = silk(COLORS.drape, { roughness: 0.4, side: THREE.DoubleSide });
    const skinMat = matte(COLORS.skin, { roughness: 0.72, emissive: new THREE.Color(0x201510), emissiveIntensity: 0.18 });
    const hairMat = matte(COLORS.hair, { roughness: 0.42, emissive: new THREE.Color(0x121018), emissiveIntensity: 0.35 });
    const bootMat = matte(COLORS.boot, { roughness: 0.62 });
    const goldMat = metal(COLORS.gold, { emissive: new THREE.Color(0x3a2d12), emissiveIntensity: 0.4 });
    this.materials = [
      robeMat, skirtMat, innerMat, trimMat, trimLightMat, sashMat,
      drapeMat, skinMat, hairMat, bootMat, goldMat,
    ];

    // --- hips ----------------------------------------------------------
    this.hips = new THREE.Group();
    this.hips.position.y = 0.92;
    this.body.add(this.hips);

    this.spine = new THREE.Group();
    this.spine.position.y = 0.05;
    this.hips.add(this.spine);

    this.skirtCloth = new Skirt(skirtMat, { thigh: THIGH, shin: SHIN });
    this.hips.add(this.skirtCloth.mesh);

    // A short over-robe at the hip, rigid, for the layered silhouette. It
    // sits well clear of the knees so it never needs to deform.
    const overGeo = new THREE.LatheGeometry(
      [[0.212, 1.005], [0.234, 0.96], [0.248, 0.915], [0.252, 0.885]].map(([r, y]) => new THREE.Vector2(r, y)),
      26
    );
    overGeo.translate(0, -0.92, 0);
    this.hips.add(new THREE.Mesh(overGeo, innerMat));

    const overHem = new THREE.Mesh(new THREE.TorusGeometry(0.252, 0.011, 6, 28), trimMat);
    overHem.rotation.x = Math.PI / 2;
    overHem.position.y = 0.885 - 0.92;
    this.hips.add(overHem);

    // --- sash ----------------------------------------------------------
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.248, 0.252, 0.135, 28, 1, true), sashMat);
    belt.position.y = 1.05 - 0.97;
    this.spine.add(belt);

    const beltEdge = new THREE.Mesh(new THREE.TorusGeometry(0.2565, 0.012, 8, 28), trimMat);
    beltEdge.rotation.x = Math.PI / 2;
    beltEdge.position.y = 0.978 - 0.97;
    this.spine.add(beltEdge);

    // The knot sits at the front — local forward is -Z — and the sword rides
    // the back, so the two sides read differently at a glance.
    const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.034, 0.013, 48, 6, 2, 3), sashMat);
    knot.position.set(0, 1.04 - 0.97, -0.253);
    knot.rotation.x = Math.PI / 2;
    this.spine.add(knot);

    const clasp = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), goldMat);
    clasp.scale.set(1, 1.4, 0.6);
    clasp.position.set(0, 1.1 - 0.97, -0.249);
    this.spine.add(clasp);

    // --- torso ---------------------------------------------------------
    this.torso = new THREE.Group();
    this.torso.position.y = 0.05;
    this.spine.add(this.torso);

    const bodiceGeo = new THREE.LatheGeometry(bodiceProfile(), 24);
    bodiceGeo.translate(0, -1.02, 0);
    this.torso.add(new THREE.Mesh(bodiceGeo, robeMat));

    // Crossed collar (交领) — two angled bands meeting at the sternum, on
    // the front only.
    for (const side of [1, -1]) {
      const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.44, 0.022), trimMat);
      lapel.position.set(side * 0.075, 0.33, -0.175);
      lapel.rotation.set(0.1, 0, side * 0.3);
      this.torso.add(lapel);
    }

    // A brocade band straight down the spine: the back needs its own motif.
    const backBand = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.46, 0.02), trimLightMat);
    backBand.position.set(0, 0.26, 0.198);
    backBand.rotation.x = -0.06;
    this.torso.add(backBand);

    const backMedal = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.009, 6, 18), goldMat);
    backMedal.position.set(0, 0.36, 0.212);
    this.torso.add(backMedal);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.168, 0.212, 0.13, 20, 1, true), trimMat);
    collar.position.y = 0.475;
    this.torso.add(collar);

    // Cloud shoulder (云肩): a short cape over the shoulders.
    const drapeGeo = new THREE.LatheGeometry(
      [[0.15, 0.475], [0.195, 0.43], [0.218, 0.38], [0.222, 0.335]].map(([r, y]) => new THREE.Vector2(r, y)),
      24
    );
    this.torso.add(new THREE.Mesh(drapeGeo, drapeMat));

    const drapeEdge = new THREE.Mesh(new THREE.TorusGeometry(0.222, 0.009, 6, 24), trimLightMat);
    drapeEdge.rotation.x = Math.PI / 2;
    drapeEdge.position.y = 0.335;
    this.torso.add(drapeEdge);

    // --- neck, head ------------------------------------------------------
    this.neck = new THREE.Group();
    this.neck.position.y = 0.52;
    this.torso.add(this.neck);

    const neckGeo = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.072, 0.13, 12), skinMat);
    neckGeo.position.y = 0.025;
    this.neck.add(neckGeo);

    this.head = new THREE.Group();
    this.head.position.y = 0.08;
    this.neck.add(this.head);
    this._buildHead(skinMat, hairMat, goldMat);

    // --- limbs ------------------------------------------------------------
    this.armL = this._buildArm(1, robeMat, trimMat, skinMat, innerMat);
    this.armR = this._buildArm(-1, robeMat, trimMat, skinMat, innerMat);
    this.torso.add(this.armL.shoulder, this.armR.shoulder);

    this.legL = this._buildLeg(1, bootMat, trimMat, goldMat);
    this.legR = this._buildLeg(-1, bootMat, trimMat, goldMat);
    this.hips.add(this.legL.hip, this.legR.hip);

    // --- cloth -------------------------------------------------------------
    this.sash = new Ribbon({
      segments: 20, length: 0.62, width: 0.09, color: COLORS.sash,
      waveFreq: 5.0, waveSpeed: 3.4, twist: 0.6,
      widthDir: new THREE.Vector3(1, 0, 0),
    });
    this.hips.add(this.sash.mesh);

    // Two short tails off the front knot.
    this.knotTails = [];
    for (const [x, sp] of [[0.045, 3.1], [-0.045, 3.6]]) {
      const tail = new Ribbon({
        segments: 10, length: 0.4, width: 0.065, color: COLORS.sash,
        waveFreq: 4.2, waveSpeed: sp, twist: 0.5, taper: 0.5,
        widthDir: new THREE.Vector3(1, 0, 0),
      });
      tail.anchor = new THREE.Vector3(x, 1.02 - 0.97, -0.251);
      this.knotTails.push(tail);
      this.spine.add(tail.mesh);
    }

    // taper near zero: a hanging sleeve stays wide all the way down, unlike
    // a sash, which narrows to a point.
    this.sleeveL = new Ribbon({
      segments: 12, length: 0.34, width: 0.17, color: COLORS.robe,
      waveFreq: 3.0, waveSpeed: 2.8, taper: 0.28, twist: 0.35,
      widthDir: new THREE.Vector3(1, 0, 0),
    });
    this.sleeveR = new Ribbon({
      segments: 12, length: 0.34, width: 0.17, color: COLORS.robe,
      waveFreq: 3.0, waveSpeed: 3.0, taper: 0.28, twist: 0.35,
      widthDir: new THREE.Vector3(1, 0, 0),
    });
    this.armL.elbow.add(this.sleeveL.mesh);
    this.armR.elbow.add(this.sleeveR.mesh);

    // --- hair: a long tail bound at the crown, falling down the back -------
    this.hairTails = [];
    for (const [len, wid, off, sp, tw] of [
      [0.86, 0.078, 0.0, 2.6, 0.75],
      [0.78, 0.058, 0.028, 3.1, 1.0],
      [0.72, 0.05, -0.026, 2.3, 0.7],
      [0.62, 0.042, 0.045, 3.5, 1.15],
      [0.58, 0.035, -0.042, 2.9, 0.9],
    ]) {
      const t = new Ribbon({
        segments: 16, length: len, width: wid, color: COLORS.hair,
        waveFreq: 2.4, waveSpeed: sp, twist: tw, twistFreq: 2.2, taper: 0.72,
        widthDir: new THREE.Vector3(1, 0, 0), cross: true,
      });
      // Anchors spread a little around the binding, and each lock leaves it
      // on a slightly different line. All of them sharing one origin and one
      // direction is what makes a tail read as a board stuck to the skull.
      t.anchor = new THREE.Vector3(off, 0.185 - Math.abs(off) * 0.35, 0.1 - Math.abs(off) * 0.25);
      t.fan = off * 2.6;
      t.droop = -Math.abs(off) * 1.1;
      this.hairTails.push(t);
      this.head.add(t.mesh);
    }

    // Scratch vectors reused every frame.
    this._v = new THREE.Vector3();
    this._flow = new THREE.Vector3();
    this._hairFlow = new THREE.Vector3(0, -1, 0.3).normalize();
    this._hairTarget = new THREE.Vector3();

    this.walkPhase = 0;
    this.swimPhase = 0;
    this.landCrouch = 0;
    this.runBlend = 0;
    this.moveBlend = 0;
    this._wasAirborne = false;
  }

  _buildHead(skinMat, hairMat, goldMat) {
    const h = this.head;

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

    // Hair: a close cap swept back into a bound crown.
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.121, 20, 16, 0, TAU, 0, Math.PI * 0.46), hairMat
    );
    cap.scale.set(0.99, 1.2, 1.05);
    cap.position.y = 0.128;
    cap.rotation.x = -0.12;
    h.add(cap);

    // The back of the skull is covered to where the tail is bound, so the
    // ponytail grows out of hair rather than out of scalp.
    const nape = new THREE.Mesh(
      new THREE.SphereGeometry(0.118, 16, 14, 0, TAU, 0, Math.PI * 0.62), hairMat
    );
    nape.scale.set(1.0, 1.05, 1.0);
    nape.position.set(0, 0.1, 0.022);
    nape.rotation.x = 0.55;
    h.add(nape);

    for (const side of [1, -1]) {
      const lock = new THREE.Mesh(new THREE.CapsuleGeometry(0.021, 0.14, 4, 8), hairMat);
      lock.scale.set(1, 1, 0.5);
      lock.position.set(side * 0.097, 0.085, 0.012);
      lock.rotation.set(0.1, 0, side * 0.08);
      h.add(lock);
    }

    // The binding: a gold ring and a pin where the tail starts.
    const bind = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.05, 0.055, 14), hairMat);
    bind.position.set(0, 0.205, 0.045);
    bind.rotation.x = -0.35;
    h.add(bind);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.008, 6, 16), goldMat);
    ring.rotation.x = Math.PI / 2 - 0.35;
    ring.position.set(0, 0.207, 0.045);
    h.add(ring);

    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.038, 0.05, 12), goldMat);
    crown.position.set(0, 0.235, -0.01);
    h.add(crown);

    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.2, 6), goldMat);
    pin.rotation.set(0, 0, Math.PI / 2);
    pin.position.set(0, 0.228, 0.012);
    h.add(pin);

    for (const side of [1, -1]) {
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 6), goldMat);
      tip.position.set(side * 0.1, 0.228, 0.012);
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
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.124, 0.32, 16, 1, true), robeMat);
    sleeve.position.y = -0.17;
    elbow.add(sleeve);

    const sleeveIn = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.118, 0.09, 16, 1, true), innerMat);
    sleeveIn.position.y = -0.3;
    elbow.add(sleeveIn);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.122, 0.129, 0.044, 16, 1, true), trimMat);
    cuff.position.y = -0.338;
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
    hip.position.set(side * 0.082, 0, 0);

    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.062, THIGH, 12), trimMat);
    thigh.position.y = -THIGH / 2;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -THIGH;
    hip.add(knee);

    const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), trimMat);
    knee.add(kneeCap);

    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.046, SHIN, 12), trimMat);
    shin.position.y = -SHIN / 2;
    knee.add(shin);

    // Boot wrap: the cuff of a tall boot, just below the knee.
    const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.058, 0.1, 12), bootMat);
    wrap.position.y = -0.3;
    knee.add(wrap);

    const ankle = new THREE.Group();
    ankle.position.y = -SHIN;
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

    // A landing compresses the body and springs back.
    const airborne = !s.grounded && !s.flying && !s.swimming;
    if (this._wasAirborne && s.grounded) this.landCrouch = 1;
    this._wasAirborne = airborne;
    if (this.landCrouch > 0) this.landCrouch = Math.max(0, this.landCrouch - dt * 3.4);

    if (s.swimming) this._poseSwim(s);
    else if (s.flying) this._poseFlight(s);
    else if (!s.grounded) this._poseFall(s);
    else this._poseGround(s);

    if (s.dashWeight > 0.001) this._poseDash(s);

    // The skirt reads the legs, so it has to run after the pose is settled.
    this.skirtCloth.update(dt, {
      legL: this.legL,
      legR: this.legR,
      speed: s.swimming ? s.speed : Math.max(s.speed, s.flying ? s.flySpeed * 0.35 : 0),
      time,
      swimming: s.swimming,
    });

    this._updateCloth(s, time, dt);
  }

  _updateCloth(s, time, dt) {
    // Cloth in water moves as if it were always streaming, however slowly.
    const streaming = s.swimming
      ? 0.55 + Math.min(0.4, s.speed / 12)
      : s.flying
        ? Math.min(1, s.flySpeed / 45)
        : Math.min(1, s.speed / 14);
    const stretch = 1 + streaming * 0.75;
    const amp = 0.05 + streaming * 0.085;

    // Sash trails behind and down; the faster you go, the flatter it flies.
    this._flow.set(0, -1, 0).lerp(this._v.set(0, 0.05, 1), streaming * 0.6).normalize();
    this.sash.update(time, this._v.set(0.2, 0.09, -0.03), this._flow, amp * 0.8, 1 + streaming * 0.35);

    // Knot tails hang at the front and lift as you move.
    this._flow.set(0, -1, 0).lerp(this._v.set(0, 0.05, 1), streaming * 0.85).normalize();
    for (const t of this.knotTails) {
      t.update(time * 1.15, t.anchor, this._flow, amp * 0.6, 1 + streaming * 0.5);
    }

    // Sleeves hang from the cuff in the forearm's own frame, so they swing
    // with the arm rather than with the body.
    this._flow.set(0, -1, 0).lerp(this._v.set(0, -0.1, 1), streaming * 0.5).normalize();
    this.sleeveL.update(time * 1.11, this._v.set(0, -0.32, 0), this._flow, amp * 0.6, 1 + streaming * 0.28);
    this.sleeveR.update(time * 0.95, this._v.set(0, -0.32, 0), this._flow, amp * 0.6, 1 + streaming * 0.28);

    this._updateHair(s, time, dt, streaming);
  }

  /**
   * The tail is heavy and it lags. Rather than pointing it straight at a
   * computed direction each frame — which snaps, and reads as a rigid rope —
   * the flow vector chases its target with a time constant, so the hair
   * arrives late and overshoots a little, the way real hair does.
   */
  _updateHair(s, time, dt, streaming) {
    const swish = Math.sin(this.walkPhase) * this.moveBlend * 0.3;
    if (s.swimming) {
      // Prone, the body's own -Y runs from the head toward the feet, so that
      // is where the tail should lie. Pointing it along the head's +Z sends
      // it out of the dorsal side, which for a face-down swimmer is straight
      // up out of the water and over the top of the head.
      this._hairTarget.set(swish * 0.3, -1.0, 0.15);
    } else {
      const lift = streaming * streaming * 0.62;
      this._hairTarget.set(swish * 0.5, -1 + lift * 0.45, 0.38 + lift * 0.8);
    }
    this._hairTarget.normalize();

    const rate = 5.5 + streaming * 3;

    this._hairFlow.x = approach(this._hairFlow.x, this._hairTarget.x, rate, dt);
    this._hairFlow.y = approach(this._hairFlow.y, this._hairTarget.y, rate, dt);
    this._hairFlow.z = approach(this._hairFlow.z, this._hairTarget.z, rate, dt);
    this._flow.copy(this._hairFlow).normalize();

    const hairAmp = 0.035 + streaming * 0.075 + Math.abs(swish) * 0.12;
    for (let i = 0; i < this.hairTails.length; i++) {
      const t = this.hairTails[i];
      this._v.copy(this._flow);
      this._v.x += t.fan;
      this._v.y += t.droop;
      this._v.normalize();
      t.update(time * (1 + i * 0.13), t.anchor, this._v, hairAmp * (1 - i * 0.14), 1 + streaming * 0.3);
    }
  }

  /**
   * Walking, running and sprinting.
   *
   * Three things make this read as a gait rather than as a mechanism:
   *
   * Stride length grows with speed. A constant stride means cadence rises
   * linearly with pace, and past a jog the legs simply blur.
   *
   * The legs adduct. Real feet track close to the centre line — the body
   * vaults over the planted foot and the swing leg passes inside it. Holding
   * them a fixed hip-width apart is the single biggest cause of a waddle.
   *
   * The pelvis and the shoulders disagree. The pelvis lists toward the
   * unsupported side and rotates with the swinging leg; the spine gives most
   * of that back so the shoulders and head stay level. Transmitting pelvic
   * movement straight up to the head is the other cause of a waddle.
   */
  _poseGround(s) {
    const { dt, time, speed } = s;

    // Blend the gait in and out rather than switching on a threshold, so
    // starting and stopping does not pop.
    const movingNow = speed > 0.3 ? 1 : 0;
    this.moveBlend = approach(this.moveBlend, movingNow, 7, dt);
    this.runBlend = approach(this.runBlend, clamp((speed - 5.5) / 8.5, 0, 1), 4.5, dt);
    const move = this.moveBlend;
    const run = this.runBlend;

    const stride = lerp(1.7, 4.0, run);
    if (speed > 0.3) this.walkPhase += (speed / stride) * dt * TAU;
    else this.walkPhase += dt * 0.6;

    const p = this.walkPhase;
    const swing = Math.sin(p);
    const amp = lerp(0.44, 0.92, run) * move;

    // --- legs -----------------------------------------------------------
    this.legL.hip.rotation.x = swing * amp;
    this.legR.hip.rotation.x = -swing * amp;

    // Adduction peaks at mid-stance, when the body is directly over the foot.
    const stanceL = Math.max(0, -Math.cos(p));
    const stanceR = Math.max(0, Math.cos(p));
    const adduct = (0.1 + run * 0.05) * move;
    this.legL.hip.rotation.z = 0.016 - stanceL * adduct;
    this.legR.hip.rotation.z = -0.016 + stanceR * adduct;
    this.legL.hip.rotation.y = -swing * 0.05 * move;
    this.legR.hip.rotation.y = swing * 0.05 * move;

    // Knee fold peaks at mid-swing and is gone by the time the thigh reaches
    // forward: a runner reaches for the ground with a straight shin.
    const foldL = Math.max(0, Math.cos(p - 0.35));
    const foldR = Math.max(0, Math.cos(p - 0.35 + Math.PI));
    const drive = (0.5 + run * 1.7) * move;
    const rest = lerp(0.07, 0.22, run * move);
    this.legL.knee.rotation.x = -(rest + foldL * drive);
    this.legR.knee.rotation.x = -(rest + foldR * drive);

    // Ankles: toe off at the end of stance, lift the toe through the swing.
    const ankAmp = (0.24 + run * 0.34) * move;
    this.legL.ankle.rotation.x = Math.sin(p + 0.6) * ankAmp + 0.05;
    this.legR.ankle.rotation.x = Math.sin(p + 0.6 + Math.PI) * ankAmp + 0.05;
    this.legL.ankle.rotation.z = 0;
    this.legR.ankle.rotation.z = 0;

    // --- arms -------------------------------------------------------------
    // Shoulder travel is deliberately modest and the elbow carries the rest.
    // A sprinter's upper arm barely moves; it is the forearm that drives,
    // held near a right angle. Swinging the whole arm from the shoulder is
    // what makes a run look like flapping.
    const armAmp = (0.3 + run * 0.34) * move;
    const bend = lerp(0.2, 1.42, run);
    const idle = Math.sin(time * 0.8) * 0.02 * (1 - move);
    this.armL.shoulder.rotation.x = -swing * armAmp;
    this.armR.shoulder.rotation.x = swing * armAmp;
    this.armL.shoulder.rotation.z = lerp(0.145, 0.075, run) + idle;
    this.armR.shoulder.rotation.z = -lerp(0.145, 0.075, run) - idle;
    this.armL.shoulder.rotation.y = swing * 0.07 * move;
    this.armR.shoulder.rotation.y = swing * 0.07 * move;
    // Positive is flexion. The forearm hangs along -Y and body-forward is
    // -Z, so a positive rotation about X brings the hand forward and up,
    // which is the way an elbow actually goes. These were all negative,
    // which is hyperextension: the arms bent backwards at the elbow.
    this.armL.elbow.rotation.x = bend + Math.max(0, -swing) * (0.18 + run * 0.2) * move;
    this.armR.elbow.rotation.x = bend + Math.max(0, swing) * (0.18 + run * 0.2) * move;
    this.armL.wrist.rotation.x = 0.1 + run * 0.1;
    this.armR.wrist.rotation.x = 0.1 + run * 0.1;
    this.armL.wrist.rotation.z = 0;
    this.armR.wrist.rotation.z = 0;

    // --- trunk --------------------------------------------------------------
    const crouch = this.landCrouch * this.landCrouch * 0.22;
    const bob = lerp(Math.sin(time * 1.3) * 0.008, Math.abs(Math.sin(p)) * (0.026 + run * 0.04), move);
    this.hips.position.y = 0.92 + bob - crouch - run * move * 0.055;

    // Pelvic list toward the unsupported side, mostly cancelled higher up.
    const list = (0.017 + run * 0.011) * move;
    this.hips.rotation.z = -Math.cos(p) * list;
    this.hips.rotation.x = 0;
    this.hips.rotation.y = swing * (0.045 + run * 0.055) * move;

    // Negative is forward: local forward is -Z, so a positive X rotation
    // would tip the chest away from the direction of travel. The lean is
    // split between the two spine joints so the back curves instead of
    // hinging at one point.
    this.spine.rotation.x = -lerp(0.012, 0.17, run) - crouch * 0.45;
    this.spine.rotation.z = Math.cos(p) * list * 0.75;
    this.spine.rotation.y = -this.hips.rotation.y * 1.35;

    this.torso.rotation.x = -lerp(0.02, 0.24, run) - crouch * 0.7;
    this.torso.rotation.z = Math.cos(p) * list * 0.3;
    this.torso.rotation.y = -swing * (0.03 + run * 0.05) * move + Math.sin(time * 0.55) * 0.03 * (1 - move);

    // The head stays level against the lean and does not ride the pelvis.
    const lean = this.spine.rotation.x + this.torso.rotation.x;
    this.neck.rotation.x = -lean * 0.72;
    this.neck.rotation.y = -(this.spine.rotation.y + this.torso.rotation.y) * 0.5;
    this.neck.rotation.z = -(this.hips.rotation.z + this.spine.rotation.z + this.torso.rotation.z) * 0.8;
    this.head.rotation.x = -lean * 0.18 + Math.abs(Math.sin(p)) * 0.012 * move;
    this.head.rotation.y = Math.sin(time * 0.4) * 0.06 * (1 - move);
    this.head.rotation.z = 0;
  }

  /**
   * A breaststroke.
   *
   * The body is laid prone by the controller; this just drives the limbs.
   *
   * The kick is four named beats rather than one sine. Driving tuck, spread
   * and snap off the same wave meant the legs spread while folding and
   * closed while extending, the exact reverse of a frog kick, so they never
   * pushed against anything. Amplitudes are kept moderate here on purpose:
   * the skirt deforms around the legs, and a kick wide enough to look good
   * bare would drag the cloth into a shape no robe makes.
   */
  _poseSwim(s) {
    const { dt, speed } = s;
    const moving = speed > 0.35;
    this.moveBlend = approach(this.moveBlend, 1, 5, dt);
    this.runBlend = approach(this.runBlend, 0, 5, dt);
    this.swimPhase += dt * (moving ? 0.5 + speed * 0.14 : 0.32);
    const u = this.swimPhase % 1;

    // Beats: tuck 0.00-0.26, spread 0.26-0.42, snap 0.42-0.58, glide 0.58-1.
    const tuck = smoothstep(0.0, 0.26, u) * (1 - smoothstep(0.42, 0.62, u));
    const spread = smoothstep(0.2, 0.42, u) * (1 - smoothstep(0.44, 0.58, u));
    const snap = smoothstep(0.42, 0.58, u) * (1 - smoothstep(0.6, 0.78, u));
    const glide = smoothstep(0.58, 0.72, u);

    const fold = tuck * 1.25;
    this.legL.hip.rotation.x = -0.08 + tuck * 0.42 - snap * 0.2;
    this.legR.hip.rotation.x = -0.08 + tuck * 0.42 - snap * 0.2;
    this.legL.hip.rotation.z = 0.06 + spread * 0.34 - snap * 0.07;
    this.legR.hip.rotation.z = -0.06 - spread * 0.34 + snap * 0.07;
    this.legL.hip.rotation.y = 0;
    this.legR.hip.rotation.y = 0;
    this.legL.knee.rotation.x = -(fold + spread * 0.42) * (1 - snap * 0.9);
    this.legR.knee.rotation.x = -(fold + spread * 0.42) * (1 - snap * 0.9);
    this.legL.ankle.rotation.x = 0.3 - spread * 0.42 + glide * 0.22;
    this.legR.ankle.rotation.x = 0.3 - spread * 0.42 + glide * 0.22;
    this.legL.ankle.rotation.z = 0;
    this.legR.ankle.rotation.z = 0;

    // Arms are a half-beat out of phase with the legs: you pull while the
    // legs recover and stretch out while the legs kick.
    const a = (u + 0.5) % 1;
    const aReach = smoothstep(0.55, 0.95, a);
    const aCatch = smoothstep(0.0, 0.18, a) * (1 - smoothstep(0.2, 0.42, a));
    const aPull = smoothstep(0.18, 0.4, a) * (1 - smoothstep(0.42, 0.62, a));
    const aRecover = smoothstep(0.42, 0.62, a) * (1 - smoothstep(0.62, 0.9, a));

    // The body is laid prone by the controller, so in body space it is still
    // standing and its long axis is +Y: reaching past the head means the
    // shoulders rotate almost the whole way over, not out to the front.
    const sweep = aCatch * 0.3 + aPull * 1.05 + aRecover * 0.5;
    const extend = 2.95 - sweep + aReach * 0.08;
    const splay = 0.1 + aCatch * 0.6 + aPull * 0.5 - aRecover * 0.3;
    const flex = 0.18 + aPull * 0.95 + aRecover * 1.4;
    this.armL.shoulder.rotation.set(extend, 0, splay);
    this.armR.shoulder.rotation.set(extend, 0, -splay);
    this.armL.elbow.rotation.x = flex;
    this.armR.elbow.rotation.x = flex;
    this.armL.wrist.rotation.set(0.18 + aPull * 0.25, 0, 0);
    this.armR.wrist.rotation.set(0.18 + aPull * 0.25, 0, 0);

    // The body undulates with the stroke and stretches out on the glide.
    this.hips.position.y = 0.92;
    this.hips.rotation.set(-0.05 + tuck * 0.1 - snap * 0.07, 0, 0);
    this.spine.rotation.set(-0.04 + aPull * 0.09, 0, 0);
    this.torso.rotation.set(-0.08 + aPull * 0.12 - glide * 0.05, 0, 0);
    // Head lifts to breathe on the pull, drops back down on the glide.
    this.neck.rotation.set(-0.3 - aPull * 0.22 + glide * 0.1, 0, 0);
    this.head.rotation.set(-0.12 - aPull * 0.08, 0, 0);
  }

  _poseFall(s) {
    const { time, dt } = s;
    this.moveBlend = approach(this.moveBlend, 1, 4, dt);
    const t = time * 2.2;
    // Arms up, legs loose — a controlled, weightless fall.
    this.armL.shoulder.rotation.set(1.9 + Math.sin(t) * 0.12, 0, 0.55);
    this.armR.shoulder.rotation.set(1.9 + Math.sin(t + 1.3) * 0.12, 0, -0.55);
    this.armL.elbow.rotation.x = 0.35;
    this.armR.elbow.rotation.x = 0.35;
    this.armL.wrist.rotation.set(-0.2, 0, 0);
    this.armR.wrist.rotation.set(-0.2, 0, 0);
    this.legL.hip.rotation.set(-0.35 + Math.sin(t * 0.8) * 0.1, 0, 0.08);
    this.legR.hip.rotation.set(0.2 + Math.sin(t * 0.8 + 2) * 0.1, 0, -0.08);
    this.legL.knee.rotation.x = -0.7;
    this.legR.knee.rotation.x = -0.35;
    this.legL.ankle.rotation.set(0.3, 0, 0);
    this.legR.ankle.rotation.set(0.25, 0, 0);
    this.hips.position.y = 0.92;
    this.hips.rotation.set(-0.12, 0, 0);
    this.spine.rotation.set(-0.06, 0, 0);
    this.torso.rotation.set(-0.1, 0, 0);
    this.neck.rotation.set(0.14, 0, 0);
    this.head.rotation.set(0.06, 0, 0);
  }

  _poseFlight(s) {
    const { time, flySpeed, bank, pitch, dt } = s;
    const fast = clamp(flySpeed / 60, 0, 1);
    this.moveBlend = approach(this.moveBlend, 1, 4, dt);
    this.runBlend = approach(this.runBlend, 0, 4, dt);
    const t = time;

    // Feet planted on the blade, front foot leading: the 御剑 riding stance.
    this.legL.hip.rotation.set(-0.26 - fast * 0.1, 0, 0.06);
    this.legR.hip.rotation.set(0.3 + fast * 0.16, 0, -0.06);
    this.legL.knee.rotation.x = -0.42;
    this.legR.knee.rotation.x = -0.2;
    this.legL.ankle.rotation.set(0.26, 0, 0);
    this.legR.ankle.rotation.set(0.1, 0, 0);

    // One hand swept back, one raised in a sword mudra.
    this.armL.shoulder.rotation.set(-(0.55 + fast * 0.5) + Math.sin(t * 1.1) * 0.03, 0, 0.5 + fast * 0.35);
    this.armL.elbow.rotation.x = 0.3;
    this.armL.wrist.rotation.set(0.1, 0, 0);
    this.armR.shoulder.rotation.set(0.75 + fast * 0.22, 0, -0.3);
    this.armR.elbow.rotation.x = 0.55;
    this.armR.wrist.rotation.set(0.35, 0, 0);

    this.hips.position.y = 0.92 + Math.sin(t * 1.6) * 0.015;
    // Lean into the direction of travel, and roll with the turn.
    this.hips.rotation.set(-pitch * 0.35 - fast * 0.12, 0, bank * 0.4);
    this.spine.rotation.set(-fast * 0.06, bank * 0.12, bank * 0.15);
    this.torso.rotation.set(-fast * 0.08, bank * 0.18, 0);
    this.neck.rotation.set(fast * 0.14 + pitch * 0.15, 0, -bank * 0.12);
    this.head.rotation.set(fast * 0.07 + pitch * 0.06, 0, -bank * 0.08);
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

    const coil = smoothstep(0.0, 0.12, t) * (1 - smoothstep(0.12, 0.3, t));
    const thrust = smoothstep(0.16, 0.34, t) * (1 - smoothstep(0.68, 1.0, t));
    // The blow: a short spike inside the thrust where the body commits and
    // the arm snaps out to its full reach.
    const pierce = smoothstep(0.16, 0.38, t) * (1 - smoothstep(0.52, 0.8, t));
    const k = w * Math.max(coil, thrust);
    if (k < 0.001) return;

    const lead = this.armR;   // the sword hand
    const off = this.armL;

    // The sword arm draws back and across on the coil, then drives the blade
    // out along the line of travel.
    // A thrust runs out level along the line of travel, a little above the
    // horizontal. 2.35 rad put the arm at 135 degrees, pointing at the sky.
    const sx = 1.78 * thrust + 0.22 * pierce - 0.55 * coil;
    this._blend(lead.shoulder, sx, 0.15 * thrust, -0.12 - 0.3 * coil, k);
    // The elbow straightens through the blow: that is what makes it a
    // thrust rather than a shove.
    this._blend(lead.elbow, 0.2 + 1.5 * coil - 0.15 * thrust - 0.18 * pierce, 0, 0, k);
    this._blend(lead.wrist, 0.1 + 0.4 * coil, 0, 0, k);

    this._blend(off.shoulder, -1.05 * thrust + 0.35 * coil, -0.2 * thrust, 0.75 + 0.3 * thrust, k);
    this._blend(off.elbow, 0.45 + 0.55 * coil, 0, 0, k);
    this._blend(off.wrist, 0.2, 0, 0, k);

    this._blend(this.legL.hip, -0.95 * thrust + 0.75 * coil, 0, 0.1, k);
    this._blend(this.legR.hip, -0.55 * thrust + 0.95 * coil, 0, -0.1, k);
    this._blend(this.legL.knee, -0.25 * thrust - 1.35 * coil, 0, 0, k);
    this._blend(this.legR.knee, -0.5 * thrust - 1.6 * coil, 0, 0, k);
    this._blend(this.legL.ankle, 0.45 * thrust + 0.2 * coil, 0, 0, k);
    this._blend(this.legR.ankle, 0.4 * thrust + 0.25 * coil, 0, 0, k);

    // The spine does the work: curl on the coil, stretch on the thrust.
    // Negative is forward in body space, so a lunge drives the trunk
    // negative; these were positive, which arched the back away from the
    // blade it was supposed to be behind.
    this._blend(this.hips, -0.3 * thrust - 0.12 * pierce + 0.2 * coil, -0.1 * thrust, 0, k);
    this._blend(this.spine, -0.14 * thrust + 0.18 * coil, 0.14 * thrust - 0.16 * coil, 0, k);
    this._blend(this.torso, -0.2 * thrust + 0.26 * coil, 0.18 * thrust - 0.2 * coil, 0, k);
    this._blend(this.neck, 0.3 * thrust - 0.1 * coil, 0.08 * thrust, 0, k);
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
    this.skirtCloth.dispose();
    for (const m of this.materials) m.dispose();
  }
}
