/**
 * Renderer, camera, post-processing and the frame loop.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export const QUALITY = {
  low: { pixelRatio: 1.0, bloom: false, antialias: false, bloomScale: 0.5 },
  medium: { pixelRatio: 1.35, bloom: true, antialias: true, bloomScale: 0.5 },
  high: { pixelRatio: 2.0, bloom: true, antialias: true, bloomScale: 0.7 },
};

export class Engine {
  constructor(canvas, quality = 'medium') {
    this.canvas = canvas;
    this.qualityName = quality;
    const q = QUALITY[quality] ?? QUALITY.medium;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: q.antialias,
      powerPreference: 'high-performance',
      stencil: false,
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.setClearColor(0xc6d4d7, 1);
    // EffectComposer issues several render() calls per frame and each one
    // would clear the counters, leaving us reading the fullscreen output quad.
    this.renderer.info.autoReset = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      62,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.4,
      7000
    );
    this.camera.position.set(0, 20, 30);

    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(window.innerWidth, window.innerHeight);

    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(
        window.innerWidth * q.bloomScale,
        window.innerHeight * q.bloomScale
      ),
      0.52, // strength
      0.72, // radius
      0.80 // threshold
    );
    this.bloomPass.enabled = q.bloom;
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);

    // --- frame timing -------------------------------------------------
    this.clock = new THREE.Clock();
    this.fps = 60;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this.frameCount = 0;
    this.running = false;
  }

  resize() {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    const q = QUALITY[this.qualityName] ?? QUALITY.medium;
    this.bloomPass.resolution.set(w * q.bloomScale, h * q.bloomScale);
  }

  setQuality(name) {
    const q = QUALITY[name];
    if (!q) return;
    this.qualityName = name;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.bloomPass.enabled = q.bloom;
    this.resize();
  }

  /**
   * @param {(dt:number, elapsed:number)=>void} step
   */
  start(step) {
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this._raf = requestAnimationFrame(loop);
      this.tick(step);
    };
    this._raf = requestAnimationFrame(loop);
  }

  /** One frame. Exposed separately so tests can drive the loop by hand. */
  tick(step) {
    // Clamp dt so a stall (tab switch, GC pause) cannot teleport the player
    // through a cliff.
    const raw = this.clock.getDelta();
    const dt = Math.min(raw, 1 / 20);
    const elapsed = this.clock.elapsedTime;

    this._fpsAccum += raw;
    this._fpsFrames++;
    if (this._fpsAccum >= 0.5) {
      this.fps = this._fpsFrames / this._fpsAccum;
      this._fpsAccum = 0;
      this._fpsFrames = 0;
    }

    this.renderer.info.reset();
    step(dt, elapsed);
    this.composer.render(dt);
    this.frameCount++;

    // Pixel read-back has to happen here, inside the animation frame: once the
    // frame is presented the drawing buffer is gone unless preserveDrawingBuffer
    // is on, which costs performance for every player to serve a test.
    if (this._capture) {
      const fn = this._capture;
      this._capture = null;
      try {
        fn(this._readFrameStats());
      } catch (err) {
        fn({ error: String(err) });
      }
    }
  }

  /**
   * Summary statistics of the frame currently in the drawing buffer.
   * Returns a promise that resolves after the next rendered frame.
   */
  grabFrameStats() {
    return new Promise((resolve) => {
      this._capture = resolve;
    });
  }

  _readFrameStats() {
    const gl = this.renderer.getContext();
    const w = this.renderer.domElement.width;
    const h = this.renderer.domElement.height;
    this.renderer.setRenderTarget(null);
    const buf = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);

    let sum = 0;
    let sumSq = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let n = 0;
    let opaque = 0;
    const seen = new Set();
    // Every fourth pixel in each direction is plenty for a sanity check.
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        const i = (y * w + x) * 4;
        const r = buf[i];
        const g = buf[i + 1];
        const b = buf[i + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        sum += lum;
        sumSq += lum * lum;
        sumR += r;
        sumG += g;
        sumB += b;
        if (buf[i + 3] > 250) opaque++;
        seen.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
        n++;
      }
    }
    const mean = sum / n;
    return {
      width: w,
      height: h,
      samples: n,
      mean,
      stdDev: Math.sqrt(Math.max(0, sumSq / n - mean * mean)),
      distinctColours: seen.size,
      meanR: sumR / n,
      meanG: sumG / n,
      meanB: sumB / n,
      opaqueFraction: opaque / n,
    };
  }

  stop() {
    this.running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
  }

  dispose() {
    this.stop();
    window.removeEventListener('resize', this._onResize);
    this.composer.dispose?.();
    this.renderer.dispose();
  }

  get info() {
    const r = this.renderer.info.render;
    const m = this.renderer.info.memory;
    return {
      calls: r.calls,
      triangles: r.triangles,
      points: r.points,
      geometries: m.geometries,
      textures: m.textures,
      programs: this.renderer.info.programs?.length ?? 0,
    };
  }
}
