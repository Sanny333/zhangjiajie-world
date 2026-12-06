/**
 * Player controller: a third-person camera, walking on the valley floor and
 * the summits, and flight astride the sword.
 *
 * The two movement modes share one position and one velocity; switching is a
 * matter of which integrator runs and how the sword is posed.
 */

import * as THREE from 'three';
import { Character } from './character.js';
import { Sword, SwordTrail, SummonBurst } from './sword.js';
import {
  PLAYER,
  DASH,
  SWIM,
  probeHeight,
  stepGround,
  stepFlight,
  stepSwim,
  accelerateTowards,
  applyGroundFriction,
  applyDrag,
  clampSpeed,
} from './physics.js';

const UP = new THREE.Vector3(0, 1, 0);
/** The blade geometry runs along +Z from the guard, tip forward. */
const BLADE_AXIS = new THREE.Vector3(0, 0, 1);

export const MODE = { GROUND: 'ground', FLYING: 'flying', SWIMMING: 'swimming' };

export class PlayerController {
  constructor(world, camera, scene) {
    this.world = world;
    this.camera = camera;
    this.scene = scene;

    this.position = new THREE.Vector3(world.spawn.x, 0, world.spawn.z);
    this.position.y = probeHeight(world, this.position.x, this.position.z, PLAYER.radius, Infinity);
    this.velocity = new THREE.Vector3();

    this.mode = MODE.GROUND;
    this.grounded = true;
    this.charge = 0; // 0 sheathed, 1 fully summoned
    this.facing = 0;
    this.bank = 0;
    this.pitchLean = 0;
    this.time = 0;
    this.airTime = 0;
    this.speed = 0;
    this.flySpeed = 0;
    this.boundaryWarning = 0;
    /** Frames spent scraping along rock while flying, and the speed carried
     *  through the most recent contact. */
    this.contactCount = 0;
    this.speedOnContact = 0;

    /** Dash: -1 when idle, otherwise seconds elapsed into the move. */
    this.dashTimer = -1;
    this.dashCooldown = 0;
    this.dashDir = new THREE.Vector3(0, 0, -1);

    /** 0 on land, 1 fully prone in the water. Drives the swimming pose. */
    this.swimLean = 0;
    /** Metres of water over the character's head; 0 at the surface. */
    this.submersion = 0;
    this.waterDepth = 0;
    this.waterSurface = -Infinity;

    // --- camera rig ---------------------------------------------------
    this.yaw = Math.PI;
    this.pitch = 0.06;
    this.distance = 6.2;
    this.targetDistance = 6.2;
    this.zoomBias = 0;
    this.camPos = new THREE.Vector3();
    this.camTarget = new THREE.Vector3();
    this._camSmoothed = new THREE.Vector3();
    this._targetSmoothed = new THREE.Vector3();
    this._firstFrame = true;

    // --- visuals -------------------------------------------------------
    this.character = new Character();
    scene.add(this.character.root);

    this.sword = new Sword();
    scene.add(this.sword.root);

    this.trail = new SwordTrail();
    scene.add(this.trail.mesh);

    this.burst = new SummonBurst();
    scene.add(this.burst.mesh);

    this.landFx = new SummonBurst();
    this.landFx.material.color.set(0xffe2b0);
    scene.add(this.landFx.mesh);

    this.dashFx = new SummonBurst();
    this.dashFx.material.color.set(0x9fe8ff);
    scene.add(this.dashFx.mesh);

    // Scratch objects.
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._gfwd = new THREE.Vector3();
    this._desired = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._qa = new THREE.Quaternion();
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._swordGround = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
    this._euler = new THREE.Euler();
    this._qb = new THREE.Quaternion();
    this._v3 = new THREE.Vector3();

    this.trail.reset(this.position);
    this.events = { onMount: null, onDismount: null, onLand: null, onStep: null };
    this._stepTimer = 0;
  }

  get altitude() {
    return this.position.y - this.groundBelow;
  }

  /** Camera basis vectors for the current look angles. */
  _updateBasis() {
    const cp = Math.cos(this.pitch);
    this._fwd.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    this._gfwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this._right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  toggleFlight() {
    if (this.mode === MODE.FLYING) this._dismount();
    else this._mount(false);
  }

  /**
   * Into the water.
   *
   * @param {number} impact downward speed on entry, which sizes the splash
   */
  _enterWater(impact) {
    if (this.mode === MODE.SWIMMING) return;
    const wasFlying = this.mode === MODE.FLYING;
    this.mode = MODE.SWIMMING;
    this.grounded = false;
    // Water kills momentum fast.
    this.velocity.x *= 0.35;
    this.velocity.z *= 0.35;
    this.velocity.y = Math.max(this.velocity.y * 0.3, -7);
    if (this.events.onEnterWater) {
      this.events.onEnterWater({
        x: this.position.x,
        y: this.waterSurface,
        z: this.position.z,
        impact,
        wasFlying,
      });
    }
  }

  /** Back onto dry land. */
  _leaveWater() {
    if (this.mode !== MODE.SWIMMING) return;
    this.mode = MODE.GROUND;
    this.grounded = false;
    this.velocity.y = Math.max(this.velocity.y, 0);
    if (this.events.onLeaveWater) this.events.onLeaveWater();
  }

  _mount(silent) {
    if (this.mode === MODE.FLYING) return;
    this.mode = MODE.FLYING;
    this.grounded = false;
    this.velocity.y = Math.max(this.velocity.y, 0) + 7.5;
    this.burst.fire(this._v.copy(this.position).setY(this.position.y + 0.1));
    this.trail.reset(this._swordWorldPosition(this._v2));
    if (!silent && this.events.onMount) this.events.onMount();
  }

  _dismount() {
    if (this.mode === MODE.GROUND) return;
    this.mode = MODE.GROUND;
    this.grounded = false;
    // Keep momentum, but shed the upward part so you settle rather than soar.
    if (this.velocity.y > 0) this.velocity.y *= 0.3;
    this.velocity.x *= 0.55;
    this.velocity.z *= 0.55;
    if (this.events.onDismount) this.events.onDismount();
  }

  update(dt, input) {
    this.time += dt;

    // --- look ------------------------------------------------------
    this.yaw -= input.lookDX;
    this.pitch = THREE.MathUtils.clamp(this.pitch - input.lookDY, -1.32, 1.28);
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
    this._updateBasis();

    if (input.toggleFly) this.toggleFlight();

    // --- dash ------------------------------------------------------
    if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    if (this.dashTimer >= 0) {
      this.dashTimer += dt;
      if (this.dashTimer >= DASH.duration) this.dashTimer = -1;
    }
    if (input.dash) this.dash();

    const prevYaw = this.facing;

    if (this.mode === MODE.FLYING) this._updateFlight(dt, input);
    else if (this.mode === MODE.SWIMMING) this._updateSwim(dt, input);
    else this._updateGround(dt, input);

    // How deep the body is sitting, for the pose and the underwater effects.
    this.waterSurface = this.world.waterLevelAt(this.position.x, this.position.z);
    this.waterDepth = this.waterSurface - this.world.terrainHeight(this.position.x, this.position.z);
    this.submersion = this.waterSurface - this.position.y;
    const leanTarget = this.mode === MODE.SWIMMING ? 1 : 0;
    this.swimLean += (leanTarget - this.swimLean) * Math.min(1, dt * 5.5);

    // Bank smoothly with how fast the heading is swinging.
    let dYaw = this.facing - prevYaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    const bankTarget =
      this.mode === MODE.FLYING
        ? THREE.MathUtils.clamp((-dYaw / Math.max(dt, 1e-4)) * 0.16, -0.85, 0.85)
        : 0;
    this.bank += (bankTarget - this.bank) * Math.min(1, dt * 5);

    // --- charge / sword state -------------------------------------
    const chargeTarget = this.mode === MODE.FLYING ? 1 : 0;
    this.charge += (chargeTarget - this.charge) * Math.min(1, dt * 4.5);

    // A single non-finite value would propagate through every matrix in the
    // scene and blank the whole render, with no way back. Catch it here.
    if (!Number.isFinite(this.position.x + this.position.y + this.position.z)) {
      this.recoverFromInvalidState();
    }

    this.groundBelow = probeHeight(
      this.world,
      this.position.x,
      this.position.z,
      PLAYER.radius,
      this.position.y
    );

    this._updateVisuals(dt);
    this._updateCamera(dt);
  }

  /* ---------------------------------------------------------------- *
   * On foot
   * ---------------------------------------------------------------- */

  _updateGround(dt, input) {
    const wasGrounded = this.grounded;

    const want = this._desired.set(0, 0, 0);
    want.addScaledVector(this._gfwd, input.forward);
    want.addScaledVector(this._right, input.right);
    const moving = want.lengthSq() > 1e-6;
    if (moving) want.normalize();

    const maxSpeed = input.boost ? PLAYER.runSpeed : PLAYER.walkSpeed;
    const accel = this.grounded ? PLAYER.groundAccel : PLAYER.airAccel;

    if (this.isDashing()) {
      // A lunge on foot: horizontal only, so a dash never becomes a jump.
      this.velocity.x = this.dashDir.x * DASH.groundSpeed;
      this.velocity.z = this.dashDir.z * DASH.groundSpeed;
    } else if (moving) {
      accelerateTowards(this.velocity, want.x * maxSpeed, want.z * maxSpeed, accel, dt);
    } else if (this.grounded) {
      applyGroundFriction(this.velocity, PLAYER.groundFriction, dt);
    }

    if (input.jump && this.grounded) {
      this.velocity.y = PLAYER.jumpSpeed;
      this.grounded = false;
    }

    const r = stepGround(this.world, this.position, this.velocity, dt, wasGrounded);
    this.grounded = r.grounded;
    this.airTime = r.grounded ? 0 : this.airTime + dt;

    // Waded or fell in.
    if (this._shouldSwim()) {
      this._enterWater(-this.velocity.y);
      return;
    }

    if (r.grounded && !wasGrounded && r.landedHard > 6) {
      this.landFx.fire(this._v.copy(this.position).setY(this.position.y + 0.08));
      if (this.events.onLand) this.events.onLand(r.landedHard);
    }

    // The sword catches you before a long fall ends badly. The thresholds are
    // chosen so a deliberate hop off a ledge (under about forty metres) still
    // lands on its own; only a genuinely long drop summons the blade.
    if (!r.grounded && this.velocity.y < -28) {
      const clearance = this.position.y - r.ground;
      if (clearance < 22) {
        this._mount(false);
        this.velocity.y = Math.max(this.velocity.y * 0.15, -6);
        this.caughtBySword = true;
        return;
      }
    }

    this.speed = Math.hypot(this.velocity.x, this.velocity.z);
    this.flySpeed = 0;

    if (moving) {
      const target = Math.atan2(want.x, want.z);
      this.facing = angleLerp(this.facing, target, Math.min(1, dt * 11));
    }

    // Footsteps.
    if (r.grounded && this.speed > 0.6) {
      this._stepTimer += (this.speed / 1.9) * dt;
      if (this._stepTimer >= 0.5) {
        this._stepTimer -= 0.5;
        if (this.events.onStep) this.events.onStep(this.speed);
      }
    }
  }

  /* ---------------------------------------------------------------- *
   * Sword flight
   * ---------------------------------------------------------------- */

  _updateFlight(dt, input) {
    // While the dash is driving, it owns the velocity outright: no thrust,
    // no drag, and a speed ceiling of its own so the usual clamp cannot eat
    // the lunge when you are not holding boost.
    const driving = this.isDashing();
    const maxSpeed = driving
      ? DASH.speed
      : input.boost ? PLAYER.flyBoostSpeed : PLAYER.flySpeed;

    if (driving) {
      this.velocity.copy(this.dashDir).multiplyScalar(DASH.speed);
    } else {
      // Thrust follows the camera, pitch included: you go where you look.
      const a = this._desired.set(0, 0, 0);
      a.addScaledVector(this._fwd, input.forward);
      a.addScaledVector(this._right, input.right);
      if (a.lengthSq() > 1e-6) a.normalize();

      const accel = PLAYER.flyAccel * (input.boost ? 1.7 : 1);
      this.velocity.addScaledVector(a, accel * dt);

      // Dedicated vertical trim, independent of where the camera points.
      const lift = (input.up ? 1 : 0) - (input.down ? 1 : 0);
      if (lift !== 0) this.velocity.y += lift * PLAYER.flyLift * dt;

      // Gentle settling when you stop thrusting, so hovering feels deliberate.
      const thrusting = a.lengthSq() > 1e-6 || lift !== 0;
      applyDrag(this.velocity, thrusting ? PLAYER.flyDrag * 0.55 : PLAYER.flyDrag * 1.6, dt);
      if (!thrusting) this.velocity.y -= 1.6 * dt;
    }

    this.flySpeed = clampSpeed(this.velocity, maxSpeed);

    const r = stepFlight(this.world, this.position, this.velocity, dt);
    this.boundaryWarning = r.boundary;

    // Fly into a lake and the water takes you; the blade is dismissed.
    if (this._shouldSwim()) {
      this.charge = 0;
      this._enterWater(-this.velocity.y);
      return;
    }
    this.lastFlightResolve = r;
    if (r.pushed) {
      this.contactCount++;
      this.speedOnContact = Math.hypot(this.velocity.x, this.velocity.y, this.velocity.z);
    }

    this.speed = Math.hypot(this.velocity.x, this.velocity.z);

    // Face the direction of travel; fall back to the camera when hovering.
    if (this.speed > 1.2) {
      this.facing = angleLerp(
        this.facing,
        Math.atan2(this.velocity.x, this.velocity.z),
        Math.min(1, dt * 4.5)
      );
    } else {
      this.facing = angleLerp(this.facing, this.yaw + Math.PI, Math.min(1, dt * 2.2));
    }

    const horiz = Math.max(this.speed, 0.001);
    this.pitchLean = THREE.MathUtils.clamp(Math.atan2(this.velocity.y, horiz), -1.1, 1.1);
  }

  /* ---------------------------------------------------------------- *
   * Swimming
   * ---------------------------------------------------------------- */

  _updateSwim(dt, input) {
    const surface = this.world.waterLevelAt(this.position.x, this.position.z);
    const submerged = surface - this.position.y > SWIM.submergeDepth;

    // Under the surface you swim where you look; at the surface you cannot
    // dive by tipping the camera down, which would be maddening.
    const basis = submerged ? this._fwd : this._gfwd;
    const a = this._desired.set(0, 0, 0);
    a.addScaledVector(basis, input.forward);
    a.addScaledVector(this._right, input.right);
    if (a.lengthSq() > 1e-6) a.normalize();
    this.velocity.addScaledVector(a, SWIM.accel * dt);

    const diving = input.down;
    if (input.up) this.velocity.y += SWIM.verticalThrust * dt;
    if (diving) this.velocity.y -= SWIM.verticalThrust * dt;

    // Buoyancy, unless you are deliberately swimming down.
    if (!diving) {
      const target = surface - SWIM.floatDepth;
      const spring = THREE.MathUtils.clamp(
        (target - this.position.y) * SWIM.buoyancy,
        -2,
        SWIM.maxRise
      );
      this.velocity.y += spring * dt;
    }

    applyDrag(this.velocity, SWIM.drag, dt);
    const maxSpeed = input.boost ? PLAYER.swimFastSpeed : PLAYER.swimSpeed;
    this.flySpeed = 0;
    clampSpeed(this.velocity, maxSpeed);

    const r = stepSwim(this.world, this.position, this.velocity, dt);
    this.speed = Math.hypot(this.velocity.x, this.velocity.z);
    this.boundaryWarning = 0;

    // Face the way you are swimming, and pitch with the climb or dive.
    if (this.speed > 0.5) {
      this.facing = angleLerp(
        this.facing,
        Math.atan2(this.velocity.x, this.velocity.z),
        Math.min(1, dt * 5)
      );
    }
    this.pitchLean = THREE.MathUtils.clamp(
      Math.atan2(this.velocity.y, Math.max(this.speed, 0.4)),
      -0.9,
      0.9
    );

    // Shallow enough to stand up in again?
    if (r.depth < SWIM.exitDepth) this._leaveWater();
  }

  /** True while the dash is still applying thrust (not during recovery). */
  isDashing() {
    return this.dashTimer >= 0 && this.dashTimer < DASH.driveTime;
  }

  /** Seconds until the dash is available again. */
  dashReadyIn() {
    return this.dashCooldown;
  }

  /**
   * How far the sword is drawn into the hand, 0..1.
   *
   * It snaps out fast and is put away over the recovery, so the blade is
   * already committed by the time the body extends and is back on the
   * shoulder before control returns.
   */
  wieldBlend() {
    if (this.dashTimer < 0) return 0;
    // Normalised progress, the same scale the pose envelopes use, so the
    // blade is in the hand exactly while the body is driving it.
    const u = this.dashTimer / DASH.duration;
    return (
      THREE.MathUtils.smoothstep(u, 0, 0.16) *
      (1 - THREE.MathUtils.smoothstep(u, 0.72, 1))
    );
  }

  /**
   * The blow itself: a sharp extension of the blade along the line of
   * travel, peaking in the middle of the lunge. Without it the sword simply
   * rides along in the hand and the dash reads as a dodge, not a strike.
   */
  pierceBlend() {
    if (this.dashTimer < 0) return 0;
    const u = this.dashTimer / DASH.duration;
    return (
      THREE.MathUtils.smoothstep(u, 0.16, 0.38) *
      (1 - THREE.MathUtils.smoothstep(u, 0.52, 0.8))
    );
  }

  /**
   * Throw a dash along the look direction.
   *
   * Returns false if it is on cooldown, already running, or the character is
   * in the water, where the move has no footing to push against.
   */
  dash() {
    if (this.dashCooldown > 0 || this.dashTimer >= 0) return false;
    if (this.mode === MODE.SWIMMING) return false;

    this.dashTimer = 0;
    this.dashCooldown = DASH.cooldown;
    this.dashDir.copy(this._fwd);
    if (this.mode === MODE.GROUND) this.dashDir.y = 0;
    if (this.dashDir.lengthSq() < 1e-8) this.dashDir.set(0, 0, -1);
    this.dashDir.normalize();

    this.dashFx.fire(this._v.copy(this.position).setY(this.position.y + 0.9));
    return true;
  }

  /** True when the body is deep enough in water to be swimming. */
  _shouldSwim() {
    const surface = this.world.waterLevelAt(this.position.x, this.position.z);
    const depth = surface - this.world.terrainHeight(this.position.x, this.position.z);
    return depth > SWIM.enterDepth && surface - this.position.y > 1.0;
  }

  /* ---------------------------------------------------------------- *
   * Visuals
   * ---------------------------------------------------------------- */

  _swordWorldPosition(out) {
    return out.copy(this.position).setY(this.position.y - 0.08);
  }

  _updateVisuals(dt) {
    const c = this.character;
    // Riding adds a small lift so the feet sit on the blade, not in it.
    const ride = this.charge * 0.12;

    if (this.swimLean > 0.001) {
      // Lay the body out along the water. The character model is built
      // standing, with its origin at the feet, so tipping it forward also has
      // to walk the origin backwards and up — otherwise the swimmer pivots
      // around their ankles and the head ends up two metres in front.
      const pitch = this.swimLean * (1.38 - this.pitchLean * 0.55);
      this._euler.set(pitch, this.facing, 0, 'YXZ');
      c.root.quaternion.setFromEuler(this._euler);
      const sin = Math.sin(pitch);
      c.root.position.set(
        this.position.x - Math.sin(this.facing) * 0.85 * sin,
        this.position.y + 0.5 * sin + ride,
        this.position.z - Math.cos(this.facing) * 0.85 * sin
      );
    } else {
      this._euler.set(0, this.facing, 0, 'YXZ');
      c.root.quaternion.setFromEuler(this._euler);
      c.root.position.copy(this.position);
      c.root.position.y += ride;
    }

    c.update({
      dt,
      time: this.time,
      speed: this.speed,
      grounded: this.grounded,
      flying: this.mode === MODE.FLYING,
      swimming: this.mode === MODE.SWIMMING,
      flySpeed: this.flySpeed,
      bank: this.bank,
      pitch: this.pitchLean,
      dashT: this.dashTimer >= 0 ? this.dashTimer / DASH.duration : 0,
      dashWeight: this.dashTimer >= 0 ? 1 : 0,
    });

    // --- sword pose: lerp between "at the back" and "underfoot" -----
    const g = this._swordGround;
    // Sheathed: slung across the back, hilt above the right shoulder, blade
    // falling to the left hip.
    //
    // This offset is in the character's ROOT frame, where +Z is the heading
    // — facing is atan2(velocity.x, velocity.z) — so the back is -Z. (The
    // body mesh inside is authored facing -Z and carries a half turn of its
    // own; that does not apply here.)
    const bob = Math.sin(this.time * 1.6) * 0.02;
    c.root.updateMatrixWorld();
    g.pos.set(0.19, 1.3 + bob, -0.23).applyMatrix4(c.root.matrixWorld);
    this._v2.set(-0.38, -0.86, -0.34 - Math.sin(this.time * 0.9) * 0.03).normalize();
    this._qb.setFromUnitVectors(BLADE_AXIS, this._v2);
    g.quat.copy(c.root.quaternion).multiply(this._qb);

    // Riding: level under the feet, nose along the heading, rolled into turns.
    const flyPos = this._v.copy(this.position).setY(this.position.y - 0.1 + ride);
    // Matrix4.lookAt puts +Z along (eye - target), and the blade points +Z,
    // so aim the "target" backwards along the heading.
    this._v2.set(Math.sin(this.facing), 0, Math.cos(this.facing));
    this._v3.copy(flyPos).sub(this._v2);
    this._m.lookAt(flyPos, this._v3, UP);
    this._qa.setFromRotationMatrix(this._m);
    // Nose up when climbing: +X rotation tips +Z toward -Y, hence the sign.
    this._euler.set(-this.pitchLean * 0.5, 0, this.bank, 'XYZ');
    this._qb.setFromEuler(this._euler);
    this._qa.multiply(this._qb);

    const k = smoothCharge(this.charge);
    this.sword.root.position.lerpVectors(g.pos, flyPos, k);
    this.sword.root.quaternion.copy(g.quat).slerp(this._qa, k);
    // Small and quiet at the back; it grows as it is summoned.
    let scale = 0.78 + k * 1.05;

    // --- dash: the blade comes off the back and into the hand ---------
    // The dash is the sword attack, so it should be made with the sword.
    // The blade leaves whatever it was doing — stowed across the back, or
    // level underfoot — turns in the air, and drives out along the line of
    // travel from the leading hand.
    const wield = this.wieldBlend();
    if (wield > 0.001) {
      this._v3.setFromMatrixPosition(c.armR.wrist.matrixWorld);
      // The root of the sword is its guard, so step along the blade to put
      // the grip, not the crossguard, in the fist — then drive it further
      // out through the blow.
      this._v3.addScaledVector(this.dashDir, 0.19 + this.pierceBlend() * 0.46);
      this.sword.root.position.lerp(this._v3, wield);
      this._qb.setFromUnitVectors(BLADE_AXIS, this.dashDir);
      this.sword.root.quaternion.slerp(this._qb, wield);
      scale = THREE.MathUtils.lerp(scale, 1.18, wield);
    }

    this.sword.root.scale.setScalar(scale);
    this.sword.update(this.time, Math.max(this.charge, wield), this.flySpeed);

    // --- trail --------------------------------------------------------
    this.trail.update(
      this.sword.root.position,
      this.camera.position,
      Math.max(
        Math.max(0, this.charge - 0.15) * Math.min(1, 0.25 + this.flySpeed / 40),
        wield * 0.95
      )
    );

    this.burst.update(dt);
    this.landFx.update(dt);
    this.dashFx.update(dt);
  }

  /* ---------------------------------------------------------------- *
   * Camera
   * ---------------------------------------------------------------- */

  _updateCamera(dt) {
    const flying = this.mode === MODE.FLYING;
    const base = flying ? 8.6 : 6.2;
    const speedPull = Math.min(1, this.flySpeed / 110) * 4.5;
    this.targetDistance = THREE.MathUtils.clamp(base + speedPull + this.zoomBias, 2.2, 26);
    this.distance += (this.targetDistance - this.distance) * Math.min(1, dt * 3.2);

    // Look at the chest, a touch ahead of the player when moving fast.
    this.camTarget
      .copy(this.position)
      .setY(this.position.y + (flying ? 1.25 : 1.5))
      .addScaledVector(this._v.set(Math.sin(this.facing), 0, Math.cos(this.facing)), Math.min(2.2, this.flySpeed * 0.03));

    const lerpT = this._firstFrame ? 1 : Math.min(1, dt * 9);
    this._targetSmoothed.lerp(this.camTarget, lerpT);
    if (this._firstFrame) this._targetSmoothed.copy(this.camTarget);

    // Orbit position behind the look direction.
    const cp = Math.cos(this.pitch);
    this._desired.set(
      Math.sin(this.yaw) * cp,
      -Math.sin(this.pitch),
      Math.cos(this.yaw) * cp
    );
    this.camPos.copy(this._targetSmoothed).addScaledVector(this._desired, this.distance);

    // Keep the camera out of the rock.
    this._resolveCameraCollision();

    const camLerp = this._firstFrame ? 1 : Math.min(1, dt * 11);
    this._camSmoothed.lerp(this.camPos, camLerp);
    if (this._firstFrame) {
      this._camSmoothed.copy(this.camPos);
      this._firstFrame = false;
    }

    this.camera.position.copy(this._camSmoothed);
    this.camera.lookAt(this._targetSmoothed);
  }

  _resolveCameraCollision() {
    const world = this.world;
    const target = this._targetSmoothed;

    // March from the player out to the camera.
    //
    // Two different problems look alike here. Standing on a slope, the arm
    // dips a little into the hillside — the fix is to raise the camera.
    // Standing beside a column, the arm goes into a wall — the fix is to
    // shorten it. Treating both as "pull in" is what makes a third-person
    // camera collapse onto the character's back every time the ground tilts.
    const CLEARANCE = 0.45;
    const LIFT_LIMIT = 3.2;
    const steps = 8;
    let allowed = 1;
    let lift = 0;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = THREE.MathUtils.lerp(target.x, this.camPos.x, t);
      const y = THREE.MathUtils.lerp(target.y, this.camPos.y, t);
      const z = THREE.MathUtils.lerp(target.z, this.camPos.z, t);
      const need = world.surfaceHeight(x, z, y) + CLEARANCE - y;
      if (need <= 0) continue;
      if (need > LIFT_LIMIT) {
        allowed = (i - 1) / steps;
        break;
      }
      if (need > lift) lift = need;
    }

    if (allowed < 1) {
      // Pull in, but keep enough distance that the character does not fill
      // the frame when they are standing in a narrow slot between columns.
      this.camPos.lerpVectors(target, this.camPos, Math.max(0.45, allowed));
    } else if (lift > 0) {
      this.camPos.y += lift;
    }

    // Final guarantee: never under the ground.
    const floor = world.surfaceHeight(this.camPos.x, this.camPos.z, this.camPos.y) + CLEARANCE;
    if (this.camPos.y < floor) this.camPos.y = floor;
  }

  /** Mouse-wheel zoom, applied as a bias on the follow distance. */
  addZoom(delta) {
    this.zoomBias = THREE.MathUtils.clamp((this.zoomBias || 0) + delta, -4, 16);
  }

  /** Last-resort reset if the simulation is ever handed a non-finite value. */
  recoverFromInvalidState() {
    this.invalidStateRecoveries = (this.invalidStateRecoveries || 0) + 1;
    this.mode = MODE.GROUND;
    this.charge = 0;
    this.velocity.set(0, 0, 0);
    this.teleport(this.world.spawn.x, this.world.spawn.z);
  }

  teleport(x, z) {
    // Wherever we land, we are no longer in the water we were in.
    if (this.mode === MODE.SWIMMING) {
      this.mode = MODE.GROUND;
      this.swimLean = 0;
    }
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      x = this.world.spawn.x;
      z = this.world.spawn.z;
    }
    this.position.x = x;
    this.position.z = z;
    this.position.y = probeHeight(this.world, x, z, PLAYER.radius, Infinity) + 0.2;
    this.velocity.set(0, 0, 0);
    this._firstFrame = true;
    this.trail.reset(this.position);
  }
}

function angleLerp(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** Ease the mount/dismount so the sword swings into place rather than snapping. */
function smoothCharge(c) {
  return c * c * (3 - 2 * c);
}
