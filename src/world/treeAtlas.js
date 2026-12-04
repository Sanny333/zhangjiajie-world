/**
 * One texture atlas for every piece of foliage and bark in the world.
 *
 * Trees are built from thousands of instanced quads and tubes; putting bark
 * and leaves in a single atlas means a whole tree — trunk, branches and
 * canopy — is one geometry drawn with one material, which is what makes a
 * forest of tens of thousands of trees affordable.
 *
 * Everything is drawn procedurally into a canvas at load time.
 */

import * as THREE from 'three';

const COLS = 4;
const ROWS = 5;
const CELL = 256;
const WIDTH = CELL * COLS;
const HEIGHT = CELL * ROWS;
/** Inset, as a fraction of a cell, so mip levels cannot bleed across tiles. */
const PAD = 0.016;

/** Named slots in the atlas. */
export const TILE = {
  BARK_OAK: 0,
  BARK_PALE: 1,
  BARK_PINE: 2,
  FLAT: 3,
  LEAF_BROAD: 4,
  LEAF_NEEDLE: 5,
  LEAF_SLENDER: 6,
  LEAF_SPIRIT: 7,
  FROND: 8,
  GRASS: 9,
  LEAF_BAMBOO: 10,
  LEAF_AUTUMN: 11,
  BLOSSOM: 12,
  MOSS: 13,
  UNDERGROWTH: 14,
  TWIGS: 15,
  // Distance impostors: a whole tree on one card, for the far forest.
  IMP_CONIFER: 16,
  IMP_BROAD: 17,
  IMP_SLENDER: 18,
  IMP_SPIRIT: 19,
};

/** UV rectangle of a tile, already accounting for the texture's flipY. */
export function tileRect(index) {
  const cx = index % COLS;
  const cy = Math.floor(index / COLS);
  return {
    u0: (cx + PAD) / COLS,
    u1: (cx + 1 - PAD) / COLS,
    // Canvas row 0 is the top, which flipY maps to v = 1.
    v0: 1 - (cy + 1 - PAD) / ROWS,
    v1: 1 - (cy + PAD) / ROWS,
  };
}

/* ------------------------------------------------------------------ *
 * Drawing helpers
 * ------------------------------------------------------------------ */

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Runs `fn` with the origin at the top-left of a cell. */
function inCell(g, index, fn) {
  const cx = (index % COLS) * CELL;
  const cy = Math.floor(index / COLS) * CELL;
  g.save();
  g.beginPath();
  g.rect(cx, cy, CELL, CELL);
  g.clip();
  g.translate(cx, cy);
  fn(g, CELL);
  g.restore();
}

/** A single leaflet: a pointed ellipse with a midrib. */
function leaflet(g, x, y, len, wid, angle, fill, vein) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(0, 0);
  g.quadraticCurveTo(wid, -len * 0.38, 0, -len);
  g.quadraticCurveTo(-wid, -len * 0.38, 0, 0);
  g.fill();
  if (vein) {
    g.strokeStyle = vein;
    g.lineWidth = Math.max(0.6, len * 0.035);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, -len * 0.92);
    g.stroke();
  }
  g.restore();
}

/**
 * Foliage is drawn pale on purpose.
 *
 * Every leaf card is tinted again by its species colour and its per-instance
 * tint, so a texture that already carries a deep green multiplies down to
 * near black. The texture's job is shape and internal shading; hue comes
 * from the vertex colours.
 */
function green(r, base, spread) {
  const v = Math.min(252, base + (r() * 2 - 1) * spread);
  return `rgb(${Math.round(v * 0.86)},${Math.round(v)},${Math.round(v * 0.74)})`;
}

/* ------------------------------------------------------------------ *
 * Bark
 * ------------------------------------------------------------------ */

function drawBark(g, size, { base, dark, light, fissures, plates, seed }) {
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);

  if (plates) {
    // Scaly, plated bark: irregular polygons with lit top edges.
    for (let i = 0; i < 140; i++) {
      const x = r() * size;
      const y = r() * size;
      const w = size * (0.05 + r() * 0.11);
      const h = size * (0.04 + r() * 0.09);
      g.fillStyle = r() < 0.5 ? dark : light;
      g.globalAlpha = 0.18 + r() * 0.4;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + w, y + h * 0.25);
      g.lineTo(x + w * 0.8, y + h);
      g.lineTo(x - w * 0.15, y + h * 0.8);
      g.closePath();
      g.fill();
    }
    g.globalAlpha = 1;
  }

  if (fissures) {
    // Vertical cracks, which is what makes bark read as bark.
    for (let i = 0; i < 46; i++) {
      const x = r() * size;
      const w = size * (0.004 + r() * 0.018);
      g.strokeStyle = dark;
      g.globalAlpha = 0.25 + r() * 0.55;
      g.lineWidth = w * size * 0.02 + 1.2;
      g.beginPath();
      let px = x;
      g.moveTo(px, -4);
      // Wander down the tile, wrapping so the texture tiles vertically.
      for (let y = 0; y <= size + 4; y += size / 10) {
        px += (r() * 2 - 1) * size * 0.035;
        g.lineTo(px, y);
      }
      g.stroke();
      // A highlight on one side gives the crack depth.
      g.strokeStyle = light;
      g.globalAlpha = 0.14 + r() * 0.2;
      g.lineWidth = 1;
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  // Fine grain.
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() * 2 - 1) * 13;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
    d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}

/* ------------------------------------------------------------------ *
 * Foliage sprays
 *
 * Each of these fills a tile with a clump of leaves on transparent ground.
 * One quad carrying one of these reads as a whole handful of foliage, which
 * is the trick that keeps a detailed tree under a couple of thousand
 * triangles.
 * ------------------------------------------------------------------ */

function drawBroadSpray(g, size, seed, palette) {
  const r = rng(seed);
  const stemX = size * 0.5;
  g.strokeStyle = 'rgba(86,70,44,0.9)';
  g.lineWidth = size * 0.016;
  g.lineCap = 'round';

  // Three stems fanning up from the base of the tile.
  for (let s = 0; s < 3; s++) {
    const spread = (s - 1) * size * 0.26;
    g.beginPath();
    g.moveTo(stemX, size);
    g.quadraticCurveTo(stemX + spread * 0.4, size * 0.55, stemX + spread, size * 0.14);
    g.stroke();

    const n = 9;
    for (let i = 1; i <= n; i++) {
      const t = i / (n + 0.5);
      const px = stemX + spread * t * t;
      const py = size - t * size * 0.88;
      const len = size * (0.3 - t * 0.13) * (0.8 + r() * 0.5);
      for (const dir of [-1, 1]) {
        leaflet(
          g,
          px,
          py,
          len,
          len * 0.42,
          dir * (0.75 + r() * 0.55) + (dir < 0 ? -0.2 : 0.2),
          green(r, palette.base, palette.spread),
          palette.vein
        );
      }
    }
    // A leaf capping the stem.
    leaflet(g, stemX + spread, size * 0.14, size * 0.2, size * 0.085, 0, green(r, palette.base + 14, palette.spread), palette.vein);
  }
}

function drawNeedleSpray(g, size, seed) {
  const r = rng(seed);
  g.lineCap = 'round';
  // A central shoot with needles radiating from it.
  for (let s = 0; s < 4; s++) {
    const x0 = size * (0.18 + s * 0.21);
    const lean = (s - 1.5) * size * 0.1;
    g.strokeStyle = 'rgba(74,58,40,0.85)';
    g.lineWidth = size * 0.013;
    g.beginPath();
    g.moveTo(x0, size);
    g.quadraticCurveTo(x0 + lean * 0.5, size * 0.5, x0 + lean, size * 0.1);
    g.stroke();

    const n = 20;
    for (let i = 1; i <= n; i++) {
      const t = i / (n + 1);
      const px = x0 + lean * t * t;
      const py = size - t * size * 0.94;
      const len = size * (0.19 - t * 0.07) * (0.7 + r() * 0.7);
      const tint = 176 + r() * 64;
      g.strokeStyle = `rgb(${Math.round(tint * 0.82)},${Math.round(tint)},${Math.round(tint * 0.78)})`;
      g.lineWidth = size * (0.008 + r() * 0.006);
      for (const dir of [-1, 1]) {
        const a = dir * (0.95 + r() * 0.5);
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px + Math.sin(a) * len, py - Math.cos(a) * len * 0.55);
        g.stroke();
      }
    }
  }
}

function drawSlenderSpray(g, size, seed, palette) {
  const r = rng(seed);
  g.strokeStyle = 'rgba(96,80,52,0.85)';
  g.lineWidth = size * 0.012;
  for (let s = 0; s < 4; s++) {
    const x0 = size * (0.2 + s * 0.2);
    g.beginPath();
    g.moveTo(x0, 0);
    g.quadraticCurveTo(x0 + (r() - 0.5) * size * 0.2, size * 0.5, x0 + (r() - 0.5) * size * 0.4, size);
    g.stroke();
    const n = 13;
    for (let i = 1; i <= n; i++) {
      const t = i / (n + 1);
      const px = x0 + (r() - 0.5) * size * 0.16;
      const py = t * size * 0.95;
      const len = size * (0.26 - t * 0.06) * (0.7 + r() * 0.6);
      leaflet(
        g,
        px,
        py,
        len,
        len * 0.16,
        Math.PI + (r() - 0.5) * 0.9,
        green(r, palette.base, palette.spread),
        null
      );
    }
  }
}

function drawSpiritSpray(g, size, seed) {
  const r = rng(seed);
  // Pale, luminous foliage: cool leaves with a soft bloom behind them.
  for (let i = 0; i < 34; i++) {
    const x = size * (0.1 + r() * 0.8);
    const y = size * (0.1 + r() * 0.8);
    const rad = size * (0.06 + r() * 0.14);
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, 'rgba(190,255,250,0.5)');
    grd.addColorStop(1, 'rgba(150,230,240,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  }
  for (let s = 0; s < 3; s++) {
    const x0 = size * (0.25 + s * 0.25);
    const n = 11;
    for (let i = 1; i <= n; i++) {
      const t = i / (n + 1);
      const px = x0 + (r() - 0.5) * size * 0.22;
      const py = size - t * size * 0.9;
      const len = size * (0.22 - t * 0.07) * (0.75 + r() * 0.5);
      const v = 200 + r() * 55;
      leaflet(
        g,
        px,
        py,
        len,
        len * 0.4,
        (r() - 0.5) * 2.2,
        `rgba(${Math.round(v * 0.7)},${Math.round(v)},${Math.round(v * 0.96)},0.95)`,
        'rgba(255,255,255,0.5)'
      );
    }
  }
}

function drawBambooLeaves(g, size, seed) {
  const r = rng(seed);
  for (let i = 0; i < 26; i++) {
    const x = size * (0.1 + r() * 0.8);
    const y = size * (0.1 + r() * 0.8);
    const len = size * (0.26 + r() * 0.26);
    leaflet(
      g,
      x,
      y,
      len,
      len * 0.12,
      (r() - 0.5) * 2.6,
      green(r, 128, 34),
      'rgba(40,70,36,0.5)'
    );
  }
}

function drawBlossom(g, size, seed) {
  const r = rng(seed);
  g.strokeStyle = 'rgba(92,74,52,0.8)';
  g.lineWidth = size * 0.012;
  g.beginPath();
  g.moveTo(size * 0.5, size);
  g.quadraticCurveTo(size * 0.45, size * 0.5, size * 0.52, size * 0.1);
  g.stroke();
  for (let i = 0; i < 20; i++) {
    const cx = size * (0.15 + r() * 0.7);
    const cy = size * (0.08 + r() * 0.78);
    const rad = size * (0.045 + r() * 0.05);
    // Five petals around a warm centre.
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2 + r() * 0.4;
      g.fillStyle = `rgba(255,${228 + r() * 24},${238 + r() * 16},0.95)`;
      g.beginPath();
      g.ellipse(cx + Math.cos(a) * rad * 0.7, cy + Math.sin(a) * rad * 0.7, rad * 0.62, rad * 0.4, a, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = 'rgba(248,206,120,0.95)';
    g.beginPath();
    g.arc(cx, cy, rad * 0.26, 0, Math.PI * 2);
    g.fill();
  }
}

function drawFrond(g, size, seed) {
  const r = rng(seed);
  g.lineCap = 'round';
  // A rosette: fronds spring from one crown at the base and arch outward,
  // which is what makes a fern read as a fern rather than a bottle brush.
  const FRONDS = 7;
  for (let s = 0; s < FRONDS; s++) {
    const t = (s + 0.5) / FRONDS;
    const lean = (t * 2 - 1) * size * 0.46;
    const tipY = size * (0.06 + Math.abs(t * 2 - 1) * 0.3);
    const cx = size * 0.5;

    g.strokeStyle = 'rgba(96,128,86,0.95)';
    g.lineWidth = size * 0.014;
    g.beginPath();
    g.moveTo(cx, size);
    g.quadraticCurveTo(cx + lean * 0.35, size * 0.46, cx + lean, tipY);
    g.stroke();

    const n = 16;
    for (let i = 1; i <= n; i++) {
      const u = i / (n + 1);
      // Walk the quadratic so the leaflets sit on the rachis.
      const mt = 1 - u;
      const px = mt * mt * cx + 2 * mt * u * (cx + lean * 0.35) + u * u * (cx + lean);
      const py = mt * mt * size + 2 * mt * u * size * 0.46 + u * u * tipY;
      const len = size * 0.17 * (1 - u * 0.62) * (0.8 + r() * 0.5);
      g.strokeStyle = green(r, 168, 40);
      g.lineWidth = size * 0.026 * (1 - u * 0.4);
      for (const dir of [-1, 1]) {
        g.beginPath();
        g.moveTo(px, py);
        g.quadraticCurveTo(px + dir * len * 0.65, py - len * 0.08, px + dir * len, py - len * 0.5);
        g.stroke();
      }
    }
  }
}

function drawGrassTuft(g, size, seed) {
  const r = rng(seed);
  for (let i = 0; i < 22; i++) {
    const x0 = size * (0.1 + r() * 0.8);
    const h = size * (0.42 + r() * 0.54);
    const lean = (r() - 0.5) * size * 0.42;
    const w = size * (0.012 + r() * 0.016);
    g.fillStyle = green(r, 198 + r() * 42, 18);
    g.beginPath();
    g.moveTo(x0 - w, size);
    g.quadraticCurveTo(x0 - w * 0.3 + lean * 0.5, size - h * 0.55, x0 + lean, size - h);
    g.quadraticCurveTo(x0 + w * 0.3 + lean * 0.5, size - h * 0.55, x0 + w, size);
    g.closePath();
    g.fill();
  }
}

function drawUndergrowth(g, size, seed) {
  const r = rng(seed);
  // Low broad-leaved ground plants.
  for (let i = 0; i < 13; i++) {
    const x = size * (0.12 + r() * 0.76);
    const len = size * (0.3 + r() * 0.3);
    leaflet(
      g,
      x,
      size,
      len,
      len * 0.42,
      (r() - 0.5) * 1.9,
      green(r, 212, 30),
      'rgba(130,160,130,0.4)'
    );
  }
}

function drawMoss(g, size, seed) {
  const r = rng(seed);
  for (let i = 0; i < 900; i++) {
    const x = r() * size;
    const y = r() * size;
    const v = 170 + r() * 70;
    g.fillStyle = `rgba(${Math.round(v * 0.52)},${Math.round(v)},${Math.round(v * 0.46)},${0.4 + r() * 0.5})`;
    g.beginPath();
    g.arc(x, y, size * (0.004 + r() * 0.012), 0, Math.PI * 2);
    g.fill();
  }
}

function drawTwigs(g, size, seed) {
  const r = rng(seed);
  g.strokeStyle = 'rgba(96,80,62,0.95)';
  g.lineCap = 'round';
  for (let s = 0; s < 6; s++) {
    let x = size * (0.1 + r() * 0.8);
    let y = size;
    g.lineWidth = size * 0.02;
    g.beginPath();
    g.moveTo(x, y);
    for (let i = 0; i < 6; i++) {
      x += (r() - 0.5) * size * 0.22;
      y -= size * 0.16;
      g.lineTo(x, y);
    }
    g.stroke();
    for (let b = 0; b < 4; b++) {
      g.lineWidth = size * 0.01;
      const bx = x + (r() - 0.5) * size * 0.3;
      const by = y + r() * size * 0.5;
      g.beginPath();
      g.moveTo(bx, by);
      g.lineTo(bx + (r() - 0.5) * size * 0.26, by - size * 0.18);
      g.stroke();
    }
  }
}

/* ------------------------------------------------------------------ *
 * Distance impostors
 *
 * Beyond a few hundred metres a tree covers a couple of dozen pixels, so the
 * whole thing collapses onto one crossed card. These are stamped from many
 * small foliage marks rather than drawn as flat shapes, so the silhouette
 * keeps a ragged, leafy edge instead of reading as a cut-out.
 * ------------------------------------------------------------------ */

function drawImpostor(g, size, { seed, shape, trunk, canopy, highlight, trunkW = 0.055 }) {
  const r = rng(seed);
  const cx = size * 0.5;

  // Trunk first, so foliage overlaps it.
  g.fillStyle = trunk;
  g.beginPath();
  g.moveTo(cx - size * trunkW, size);
  g.lineTo(cx - size * trunkW * 0.35, size * (shape === 'conifer' ? 0.18 : 0.46));
  g.lineTo(cx + size * trunkW * 0.35, size * (shape === 'conifer' ? 0.18 : 0.46));
  g.lineTo(cx + size * trunkW, size);
  g.closePath();
  g.fill();

  /** Half-width of the canopy at a given height, 0 at the base. */
  const profile = (t) => {
    if (shape === 'conifer') return size * 0.46 * Math.pow(1 - t, 0.72) * (t > 0.92 ? (1 - t) * 12 : 1);
    if (shape === 'slender') return size * 0.3 * Math.sin(Math.pow(t, 0.75) * Math.PI) * 1.1;
    return size * 0.47 * Math.sin(Math.pow(Math.min(1, t * 1.08), 0.62) * Math.PI);
  };
  // Height range the canopy occupies, measured from the top of the card.
  const top = shape === 'conifer' ? 0.03 : 0.04;
  const bottom = shape === 'conifer' ? 0.97 : 0.78;

  const marks = 420;
  for (let i = 0; i < marks; i++) {
    const t = Math.pow(r(), 0.8); // 0 at the top of the canopy
    const y = size * (top + t * (bottom - top));
    const half = profile(t);
    if (half <= 0) continue;
    // Bias toward the edges so the silhouette stays dense and ragged.
    const u = (r() * 2 - 1) * (0.55 + r() * 0.45);
    const x = cx + u * half;
    const rad = size * (0.025 + r() * 0.055) * (shape === 'conifer' ? 0.85 : 1);
    const lit = Math.max(0, 1 - Math.abs(u + 0.35)) * (1 - t * 0.5);
    g.fillStyle = r() < 0.18 + lit * 0.4 ? highlight : canopy;
    g.globalAlpha = 0.55 + r() * 0.45;
    g.beginPath();
    g.ellipse(x, y, rad * (0.8 + r() * 0.6), rad * (0.6 + r() * 0.5), r() * 3.1, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
}

/* ------------------------------------------------------------------ *
 * Build
 * ------------------------------------------------------------------ */

let cached = null;

export function getTreeAtlas() {
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, WIDTH, HEIGHT);

  inCell(g, TILE.BARK_OAK, (c, s) =>
    drawBark(c, s, { base: '#9b7f5f', dark: '#5a452e', light: '#c4ad8c', fissures: true, seed: 11 })
  );
  inCell(g, TILE.BARK_PALE, (c, s) =>
    drawBark(c, s, { base: '#e2dbc9', dark: '#6e6552', light: '#f8f3e8', fissures: true, seed: 23 })
  );
  inCell(g, TILE.BARK_PINE, (c, s) =>
    drawBark(c, s, { base: '#a97a52', dark: '#64452c', light: '#d4ad82', plates: true, fissures: true, seed: 37 })
  );
  inCell(g, TILE.FLAT, (c, s) => {
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, s, s);
  });

  inCell(g, TILE.LEAF_BROAD, (c, s) =>
    drawBroadSpray(c, s, 101, { base: 216, spread: 32, vein: 'rgba(120,150,110,0.5)' })
  );
  inCell(g, TILE.LEAF_NEEDLE, (c, s) => drawNeedleSpray(c, s, 202));
  inCell(g, TILE.LEAF_SLENDER, (c, s) =>
    drawSlenderSpray(c, s, 303, { base: 224, spread: 26 })
  );
  inCell(g, TILE.LEAF_SPIRIT, (c, s) => drawSpiritSpray(c, s, 404));

  inCell(g, TILE.FROND, (c, s) => drawFrond(c, s, 505));
  inCell(g, TILE.GRASS, (c, s) => drawGrassTuft(c, s, 606));
  inCell(g, TILE.LEAF_BAMBOO, (c, s) => drawBambooLeaves(c, s, 707));
  inCell(g, TILE.LEAF_AUTUMN, (c, s) =>
    drawBroadSpray(c, s, 808, { base: 226, spread: 30, vein: 'rgba(160,110,70,0.45)' })
  );

  inCell(g, TILE.IMP_CONIFER, (c, s) =>
    drawImpostor(c, s, { seed: 2001, shape: 'conifer', trunk: '#4a3524', canopy: '#2f5231', highlight: '#4a7a46' })
  );
  inCell(g, TILE.IMP_BROAD, (c, s) =>
    drawImpostor(c, s, { seed: 2002, shape: 'broad', trunk: '#5b462f', canopy: '#355f2e', highlight: '#55873f', trunkW: 0.045 })
  );
  inCell(g, TILE.IMP_SLENDER, (c, s) =>
    drawImpostor(c, s, { seed: 2003, shape: 'slender', trunk: '#b9b2a0', canopy: '#5d8c43', highlight: '#86ad58', trunkW: 0.03 })
  );
  inCell(g, TILE.IMP_SPIRIT, (c, s) =>
    drawImpostor(c, s, { seed: 2004, shape: 'broad', trunk: '#ddd7e6', canopy: '#6fc4bd', highlight: '#aeeee6', trunkW: 0.03 })
  );

  inCell(g, TILE.BLOSSOM, (c, s) => drawBlossom(c, s, 909));
  inCell(g, TILE.MOSS, (c, s) => drawMoss(c, s, 1010));
  inCell(g, TILE.UNDERGROWTH, (c, s) => drawUndergrowth(c, s, 1111));
  inCell(g, TILE.TWIGS, (c, s) => drawTwigs(c, s, 1212));

  // Autumn tint, applied after the fact so the spray keeps its structure.
  tintCell(g, TILE.LEAF_AUTUMN, (r, gg, b) => [
    Math.min(255, r * 1.5 + 70),
    Math.min(255, gg * 0.78 + 26),
    Math.max(0, b * 0.45),
  ]);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  cached = { texture, canvas, TILE, tileRect };
  return cached;
}

function tintCell(g, index, fn) {
  const cx = (index % COLS) * CELL;
  const cy = Math.floor(index / COLS) * CELL;
  const img = g.getImageData(cx, cy, CELL, CELL);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const [r, gg, b] = fn(d[i], d[i + 1], d[i + 2]);
    d[i] = r;
    d[i + 1] = gg;
    d[i + 2] = b;
  }
  g.putImageData(img, cx, cy);
}
