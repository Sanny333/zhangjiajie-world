/**
 * Procedural ambience — no audio files.
 *
 * A bed of filtered noise for wind, a slow drone, and occasional notes from a
 * pentatonic scale. Everything is built from oscillators and noise buffers,
 * and nothing starts until the player's first gesture.
 */

const PENTATONIC = [0, 2, 4, 7, 9]; // gong mode, the one that sounds "Chinese"

export class Audio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.started = false;
    this._nextChime = 0;
  }

  start() {
    if (this.started) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch {
      return;
    }
    this.started = true;

    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.0;
    this.master.connect(ctx.destination);
    // Fade in rather than snapping on.
    this.master.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 2.5);

    // A touch of reverb-ish space from a synthesised impulse response.
    this.space = ctx.createConvolver();
    this.space.buffer = this._makeImpulse(2.6, 2.4);
    this.spaceGain = ctx.createGain();
    this.spaceGain.gain.value = 0.42;
    this.space.connect(this.spaceGain);
    this.spaceGain.connect(this.master);

    this.dry = ctx.createGain();
    this.dry.gain.value = 0.8;
    this.dry.connect(this.master);

    this._buildWind();
    this._buildDrone();
  }

  _noiseBuffer(seconds = 3) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      // Brown-ish noise: smoother and less hissy than white.
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      d[i] = last * 3.2;
    }
    return buf;
  }

  _makeImpulse(seconds, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  _buildWind() {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer(4);
    src.loop = true;

    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 480;
    band.Q.value = 0.7;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.05;

    src.connect(band);
    band.connect(lp);
    lp.connect(this.windGain);
    this.windGain.connect(this.dry);
    this.windGain.connect(this.space);
    src.start();

    this.windBand = band;
    this.windSrc = src;

    // A slow LFO keeps the wind from sounding like a fan.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain);
    lfoGain.connect(band.frequency);
    lfo.start();
  }

  _buildDrone() {
    const ctx = this.ctx;
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0.055;
    this.droneGain.connect(this.space);
    this.droneGain.connect(this.dry);

    // Two near-unison voices a fifth apart beat slowly against each other.
    for (const [freq, detune] of [[73.42, -4], [110.0, 5], [146.83, 2]]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = 0.34;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.03 + Math.random() * 0.05;
      const lg = ctx.createGain();
      lg.gain.value = 0.18;
      lfo.connect(lg);
      lg.connect(g.gain);
      lfo.start();
      osc.connect(g);
      g.connect(this.droneGain);
      osc.start();
    }
  }

  /** One plucked note from the scale — a guzheng-ish ping. */
  chime(semitoneOffset = 0, gain = 0.1, octave = 0) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const base = 261.63 * Math.pow(2, octave);
    const f = base * Math.pow(2, semitoneOffset / 12);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);

    for (const [mult, amp] of [[1, 1], [2, 0.32], [3, 0.14], [4.2, 0.06]]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f * mult;
      const og = ctx.createGain();
      og.gain.value = amp;
      o.connect(og);
      og.connect(g);
      o.start(t);
      o.stop(t + 2.5);
    }
    g.connect(this.space);
    g.connect(this.dry);
  }

  /** Bright rising sweep when the blade answers the call. */
  summon() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(320, t);
    o.frequency.exponentialRampToValueAtTime(1680, t + 0.38);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.14, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
    o.connect(g);
    g.connect(this.space);
    g.connect(this.dry);
    o.start(t);
    o.stop(t + 0.9);

    this.chime(PENTATONIC[4], 0.08, 1);
    setTimeout(() => this.chime(PENTATONIC[2], 0.06, 1), 120);
  }

  dismount() {
    if (!this.ctx || !this.enabled) return;
    this.chime(PENTATONIC[0], 0.06, 0);
  }

  footstep(speed) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer(0.12);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 420 + Math.random() * 260;
    f.Q.value = 1.4;
    const g = ctx.createGain();
    const amp = 0.012 + Math.min(0.02, speed * 0.0016);
    g.gain.setValueAtTime(amp, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    src.connect(f);
    f.connect(g);
    g.connect(this.dry);
    src.start(t);
    src.stop(t + 0.15);
  }

  /** A short burst of filtered noise: breaking the surface. */
  splash(force = 4) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer(0.5);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(1500, t);
    f.frequency.exponentialRampToValueAtTime(380, t + 0.4);
    f.Q.value = 0.8;
    const g = ctx.createGain();
    const amp = Math.min(0.22, 0.05 + force * 0.012);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(amp, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
    src.connect(f);
    f.connect(g);
    g.connect(this.dry);
    g.connect(this.space);
    src.start(t);
    src.stop(t + 0.6);
  }

  land(force) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.min(0.12, 0.02 + force * 0.004), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g);
    g.connect(this.dry);
    o.start(t);
    o.stop(t + 0.32);
  }

  /** Per-frame: wind tracks speed and altitude. */
  update(dt, { speed = 0, altitude = 0, flying = false, submerged = 0 } = {}) {
    if (!this.ctx || !this.started) return;
    const t = this.ctx.currentTime;

    // Under the water the wind is gone and everything else is muffled.
    const air = 1 - Math.min(1, submerged);
    const target =
      (0.035 + Math.min(0.26, speed * 0.0032) + Math.min(0.07, altitude * 0.00022)) * air;
    this.windGain.gain.setTargetAtTime(this.enabled ? target : 0, t, 0.35);
    this.windBand.frequency.setTargetAtTime(420 + Math.min(900, speed * 9), t, 0.4);
    this.droneGain.gain.setTargetAtTime(
      this.enabled ? (flying ? 0.075 : 0.05) * (0.35 + air * 0.65) : 0,
      t,
      1.2
    );

    // Scatter sparse notes over the valley.
    this._nextChime -= dt;
    if (this._nextChime <= 0) {
      this._nextChime = 6 + Math.random() * 11;
      const deg = PENTATONIC[(Math.random() * PENTATONIC.length) | 0];
      const oct = Math.random() < 0.35 ? 1 : 0;
      this.chime(deg, 0.055 + Math.random() * 0.035, oct);
    }
  }

  setMuted(muted) {
    this.enabled = !muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.5, this.ctx.currentTime, 0.2);
    }
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }
}
