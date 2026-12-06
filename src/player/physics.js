/**
 * Movement and collision resolution.
 *
 * Pure functions over plain {x, y, z} objects and the world description —
 * no three.js, no renderer, no globals — so the whole movement model can be
 * exercised in a unit test.
 */

import { islandVAt } from '../world/worldgen.js';

/**
 * The dash: a short, committed lunge along the look direction.
 *
 * It is a movement ability here and nothing more — no hit detection yet.
 * The drive window is deliberately shorter than the animation so the body
 * has time to settle out of the lunge before control returns.
 */
export const DASH = {
  // Long enough to read. At 0.42 s the whole thing — draw, lunge, pierce,
  // recover — went past in about six frames and registered as a blur.
  duration: 0.72,     // whole move, including the recovery
  driveTime: 0.34,    // how long thrust is actually applied
  speed: 68,          // m/s in the air: about 23 m of travel
  groundSpeed: 26,    // a shorter lunge on foot
  cooldown: 6.0,      // long enough that spending it is a real decision
};

export const PLAYER = {
  radius: 0.42,
  height: 1.8,
  stepHeight: 1.15,
  /** Ground is "underfoot" within this distance while already grounded. */
  snapDistance: 1.3,

  walkSpeed: 7.0,
  runSpeed: 14.5,
  groundAccel: 48,
  groundFriction: 11,
  airAccel: 14,
  gravity: -26,
  jumpSpeed: 10.5,
  terminalVelocity: -95,

  swimSpeed: 4.4,
  swimFastSpeed: 7.4,

  flyAccel: 62,
  flyLift: 34,
  flySpeed: 52,
  flyBoostSpeed: 118,
  flyDrag: 1.35,
  /** Minimum gap kept between the blade and any rock while flying. */
  flyClearance: 1.4,

  /**
   * The part of the body that collides with trunks and boulders.
   *
   * Measured from the feet, so anything whose top is below `solidFrom` is
   * simply stepped over — which is what lets a sunken boulder or a thin
   * fallen branch stay walkable while an oak does not.
   */
  solidFrom: 0.45,
  solidTo: 1.7,
};

/**
 * Swimming.
 *
 * Buoyancy is a spring toward a float line just under the surface rather than
 * a constant force: it settles the body at the waterline without the bobbing
 * a constant upthrust plus drag produces, and holding the dive key simply
 * switches it off.
 */
export const SWIM = {
  accel: 24,
  drag: 2.5,
  verticalThrust: 8.0,
  /** Spring constant pulling the body back to the surface. */
  buoyancy: 7.5,
  maxRise: 4.5,
  /** How far below the surface the body floats when at rest. */
  floatDepth: 0.76,
  bedClearance: 0.35,
  /** Water must be at least this deep before you start swimming... */
  enterDepth: 1.5,
  /** ...and shallower than this before you can stand up again. */
  exitDepth: 1.1,
  /** How far under the surface counts as fully submerged. */
  submergeDepth: 1.3,
  /** You can breach this far above the surface before gravity takes over. */
  breach: 0.5,
};

/** Samples the world edge-on as well as dead centre, so a 0.42 m body cannot
 *  clip a wall it is standing beside. */
const PROBE = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.707, 0.707],
  [-0.707, 0.707],
  [0.707, -0.707],
  [-0.707, -0.707],
];

export function probeHeight(world, x, z, radius, fromY) {
  let h = world.surfaceHeight(x, z, fromY);
  for (let i = 0; i < PROBE.length; i++) {
    const hh = world.surfaceHeight(x + PROBE[i][0] * radius, z + PROBE[i][1] * radius, fromY);
    if (hh > h) h = hh;
  }
  return h;
}

/**
 * Horizontal movement with step-up and wall sliding.
 *
 * @returns {{x:number, z:number, ground:number, hitWall:boolean}}
 */
export function moveOnGround(world, pos, dx, dz, opts = {}) {
  const radius = opts.radius ?? PLAYER.radius;
  const stepHeight = opts.stepHeight ?? PLAYER.stepHeight;
  const fromY = pos.y + stepHeight;

  let x = pos.x;
  let z = pos.z;

  /**
   * Returns the ground height at a candidate spot, or null if a wall blocks it.
   *
   * The two queries are deliberately different. Whether something is a wall is
   * decided over the whole body footprint, so a 0.42 m-wide character cannot
   * clip the corner of a column. The height they actually stand at is the
   * ground directly underfoot — using the footprint maximum for that would
   * leave them hovering a few centimetres above every downhill slope.
   */
  const attempt = (nx, nz) => {
    if (probeHeight(world, nx, nz, radius, fromY) - pos.y > stepHeight) return null;
    // Trunks, boulders and fallen timber block outright; the caller's axis
    // sliding then carries the player along them rather than into them.
    if (
      world.obstacles &&
      world.obstacles.overlaps(nx, nz, radius, pos.y + PLAYER.solidFrom, pos.y + PLAYER.solidTo)
    ) {
      return null;
    }
    return world.surfaceHeight(nx, nz, fromY);
  };

  const full = attempt(x + dx, z + dz);
  if (full !== null) {
    return { x: x + dx, z: z + dz, ground: full, hitWall: false };
  }

  // Blocked head-on: slide along whichever axis is still open.
  let ground = world.surfaceHeight(x, z, fromY);
  let hitWall = true;

  if (dx !== 0) {
    const ax = attempt(x + dx, z);
    if (ax !== null) {
      x += dx;
      ground = ax;
      hitWall = false;
    }
  }
  if (dz !== 0) {
    const az = attempt(x, z + dz);
    if (az !== null) {
      z += dz;
      ground = az;
      hitWall = false;
    }
  }

  return { x, z, ground, hitWall };
}

/**
 * Pushes a point out of any column it has ended up inside. Used in flight,
 * where there is no step-up rule to lean on.
 *
 * Mutates `pos`. Returns true when it had to move anything.
 */
export function resolvePillarPenetration(world, pos, radius, normalOut = null) {
  const near = world.pillarsNear(pos.x, pos.z, radius + 1);
  let moved = false;

  for (let i = 0; i < near.length; i++) {
    const p = near[i];
    const t = (pos.y - p.baseY) / p.height;
    if (t < 0 || t > 1) continue;

    let dx = pos.x - p.x;
    let dz = pos.z - p.z;
    let d = Math.hypot(dx, dz);
    if (d > p.maxRadius + radius) continue;

    const theta = Math.atan2(dz, dx);
    const r = world.pillarRadiusFaceted(p, theta, t) + radius;
    if (d >= r) continue;

    if (d < 1e-4) {
      // Dead centre: pick an arbitrary but stable direction.
      dx = 1;
      dz = 0;
      d = 1;
    }
    pos.x = p.x + (dx / d) * r;
    pos.z = p.z + (dz / d) * r;
    if (normalOut) {
      normalOut.x += dx / d;
      normalOut.z += dz / d;
    }
    moved = true;
  }
  return moved;
}

/** The same idea for the floating islands' keels. Mutates `pos`. */
export function resolveIslandPenetration(world, pos, radius, normalOut = null) {
  let moved = false;
  for (let i = 0; i < world.islands.length; i++) {
    const isl = world.islands[i];
    const v = islandVAt(isl, pos.y);
    if (v < 0 || v > 1) continue;

    let dx = pos.x - isl.x;
    let dz = pos.z - isl.z;
    let d = Math.hypot(dx, dz);
    if (d > isl.maxRadius + radius) continue;

    const theta = Math.atan2(dz, dx);
    const r = world.islandHullRadiusAt(isl, theta, v) + radius;
    if (d >= r) continue;

    if (d < 1e-4) {
      dx = 1;
      dz = 0;
      d = 1;
    }
    pos.x = isl.x + (dx / d) * r;
    pos.z = isl.z + (dz / d) * r;
    if (normalOut) {
      normalOut.x += dx / d;
      normalOut.z += dz / d;
    }
    moved = true;
  }
  return moved;
}

/**
 * Keeps the player inside the bowl of the valley with a soft, invisible
 * current rather than a hard wall. Mutates `pos` and `vel`.
 *
 * @returns {number} 0 outside the influence, rising to 1 at the hard edge.
 */
export function applyBoundary(pos, vel, { soft = 1320, hard = 1460 } = {}) {
  const d = Math.hypot(pos.x, pos.z);
  if (d < soft) return 0;

  const t = Math.min(1, (d - soft) / (hard - soft));
  const nx = pos.x / d;
  const nz = pos.z / d;

  // Scale back any outward velocity, then nudge inward.
  const outward = vel.x * nx + vel.z * nz;
  if (outward > 0) {
    vel.x -= nx * outward * t;
    vel.z -= nz * outward * t;
  }
  vel.x -= nx * t * 26;
  vel.z -= nz * t * 26;

  if (d > hard) {
    pos.x = nx * hard;
    pos.z = nz * hard;
  }
  return t;
}

/** Exponential drag — frame-rate independent, unlike a per-frame multiply. */
export function applyDrag(vel, coefficient, dt) {
  const k = Math.exp(-coefficient * dt);
  vel.x *= k;
  vel.y *= k;
  vel.z *= k;
}

/** Ground friction applied only to the horizontal plane. */
export function applyGroundFriction(vel, coefficient, dt) {
  const k = Math.exp(-coefficient * dt);
  vel.x *= k;
  vel.z *= k;
}

/**
 * Accelerates toward a target velocity without ever overshooting it —
 * the reason the character feels responsive but never twitchy.
 */
export function accelerateTowards(vel, targetX, targetZ, accel, dt) {
  const dx = targetX - vel.x;
  const dz = targetZ - vel.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return;
  const step = Math.min(d, accel * dt);
  vel.x += (dx / d) * step;
  vel.z += (dz / d) * step;
}

/** Clamps a 3D velocity's magnitude. */
export function clampSpeed(vel, max) {
  const s = Math.hypot(vel.x, vel.y, vel.z);
  if (s > max && s > 1e-6) {
    const k = max / s;
    vel.x *= k;
    vel.y *= k;
    vel.z *= k;
  }
  return Math.min(s, max);
}

const SCRATCH_NORMAL = { x: 0, z: 0 };

/**
 * Full flight step: integrate, keep clear of the rock, stay in the valley.
 * Mutates `pos` and `vel`.
 */
export function stepFlight(world, pos, vel, dt, opts = {}) {
  const radius = opts.radius ?? PLAYER.radius;
  const clearance = opts.clearance ?? PLAYER.flyClearance;

  pos.x += vel.x * dt;
  pos.y += vel.y * dt;
  pos.z += vel.z * dt;

  const boundary = applyBoundary(pos, vel);

  // Collect the outward normal of whatever we hit, so a graze slides along the
  // rock face instead of stopping dead. Both resolvers run: it is quite
  // possible to be wedged between a column and an island keel at once.
  const n = opts.scratchNormal || SCRATCH_NORMAL;
  n.x = 0;
  n.z = 0;
  const hitPillar = resolvePillarPenetration(world, pos, radius + 0.3, n);
  const hitIsland = resolveIslandPenetration(world, pos, radius + 0.3, n);
  const hitTree = world.obstacles
    ? world.obstacles.resolve(pos, radius + 0.2, pos.y - 0.6, pos.y + 1.4, n)
    : false;
  const pushed = hitPillar || hitIsland || hitTree;
  if (pushed) {
    const len = Math.hypot(n.x, n.z);
    if (len > 1e-6) {
      const nx = n.x / len;
      const nz = n.z / len;
      // Remove only the part of the velocity driving into the surface.
      const into = vel.x * nx + vel.z * nz;
      if (into < 0) {
        vel.x -= nx * into;
        vel.z -= nz * into;
      }
      // A little friction, so grinding along a cliff still costs something.
      vel.x *= 0.94;
      vel.z *= 0.94;
    } else {
      vel.x *= 0.25;
      vel.z *= 0.25;
    }
  }

  // Never sink below the ground (or an island deck we are above).
  const floor = probeHeight(world, pos.x, pos.z, radius, pos.y) + clearance;
  let landed = false;
  if (pos.y < floor) {
    pos.y = floor;
    if (vel.y < 0) vel.y = 0;
    landed = true;
  }

  // And a ceiling, so you cannot leave the sky behind.
  const CEILING = 900;
  if (pos.y > CEILING) {
    pos.y = CEILING;
    if (vel.y > 0) vel.y = 0;
  }

  return { pushed, landed, boundary };
}

/**
 * Full swimming step. Mutates `pos` and `vel`.
 *
 * @returns {{surface:number, bed:number, depth:number, submersion:number,
 *            touchedBed:boolean, breached:boolean}}
 */
export function stepSwim(world, pos, vel, dt, opts = {}) {
  const radius = opts.radius ?? PLAYER.radius;

  pos.x += vel.x * dt;
  pos.y += vel.y * dt;
  pos.z += vel.z * dt;

  applyBoundary(pos, vel);

  const n = opts.scratchNormal || SCRATCH_NORMAL;
  n.x = 0;
  n.z = 0;
  if (
    resolvePillarPenetration(world, pos, radius + 0.3, n) ||
    resolveIslandPenetration(world, pos, radius + 0.3, n) ||
    (world.obstacles && world.obstacles.resolve(pos, radius + 0.2, pos.y - 0.5, pos.y + 1.2, n))
  ) {
    vel.x *= 0.4;
    vel.z *= 0.4;
  }

  const surface = world.waterLevelAt(pos.x, pos.z);
  const bed = probeHeight(world, pos.x, pos.z, radius, pos.y);

  let touchedBed = false;
  if (pos.y < bed + SWIM.bedClearance) {
    pos.y = bed + SWIM.bedClearance;
    if (vel.y < 0) vel.y = 0;
    touchedBed = true;
  }

  // You can break the surface, but not launch out of it.
  let breached = false;
  const ceiling = surface + SWIM.breach;
  if (pos.y > ceiling) {
    pos.y = ceiling;
    if (vel.y > 0) vel.y *= 0.25;
    breached = true;
  }

  return {
    surface,
    bed,
    depth: surface - bed,
    submersion: surface - pos.y,
    touchedBed,
    breached,
  };
}

/**
 * Full on-foot step. Mutates `pos` and `vel`.
 * @returns {{grounded:boolean, ground:number, landedHard:number, hitWall:boolean}}
 */
export function stepGround(world, pos, vel, dt, wasGrounded, opts = {}) {
  const radius = opts.radius ?? PLAYER.radius;
  const stepHeight = opts.stepHeight ?? PLAYER.stepHeight;

  const move = moveOnGround(world, pos, vel.x * dt, vel.z * dt, { radius, stepHeight });
  pos.x = move.x;
  pos.z = move.z;
  if (move.hitWall) {
    vel.x *= 0.1;
    vel.z *= 0.1;
  }

  applyBoundary(pos, vel);

  vel.y += PLAYER.gravity * dt;
  if (vel.y < PLAYER.terminalVelocity) vel.y = PLAYER.terminalVelocity;
  pos.y += vel.y * dt;

  // Re-probe after the horizontal move; `move.ground` can be stale if the
  // boundary pushed us somewhere else. Height underfoot, not the footprint
  // maximum — see the note in moveOnGround.
  const ground = world.surfaceHeight(pos.x, pos.z, pos.y + stepHeight);

  let grounded = false;
  let landedHard = 0;

  if (pos.y <= ground) {
    landedHard = wasGrounded ? 0 : -vel.y;
    pos.y = ground;
    vel.y = 0;
    grounded = true;
  } else if (wasGrounded && vel.y <= 0 && pos.y - ground <= PLAYER.snapDistance) {
    // Walking down a slope: stay glued instead of launching into the air.
    pos.y = ground;
    vel.y = 0;
    grounded = true;
  }

  // A safety net for anything that left the player inside a trunk without
  // walking there: a teleport, or a step up that raised the body into
  // something it had cleared at the old height. It has to run after the
  // ground snap, because that is what finally decides where the body is.
  if (world.obstacles) {
    // Two passes, not one. The push is horizontal, so it moves the ground
    // underfoot as well, and a single pass can also leave a body wedged
    // between two trunks resolved out of one and into the other. Re-seating
    // and testing again settles both; a third pass has never been needed.
    for (let pass = 0; pass < 2; pass++) {
      const pushed = world.obstacles.resolve(
        pos,
        radius,
        pos.y + PLAYER.solidFrom,
        pos.y + PLAYER.solidTo
      );
      if (!pushed) break;
      vel.x *= 0.45;
      vel.z *= 0.45;
      if (grounded) {
        pos.y = world.surfaceHeight(pos.x, pos.z, pos.y + stepHeight);
      }
    }
  }

  return { grounded, ground, landedHard, hitWall: move.hitWall };
}
