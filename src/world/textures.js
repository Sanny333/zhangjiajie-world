/**
 * Every texture in the game is drawn procedurally into a canvas at load time.
 * No binary assets, no network fetches, no loading failures.
 */

import * as THREE from 'three';

function canvas(size, h = size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = h;
  return c;
}

function finish(c, { repeat = false, aniso = 4 } = {}) {
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  } else {
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

/** Soft radial dot — dust motes, fireflies, bloom sprites. */
export function makeGlowSprite(size = 128, inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = canvas(size);
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, inner);
  grd.addColorStop(0.25, inner.replace(/,1\)$/, ',0.55)'));
  grd.addColorStop(1, outer);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const tex = finish(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * A pale, slow-rolling cloud bank for the sea of mist.
 *
 * The alpha is deliberately high-contrast: dense cores with genuine holes
 * between them. A soft, even veil at the same average opacity just fogs the
 * valley out, whereas this reads as cloud you can see through.
 */
export function makeMistTexture(size = 512, seedOffset = 0) {
  const c = canvas(size);
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);
  g.globalCompositeOperation = 'lighter';

  let s = 1234567 + seedOffset * 9871;
  const rnd = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };

  const WRAP = [
    [0, 0], [size, 0], [0, size], [size, size],
    [-size, 0], [0, -size], [-size, -size], [size, -size], [-size, size],
  ];

  for (let layer = 0; layer < 3; layer++) {
    const count = [11, 24, 52][layer];
    const rMin = [0.2, 0.11, 0.045][layer] * size;
    const rMax = [0.36, 0.2, 0.1][layer] * size;
    const alpha = [0.5, 0.34, 0.22][layer];
    for (let i = 0; i < count; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const r = rMin + rnd() * (rMax - rMin);
      for (const [ox, oy] of WRAP) {
        const grd = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        grd.addColorStop(0, `rgba(255,255,255,${alpha})`);
        grd.addColorStop(0.45, `rgba(255,255,255,${alpha * 0.45})`);
        grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd;
        g.beginPath();
        g.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  // Push the midtones apart so the cloud has cores and gaps, not a grey wash.
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    const t = Math.min(1, Math.max(0, (a - 0.16) / (0.62 - 0.16)));
    d[i] = 255;
    d[i + 1] = 255;
    d[i + 2] = 255;
    d[i + 3] = Math.round(t * t * (3 - 2 * t) * 255);
  }
  g.putImageData(img, 0, 0);

  return finish(c, { repeat: true });
}



/** Drifting petals / spirit leaves. */
export function makePetalTexture(size = 64) {
  const c = canvas(size);
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, size, size);
  grd.addColorStop(0, 'rgba(255,236,246,0.95)');
  grd.addColorStop(1, 'rgba(255,190,220,0.35)');
  g.fillStyle = grd;
  g.beginPath();
  g.ellipse(size / 2, size / 2, size * 0.42, size * 0.22, Math.PI * 0.25, 0, Math.PI * 2);
  g.fill();
  return finish(c);
}

/** Vertical streaks for falling water. Tiles along V. */
export function makeWaterfallTexture(w = 128, h = 256) {
  const c = canvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(255,255,255,0.1)';
  g.fillRect(0, 0, w, h);
  let s = 4242;
  const rnd = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  for (let i = 0; i < 90; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const len = h * (0.1 + rnd() * 0.45);
    const lw = 1 + rnd() * 3.5;
    const a = 0.08 + rnd() * 0.5;
    const grd = g.createLinearGradient(x, y, x, y + len);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(0.4, `rgba(255,255,255,${a})`);
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.strokeStyle = grd;
    g.lineWidth = lw;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (rnd() - 0.5) * 3, y + len);
    g.stroke();
  }
  return finish(c, { repeat: true });
}

/** Soft elongated streak used for the flying sword's light trail. */
export function makeTrailTexture(size = 128) {
  const c = canvas(size, 32);
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, size, 0);
  grd.addColorStop(0, 'rgba(180,235,255,0)');
  grd.addColorStop(0.35, 'rgba(205,245,255,0.75)');
  grd.addColorStop(0.75, 'rgba(255,255,255,0.95)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, 32);
  // Feather the edges vertically.
  const vg = g.createLinearGradient(0, 0, 0, 32);
  vg.addColorStop(0, 'rgba(0,0,0,1)');
  vg.addColorStop(0.5, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,1)');
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = vg;
  g.fillRect(0, 0, size, 32);
  return finish(c);
}

/**
 * Subtle mottling for the forest floor. The terrain mesh has a vertex roughly
 * every eight metres, far too coarse to carry detail of its own, so this is
 * tiled over it and multiplied into the vertex colours.
 *
 * It is authored near white, not mid-grey: this is a multiplier on the diffuse
 * colour, so its neutral value has to be 1.0. A mid-grey mask would simply
 * halve the brightness of the entire valley floor.
 */
export function makeGroundTexture(size = 256) {
  const c = canvas(size);
  const g = c.getContext('2d');
  const NEUTRAL = 242;
  g.fillStyle = `rgb(${NEUTRAL},${NEUTRAL},${NEUTRAL})`;
  g.fillRect(0, 0, size, size);

  let s = 24680;
  const rnd = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  const WRAP = [
    [0, 0], [size, 0], [0, size], [size, size],
    [-size, 0], [0, -size], [-size, -size], [size, -size], [-size, size],
  ];

  for (let layer = 0; layer < 3; layer++) {
    const count = [26, 70, 150][layer];
    const rMax = [0.2, 0.09, 0.035][layer] * size;
    const amp = [34, 26, 18][layer];
    for (let i = 0; i < count; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const r = rMax * (0.4 + rnd() * 0.6);
      const v = NEUTRAL - rnd() * amp;
      for (const [ox, oy] of WRAP) {
        const grd = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        grd.addColorStop(0, `rgba(${v | 0},${v | 0},${v | 0},0.55)`);
        grd.addColorStop(1, `rgba(${v | 0},${v | 0},${v | 0},0)`);
        g.fillStyle = grd;
        g.beginPath();
        g.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  // Fine speckle for leaf litter and grit.
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() * 2 - 1) * 11;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n * 0.8));
  }
  g.putImageData(img, 0, 0);

  const tex = finish(c, { repeat: true, aniso: 8 });
  // Mid-grey must come back as 1.0, so author it in linear space.
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  return tex;
}

/**
 * Packed earth with small stones trodden into it: the surface of a footpath.
 *
 * Deliberately a different material from the forest floor rather than a
 * recolour of it — a path reads as a path because the ground is worn down to
 * something else, not because someone painted a brown stripe on the grass.
 */
export function makePathTexture(size = 256) {
  const c = canvas(size);
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(214,196,168)';
  g.fillRect(0, 0, size, size);

  let s = 515151;
  const rnd = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  const WRAP = [
    [0, 0], [size, 0], [0, size], [size, size],
    [-size, 0], [0, -size], [-size, -size], [size, -size], [-size, size],
  ];

  // Broad patches of lighter and darker earth, scuffed by use.
  for (let i = 0; i < 70; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = size * (0.05 + rnd() * 0.2);
    const v = 214 + (rnd() * 2 - 1) * 34;
    for (const [ox, oy] of WRAP) {
      const grd = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      grd.addColorStop(0, `rgba(${v | 0},${(v * 0.92) | 0},${(v * 0.78) | 0},0.5)`);
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(x + ox, y + oy, r, 0, Math.PI * 2);
      g.fill();
    }
  }

  // Pebbles, each with a lit top and a shadow under it.
  for (let i = 0; i < 260; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = size * (0.004 + rnd() * 0.013);
    const v = 170 + rnd() * 70;
    for (const [ox, oy] of WRAP) {
      if (Math.abs(ox) > size || Math.abs(oy) > size) continue;
      g.fillStyle = `rgba(90,80,66,0.5)`;
      g.beginPath();
      g.ellipse(x + ox + r * 0.3, y + oy + r * 0.4, r * 1.1, r * 0.85, rnd() * 3, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = `rgb(${v | 0},${(v * 0.95) | 0},${(v * 0.86) | 0})`;
      g.beginPath();
      g.ellipse(x + ox, y + oy, r, r * 0.8, rnd() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }

  // Fine grit.
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() * 2 - 1) * 16;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n * 0.85));
    d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);

  const tex = finish(c, { repeat: true, aniso: 8 });
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  return tex;
}

/** Concentric light ring for the sword-summoning burst. */
export function makeRingTexture(size = 256) {
  const c = canvas(size);
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, size * 0.3, size / 2, size / 2, size * 0.5);
  grd.addColorStop(0, 'rgba(160,230,255,0)');
  grd.addColorStop(0.55, 'rgba(200,245,255,0.5)');
  grd.addColorStop(0.8, 'rgba(255,255,255,0.9)');
  grd.addColorStop(1, 'rgba(180,230,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return finish(c);
}

let cache = null;

/** All shared textures, built once. */
/**
 * Weathered dressed stone, for the ruins.
 *
 * Drawn pale. It is multiplied by the material colour and again by a
 * per-block vertex tint, so anything authored at a realistic mid-grey
 * compounds down into mud — the same reason the foliage atlas is pale.
 */
export function makeStoneTexture(size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  let seed = 0x5eed;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  g.fillStyle = '#d8d4cb';
  g.fillRect(0, 0, size, size);

  // Grain: thousands of small specks, two sizes, so it reads as granite
  // rather than as noise.
  for (let i = 0; i < size * 26; i++) {
    const v = 150 + rand() * 105;
    const a = 0.1 + rand() * 0.22;
    g.fillStyle = `rgba(${v | 0},${(v * 0.98) | 0},${(v * 0.92) | 0},${a})`;
    const r = rand() < 0.86 ? 1 : 2;
    g.fillRect(rand() * size, rand() * size, r, r);
  }

  // Broad blotching: damp patches and old staining.
  for (let i = 0; i < 70; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 16 + rand() * 74;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    const warm = rand() < 0.45;
    const col = warm ? '168,156,130' : '140,146,138';
    grad.addColorStop(0, `rgba(${col},${0.06 + rand() * 0.12})`);
    grad.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  // Hairline cracks, each wandering rather than straight.
  g.lineCap = 'round';
  for (let i = 0; i < 34; i++) {
    let x = rand() * size;
    let y = rand() * size;
    let a = rand() * Math.PI * 2;
    g.strokeStyle = `rgba(112,110,104,${0.1 + rand() * 0.2})`;
    g.lineWidth = 0.6 + rand() * 1.1;
    g.beginPath();
    g.moveTo(x, y);
    const steps = 6 + (rand() * 12) | 0;
    for (let k = 0; k < steps; k++) {
      a += (rand() - 0.5) * 0.9;
      x += Math.cos(a) * (3 + rand() * 9);
      y += Math.sin(a) * (3 + rand() * 9);
      g.lineTo(x, y);
    }
    g.stroke();
  }

  // Lichen: pale green-grey rosettes, mostly small.
  for (let i = 0; i < 120; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 2 + rand() * rand() * 13;
    g.fillStyle = `rgba(${(150 + rand() * 30) | 0},${(162 + rand() * 28) | 0},${(126 + rand() * 24) | 0},${0.08 + rand() * 0.17})`;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function getTextures() {
  if (cache) return cache;
  cache = {
    glow: makeGlowSprite(),
    glowWarm: makeGlowSprite(128, 'rgba(255,240,205,1)'),
    mistA: makeMistTexture(512, 0),
    mistB: makeMistTexture(512, 3),
    petal: makePetalTexture(),
    waterfall: makeWaterfallTexture(),
    trail: makeTrailTexture(),
    ring: makeRingTexture(),
    ground: makeGroundTexture(),
    path: makePathTexture(),
    stone: makeStoneTexture(),
  };
  return cache;
}
