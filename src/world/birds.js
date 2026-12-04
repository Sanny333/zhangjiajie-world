/**
 * The valley's birds.
 *
 * Three populations, each with its own behaviour: cranes wheeling slowly over
 * the columns, flocks that circle at mid height, and small songbirds that
 * flit between perches near the player. Each bird is a handful of triangles,
 * so a few dozen of them cost nothing and do a great deal for the feeling
 * that the place is inhabited.
 */

import * as THREE from 'three';

function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/** Body, head and tail as one mesh; the wings are separate so they can beat. */
function bodyGeometry(length, girth) {
  const g = new THREE.SphereGeometry(girth, 7, 5);
  g.scale(1, 0.85, length / girth);
  const head = new THREE.SphereGeometry(girth * 0.62, 6, 4);
  head.translate(0, girth * 0.28, length * 0.82);
  const beak = new THREE.ConeGeometry(girth * 0.2, girth * 1.1, 4);
  beak.rotateX(Math.PI / 2);
  beak.translate(0, girth * 0.22, length * 1.15);
  const tail = new THREE.ConeGeometry(girth * 0.75, length * 0.8, 3);
  tail.rotateX(-Math.PI / 2);
  tail.scale(1, 0.3, 1);
  tail.translate(0, 0, -length * 0.95);

  const merged = mergeSimple([g, head, beak, tail]);
  return merged;
}

/** A swept wing that pivots at the shoulder. */
function wingGeometry(span, chord, side) {
  const shape = new THREE.Shape();
  shape.moveTo(0, chord * 0.4);
  shape.quadraticCurveTo(side * span * 0.5, chord * 0.55, side * span, chord * 0.1);
  shape.lineTo(side * span * 0.88, -chord * 0.35);
  shape.quadraticCurveTo(side * span * 0.4, -chord * 0.5, 0, -chord * 0.45);
  shape.closePath();
  const g = new THREE.ShapeGeometry(shape, 6);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Minimal geometry merge: these all share position/normal only. */
function mergeSimple(list) {
  let vCount = 0;
  let iCount = 0;
  for (const g of list) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(vCount * 3);
  const nrm = new Float32Array(vCount * 3);
  const idx = new Uint16Array(iCount);
  let vo = 0;
  let io = 0;
  for (const g of list) {
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    pos.set(p, vo * 3);
    nrm.set(n, vo * 3);
    const gi = g.index ? g.index.array : null;
    const c = g.attributes.position.count;
    for (let i = 0; i < (gi ? gi.length : c); i++) idx[io + i] = (gi ? gi[i] : i) + vo;
    io += gi ? gi.length : c;
    vo += c;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

class Bird {
  constructor(parts, scale) {
    this.obj = new THREE.Group();
    this.obj.add(parts.body);
    this.obj.add(parts.wingL, parts.wingR);
    this.wingL = parts.wingL;
    this.wingR = parts.wingR;
    this.obj.scale.setScalar(scale);
    this._look = new THREE.Vector3();
  }

  /** Points the bird along `dir` and beats its wings at `phase`. */
  pose(x, y, z, dirX, dirZ, flap, bank = 0) {
    this.obj.position.set(x, y, z);
    this._look.set(x + dirX, y, z + dirZ);
    this.obj.lookAt(this._look);
    this.obj.rotateZ(bank);
    this.wingL.rotation.z = flap;
    this.wingR.rotation.z = -flap;
  }
}

/**
 * Geometry for one kind of bird, built once and shared by every individual.
 *
 * Giving each bird its own buffers is the obvious way to write this and
 * quietly costs three geometry uploads per bird — a couple of hundred across
 * the valley, trickling onto the GPU as they drift into view.
 */
function makeKind(length, girth, span) {
  return {
    body: bodyGeometry(length, girth),
    wingL: wingGeometry(span, length * 0.55, 1),
    wingR: wingGeometry(span, length * 0.55, -1),
  };
}

function makeParts(kind, material, wingMaterial) {
  return {
    body: new THREE.Mesh(kind.body, material),
    wingL: new THREE.Mesh(kind.wingL, wingMaterial),
    wingR: new THREE.Mesh(kind.wingR, wingMaterial),
  };
}

export function buildBirds(world, { quality = 'medium' } = {}) {
  const group = new THREE.Group();
  group.name = 'birds';
  const k = quality === 'low' ? 0.6 : quality === 'high' ? 1.4 : 1;

  const craneBody = new THREE.MeshLambertMaterial({ color: 0xf6f3ee, fog: true });
  const craneWing = new THREE.MeshLambertMaterial({
    color: 0xe8e4da,
    side: THREE.DoubleSide,
    fog: true,
  });
  const flockBody = new THREE.MeshLambertMaterial({ color: 0x4a4a52, fog: true });
  const flockWing = new THREE.MeshLambertMaterial({
    color: 0x5a5a63,
    side: THREE.DoubleSide,
    fog: true,
  });
  const songBody = new THREE.MeshLambertMaterial({
    color: 0xd8a24a,
    emissive: new THREE.Color(0x3a2808),
    fog: true,
  });
  const songWing = new THREE.MeshLambertMaterial({
    color: 0xc98f3e,
    side: THREE.DoubleSide,
    fog: true,
  });
  const materials = [craneBody, craneWing, flockBody, flockWing, songBody, songWing];

  const rand = rng(90125);

  // Three shared geometry sets, nine buffers in total.
  const KIND = {
    crane: makeKind(1.5, 0.3, 3.2),
    flock: makeKind(0.42, 0.1, 0.95),
    song: makeKind(0.26, 0.07, 0.6),
  };

  /* --- cranes: slow, high, solitary ----------------------------- */
  const cranes = [];
  const craneCount = Math.round(10 * k);
  for (let i = 0; i < craneCount; i++) {
    const bird = new Bird(makeParts(KIND.crane, craneBody, craneWing), 1 + rand() * 0.7);
    group.add(bird.obj);
    cranes.push({
      bird,
      cx: (rand() - 0.5) * 1900,
      cz: (rand() - 0.5) * 1900,
      radius: 120 + rand() * 300,
      y: 180 + rand() * 260,
      speed: 0.05 + rand() * 0.07,
      phase: rand() * Math.PI * 2,
      flapRate: 1.3 + rand() * 0.8,
      bob: 4 + rand() * 12,
    });
  }

  /* --- flocks: tight groups circling over the forest ------------- */
  const flocks = [];
  const flockCount = Math.round(5 * k);
  for (let f = 0; f < flockCount; f++) {
    const members = [];
    const n = 5 + Math.floor(rand() * 5);
    for (let i = 0; i < n; i++) {
      const bird = new Bird(makeParts(KIND.flock, flockBody, flockWing), 0.8 + rand() * 0.5);
      group.add(bird.obj);
      members.push({
        bird,
        // Where this bird sits relative to the flock's leader.
        ox: (rand() - 0.5) * 14,
        oy: (rand() - 0.5) * 5,
        oz: (rand() - 0.5) * 14,
        flapOffset: rand() * Math.PI * 2,
      });
    }
    flocks.push({
      members,
      cx: (rand() - 0.5) * 2000,
      cz: (rand() - 0.5) * 2000,
      radius: 90 + rand() * 180,
      y: 70 + rand() * 90,
      speed: 0.13 + rand() * 0.12,
      phase: rand() * Math.PI * 2,
      flapRate: 5 + rand() * 2.5,
    });
  }

  /* --- songbirds: close by, darting between perches --------------- */
  const songbirds = [];
  const songCount = Math.round(14 * k);
  for (let i = 0; i < songCount; i++) {
    const bird = new Bird(makeParts(KIND.song, songBody, songWing), 0.9 + rand() * 0.5);
    group.add(bird.obj);
    songbirds.push({
      bird,
      from: new THREE.Vector3(),
      to: new THREE.Vector3(),
      t: 1,
      duration: 1,
      rest: rand() * 4,
      flapRate: 11 + rand() * 6,
      seed: rand(),
    });
  }

  const tmp = new THREE.Vector3();

  /** Somewhere plausible for a small bird to sit, near the player. */
  function perchNear(px, pz, out) {
    for (let tries = 0; tries < 6; tries++) {
      const a = rand() * Math.PI * 2;
      const r = 8 + rand() * 42;
      const x = px + Math.cos(a) * r;
      const z = pz + Math.sin(a) * r;
      const ground = world.terrainHeight(x, z);
      if (world.surfaceHeight(x, z) > ground + 2) continue; // inside a column
      if (ground < world.config.waterLevel + 0.5) continue;
      out.set(x, ground + 1.2 + rand() * 7, z);
      return true;
    }
    out.set(px, world.terrainHeight(px, pz) + 4, pz);
    return false;
  }

  return {
    group,
    materials,
    geometries: Object.values(KIND).flatMap((k) => [k.body, k.wingL, k.wingR]),
    counts: {
      cranes: cranes.length,
      flocks: flocks.length,
      flockBirds: flocks.reduce((a, f) => a + f.members.length, 0),
      songbirds: songbirds.length,
    },

    update(dt, time, player) {
      // --- cranes -------------------------------------------------
      for (const c of cranes) {
        c.phase += c.speed * dt;
        const x = c.cx + Math.cos(c.phase) * c.radius;
        const z = c.cz + Math.sin(c.phase) * c.radius;
        const y = c.y + Math.sin(time * 0.3 + c.phase) * c.bob;
        // Cranes glide more than they flap.
        const beat = Math.sin(time * c.flapRate + c.phase);
        c.bird.pose(x, y, z, -Math.sin(c.phase), Math.cos(c.phase), beat * 0.42 - 0.06, 0.34);
      }

      // --- flocks --------------------------------------------------
      for (const f of flocks) {
        f.phase += f.speed * dt;
        const lx = f.cx + Math.cos(f.phase) * f.radius;
        const lz = f.cz + Math.sin(f.phase) * f.radius;
        const ly = f.y + Math.sin(time * 0.5 + f.phase * 2) * 9;
        const dx = -Math.sin(f.phase);
        const dz = Math.cos(f.phase);
        // Rotate the formation so it trails behind the leader.
        const cos = dz;
        const sin = -dx;
        for (const m of f.members) {
          const ox = m.ox * cos - m.oz * sin;
          const oz = m.ox * sin + m.oz * cos;
          const beat = Math.sin(time * f.flapRate + m.flapOffset);
          m.bird.pose(lx + ox, ly + m.oy, lz + oz, dx, dz, beat * 0.8, 0.22);
        }
      }

      // --- songbirds ------------------------------------------------
      for (const s of songbirds) {
        if (s.t >= 1) {
          s.rest -= dt;
          // Perched: sit still, with the odd twitch.
          const perched = s.to;
          const twitch = Math.sin(time * 2.1 + s.seed * 9) * 0.25;
          s.bird.pose(perched.x, perched.y, perched.z, Math.sin(s.seed * 6 + twitch), Math.cos(s.seed * 6 + twitch), 0.06, 0);
          if (s.rest <= 0) {
            s.from.copy(s.to);
            perchNear(player.x, player.z, s.to);
            if (s.from.lengthSq() === 0) s.from.copy(s.to);
            s.duration = 0.6 + s.from.distanceTo(s.to) * 0.035;
            s.t = 0;
            s.rest = 1.5 + rand() * 6;
          }
          continue;
        }

        s.t = Math.min(1, s.t + dt / s.duration);
        const e = s.t;
        tmp.lerpVectors(s.from, s.to, e);
        // A little lift in the middle of the hop, the way small birds bound.
        tmp.y += Math.sin(e * Math.PI) * (1.5 + s.from.distanceTo(s.to) * 0.12);
        const dx = s.to.x - s.from.x;
        const dz = s.to.z - s.from.z;
        const beat = Math.sin(time * s.flapRate + s.seed * 10);
        s.bird.pose(tmp.x, tmp.y, tmp.z, dx, dz, beat * 1.05, beat * 0.12);
      }
    },

    /** Re-seats the songbirds when the player has travelled a long way. */
    reseat(px, pz) {
      for (const s of songbirds) {
        perchNear(px, pz, s.to);
        s.from.copy(s.to);
        s.t = 1;
        s.rest = rand() * 3;
      }
    },
  };
}
