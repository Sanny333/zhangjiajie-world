/**
 * Standing water on the terraces.
 *
 * The terracing itself lives in the height field (see `terraceHeight` in
 * worldgen). This is only the water that sits on the flat part of each
 * tread: a quad per grid cell, all the cells on one tread being coplanar
 * and adjacent, so they read as a single sheet without any merging step.
 *
 * It is deliberately shallow — a third of a metre — which is below the
 * depth at which the swim logic takes over, so the player wades through it
 * and no physics needs to know the water is there at all.
 */

import * as THREE from 'three';

const CELL = 3.0;
const DEPTH_ABOVE_TREAD = 0.34;

export function buildPaddyWater(world) {
  const group = new THREE.Group();
  group.name = 'paddy-water';

  const pos = [];
  const nrm = [];
  const col = [];
  const idx = [];

  for (const p of world.paddies) {
    const n = Math.ceil((p.radius * 2) / CELL);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = p.x - p.radius + (i + 0.5) * CELL;
        const z = p.z - p.radius + (j + 0.5) * CELL;
        const tread = world.paddyTread(x, z);
        if (!tread) continue;

        const y = tread.level + DEPTH_ABOVE_TREAD;
        // Only where the water would actually cover the ground.
        if (world.terrainHeight(x, z) > y - 0.04) continue;

        const h = CELL / 2;
        const base = pos.length / 3;
        pos.push(
          x - h, y, z - h,
          x + h, y, z - h,
          x + h, y, z + h,
          x - h, y, z + h
        );
        for (let k = 0; k < 4; k++) {
          nrm.push(0, 1, 0);
          // A little variation per paddy so they are not one flat colour.
          const t = 0.9 + ((i * 7 + j * 13) % 11) * 0.02;
          col.push(0.52 * t, 0.62 * t, 0.58 * t);
        }
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  }

  if (!idx.length) {
    return { group, triangles: 0, dispose() {} };
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();

  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.74,
    fog: true,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'paddy-water-mesh';
  mesh.renderOrder = 1;
  group.add(mesh);

  return {
    group,
    mesh,
    material,
    triangles: idx.length / 3,
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}
