/**
 * Fish.
 *
 * Schools circle slowly inside the lakes and hang in the deeper pools of the
 * river, keeping clear of both the bed and the surface. Each fish is a dozen
 * triangles with a tail that beats, and whole schools switch off past the
 * distance you could possibly make them out from.
 */

import * as THREE from 'three';
import { WATERWAYS } from './worldgen.js';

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

/** Body and dorsal fin, pointing along +Z. */
function bodyGeometry() {
  const body = new THREE.OctahedronGeometry(0.5, 0);
  body.scale(0.34, 0.52, 1.0);

  const fin = new THREE.BufferGeometry();
  fin.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [0, 0.22, 0.12, 0, 0.46, -0.1, 0, 0.2, -0.26],
      3
    )
  );
  fin.setAttribute('normal', new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0], 3));
  fin.setIndex([0, 1, 2]);

  const pelvic = fin.clone();
  pelvic.scale(1, -0.6, 0.8);
  pelvic.translate(0, -0.02, -0.05);

  return mergeAll([body, fin, pelvic]);
}

/** A tail fin that pivots where it meets the body. */
function tailGeometry() {
  const g = new THREE.BufferGeometry();
  g.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [0, 0, 0, 0, 0.3, -0.42, 0, -0.26, -0.4],
      3
    )
  );
  g.setAttribute('normal', new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0], 3));
  g.setIndex([0, 1, 2]);
  return g;
}

function mergeAll(list) {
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
    pos.set(g.attributes.position.array, vo * 3);
    if (g.attributes.normal) nrm.set(g.attributes.normal.array, vo * 3);
    const gi = g.index ? g.index.array : null;
    const c = g.attributes.position.count;
    const n = gi ? gi.length : c;
    for (let i = 0; i < n; i++) idx[io + i] = (gi ? gi[i] : i) + vo;
    io += n;
    vo += c;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}

const PALETTE = [
  { body: 0xb9c6cc, fin: 0x8d9ba3 }, // silver
  { body: 0xd98f3c, fin: 0xb06a22 }, // carp gold
  { body: 0x4e6b74, fin: 0x3a525a }, // dark
  { body: 0xd9d2b4, fin: 0xb3a981 }, // pale
];

export function buildFish(world, { quality = 'medium' } = {}) {
  const group = new THREE.Group();
  group.name = 'fish';
  const k = quality === 'low' ? 0.55 : quality === 'high' ? 1.4 : 1;
  const rand = rng(606060);

  const bodyGeo = bodyGeometry();
  const tailGeo = tailGeometry();
  const materials = [];
  const bodyMats = PALETTE.map((p) => {
    const m = new THREE.MeshLambertMaterial({ color: p.body, fog: true });
    materials.push(m);
    return m;
  });
  const finMats = PALETTE.map((p) => {
    const m = new THREE.MeshLambertMaterial({ color: p.fin, side: THREE.DoubleSide, fog: true });
    materials.push(m);
    return m;
  });

  const schools = [];

  /** One school circling a point, between the bed and the surface. */
  function addSchool(cx, cz, surface, orbit, count, scale) {
    const schoolGroup = new THREE.Group();
    const members = [];
    const palette = Math.floor(rand() * PALETTE.length);

    for (let i = 0; i < count; i++) {
      const fish = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, bodyMats[palette]);
      const tail = new THREE.Mesh(tailGeo, finMats[palette]);
      tail.position.z = -0.48;
      fish.add(body, tail);
      const s = scale * (0.7 + rand() * 0.7);
      fish.scale.setScalar(s);
      schoolGroup.add(fish);
      members.push({
        obj: fish,
        tail,
        // Where this fish swims relative to the school's centre of mass.
        ox: (rand() - 0.5) * orbit * 0.5,
        oy: (rand() - 0.5) * 1.6,
        oz: (rand() - 0.5) * orbit * 0.5,
        beat: 7 + rand() * 6,
        phase: rand() * Math.PI * 2,
      });
    }

    group.add(schoolGroup);
    schools.push({
      group: schoolGroup,
      members,
      cx,
      cz,
      surface,
      orbit,
      phase: rand() * Math.PI * 2,
      speed: (0.1 + rand() * 0.16) * (rand() < 0.5 ? -1 : 1),
      // Chosen once and then clamped against the bed every frame. The range
      // is wide on purpose: a single band means a diver swims straight past
      // every shoal in the lake.
      depth: 0.9 + rand() * rand() * 7,
      bob: 0.3 + rand() * 0.8,
      bobRate: 0.3 + rand() * 0.4,
      radius: orbit + 4,
    });
  }

  // --- lakes ---------------------------------------------------------
  //
  // Scaled by area, not radius. Four schools in a lake a hundred and sixty
  // metres across means a swimmer entering from the shore has the nearest
  // fish sixty metres away — which is to say, no fish at all.
  for (const L of world.lakes) {
    const area = Math.PI * L.radius * L.radius;
    const n = Math.max(4, Math.round((area / 850) * k));
    for (let i = 0; i < n; i++) {
      const a = rand() * Math.PI * 2;
      // Out to most of the radius, so the shallows near the bank are
      // populated too — that is where anyone wading in actually looks.
      const r = Math.sqrt(rand()) * L.radius * 0.93;
      const x = L.x + Math.cos(a) * r;
      const z = L.z + Math.sin(a) * r;
      if (L.level - world.terrainHeight(x, z) < 1.0) continue; // too shallow
      const room = Math.max(3, L.radius * 0.95 - Math.hypot(x - L.x, z - L.z));
      addSchool(
        x,
        z,
        L.level,
        Math.min(3 + rand() * 8, room),
        Math.round(3 + rand() * 5 * k),
        0.45 + rand() * 0.75
      );
    }
  }

  // --- the pools of the river and its brooks ---------------------------
  //
  // Walk each watercourse along its own axis and drop a school wherever it is
  // deep enough; scanning a fixed band across the valley misses the brooks
  // entirely and the river itself wherever it meanders wide.
  const level = world.config.waterLevel;
  for (const way of WATERWAYS) {
    const step = 26 / k;
    for (let t = way.from; t <= way.to; t += step) {
      const centre = way.fn(t);
      const x = way.axis === 'z' ? centre : t;
      const z = way.axis === 'z' ? t : centre;
      // Find the deepest point of the channel here.
      let bestX = x;
      let bestZ = z;
      let deepest = level - world.terrainHeight(x, z);
      for (let o = -way.halfWidth; o <= way.halfWidth; o += 2) {
        const sx = way.axis === 'z' ? centre + o : t;
        const sz = way.axis === 'z' ? t : centre + o;
        const d = level - world.terrainHeight(sx, sz);
        if (d > deepest) {
          deepest = d;
          bestX = sx;
          bestZ = sz;
        }
      }
      if (deepest < 1.6) continue;
      if (rand() > 0.72) continue; // not every pool holds fish
      addSchool(
        bestX,
        bestZ,
        level,
        2 + rand() * 4,
        Math.round(3 + rand() * 4 * k),
        0.3 + rand() * 0.5
      );
    }
  }

  const tmp = new THREE.Vector3();
  const DRAW_DISTANCE = 135;

  return {
    group,
    materials,
    geometries: [bodyGeo, tailGeo],
    counts: {
      schools: schools.length,
      fish: schools.reduce((a, s) => a + s.members.length, 0),
    },

    update(dt, time, camera) {
      const cam = camera.position;
      for (const s of schools) {
        // Whole schools switch off well before a fish becomes a pixel.
        const dist = Math.hypot(s.cx - cam.x, s.cz - cam.z, s.surface - cam.y) - s.radius;
        if (dist > DRAW_DISTANCE) {
          s.group.visible = false;
          continue;
        }
        s.group.visible = true;
        s.phase += s.speed * dt;

        const lx = s.cx + Math.cos(s.phase) * s.orbit;
        const lz = s.cz + Math.sin(s.phase) * s.orbit;
        const bed = world.terrainHeight(lx, lz);
        // Hold station between the bed and the surface, whatever they do.
        const wanted = s.surface - s.depth + Math.sin(time * s.bobRate + s.phase) * s.bob;
        const ly = Math.min(s.surface - 0.45, Math.max(bed + 0.5, wanted));

        const dx = -Math.sin(s.phase) * Math.sign(s.speed || 1);
        const dz = Math.cos(s.phase) * Math.sign(s.speed || 1);
        const cos = dz;
        const sin = -dx;

        for (const m of s.members) {
          const ox = m.ox * cos - m.oz * sin;
          const oz = m.ox * sin + m.oz * cos;
          const x = lx + ox;
          const z = lz + oz;
          const floor = world.terrainHeight(x, z) + 0.3;
          const ceiling = s.surface - 0.35;
          // Hide rather than clamp where the water has run too shallow for
          // this fish to fit between the bed and the surface.
          if (floor > ceiling) {
            m.obj.visible = false;
            continue;
          }
          m.obj.visible = true;
          const y = Math.min(ceiling, Math.max(floor, ly + m.oy * 0.5));
          m.obj.position.set(x, y, z);
          tmp.set(x + dx, y, z + dz);
          m.obj.lookAt(tmp);
          // The tail beats; the body rolls very slightly with it.
          const beat = Math.sin(time * m.beat + m.phase);
          m.tail.rotation.y = beat * 0.7;
          m.obj.rotateZ(beat * 0.06);
        }
      }
    },
  };
}
