/**
 * Procedural silk for the character's robes.
 *
 * The world's foliage gets its detail from a drawn atlas rather than from
 * geometry, and cloth has the same problem: a flat untextured plane reads as
 * paper however well it is lit. These are drawn pale for the same reason the
 * leaf atlas is — the texture is multiplied by the material colour, so
 * authoring it mid-grey would compound into mud.
 */

import * as THREE from 'three';

let cache = null;

/** A fine twill weave plus a faint cloud-scroll brocade. */
function drawSilk(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');

  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, size, size);

  // Twill: diagonal ribs, two directions at different weights, so the sheen
  // breaks up instead of banding.
  g.lineWidth = 1;
  for (const [step, alpha, dir] of [[4, 0.055, 1], [9, 0.035, -1]]) {
    g.strokeStyle = `rgba(120,140,160,${alpha})`;
    g.beginPath();
    for (let i = -size; i < size * 2; i += step) {
      g.moveTo(i, 0);
      g.lineTo(i + dir * size, size);
    }
    g.stroke();
  }

  // Cloud scrolls (祥云), scattered and very low contrast.
  g.strokeStyle = 'rgba(126,150,170,0.14)';
  g.lineWidth = 2.2;
  let seed = 9173;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let n = 0; n < 26; n++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const s = 9 + rand() * 13;
    g.beginPath();
    for (let k = 0; k < 3; k++) {
      const a0 = Math.PI * (0.15 + k * 0.6);
      g.arc(cx + k * s * 0.72, cy + Math.sin(k) * s * 0.22, s * (0.68 - k * 0.12), a0, a0 + Math.PI * 1.35);
    }
    g.stroke();
  }

  // A soft vertical drape gradient: cloth is never evenly lit along a fold.
  const grad = g.createLinearGradient(0, 0, size, 0);
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    grad.addColorStop(t, `rgba(150,170,190,${0.05 + Math.sin(t * Math.PI * 3) * 0.035})`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);

  return c;
}

/** Height-field style bump so the weave catches the light, not just the eye. */
function drawSilkBump(silkCanvas, size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#808080';
  g.fillRect(0, 0, size, size);
  g.globalAlpha = 0.5;
  g.drawImage(silkCanvas, 0, 0);
  return c;
}

/**
 * Shared silk maps. Built once; every robe material reuses them.
 * Returns null when there is no canvas (unit tests run headless).
 */
export function getFabric() {
  if (cache !== null) return cache;
  if (typeof document === 'undefined' || !document.createElement) {
    cache = { silk: null, bump: null };
    return cache;
  }

  const size = 512;
  const silkCanvas = drawSilk(size);

  const silk = new THREE.CanvasTexture(silkCanvas);
  silk.wrapS = silk.wrapT = THREE.RepeatWrapping;
  silk.colorSpace = THREE.SRGBColorSpace;
  silk.anisotropy = 4;

  const bump = new THREE.CanvasTexture(drawSilkBump(silkCanvas, size));
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;

  cache = { silk, bump };
  return cache;
}

export function disposeFabric() {
  if (!cache) return;
  cache.silk?.dispose();
  cache.bump?.dispose();
  cache = null;
}
