/**
 * Thin wrapper over the DOM overlay declared in index.html.
 * The HUD owns no game state; it only renders what it is handed.
 */

const CARDINALS = [
  { a: 0, cn: '北', en: 'N' },
  { a: 45, cn: '东北', en: 'NE' },
  { a: 90, cn: '东', en: 'E' },
  { a: 135, cn: '东南', en: 'SE' },
  { a: 180, cn: '南', en: 'S' },
  { a: 225, cn: '西南', en: 'SW' },
  { a: 270, cn: '西', en: 'W' },
  { a: 315, cn: '西北', en: 'NW' },
];

const PX_PER_DEG = 2.4;

export class Hud {
  constructor() {
    this.root = document.getElementById('ui');
    this.title = document.getElementById('title');
    this.mode = document.getElementById('mode');
    this.modeCn = document.getElementById('mode-cn');
    this.modeEn = document.getElementById('mode-en');
    this.vAlt = document.getElementById('v-alt');
    this.vSpd = document.getElementById('v-spd');
    this.vPos = document.getElementById('v-pos');
    this.hint = document.getElementById('hint');
    this.help = document.getElementById('help');
    this.debug = document.getElementById('debug');
    this.toast = document.getElementById('toast');
    this.edge = document.getElementById('edge');
    this.underwater = document.getElementById('underwater');
    this.strip = document.getElementById('compass-strip');

    this._buildCompass();
    this._toastTimer = null;
    this._lastMode = null;
    this._acc = 0;

    // The title fades back after the opening moments.
    setTimeout(() => this.title.classList.add('faded'), 9000);
  }

  _buildCompass() {
    // Three copies so the strip can wrap without a visible seam.
    const frag = document.createDocumentFragment();
    for (let rep = -1; rep <= 1; rep++) {
      for (const c of CARDINALS) {
        const el = document.createElement('span');
        el.textContent = c.cn;
        el.style.width = `${45 * PX_PER_DEG}px`;
        el.style.position = 'absolute';
        el.style.left = `${(c.a + rep * 360) * PX_PER_DEG - 22.5 * PX_PER_DEG}px`;
        frag.appendChild(el);
      }
    }
    this.strip.appendChild(frag);
  }

  /**
   * @param {object} s
   * @param {boolean} s.flying
   * @param {number} s.altitude   metres above the ground directly below
   * @param {number} s.speed      m/s
   * @param {number} s.x @param {number} s.z
   * @param {number} s.heading    radians, 0 = facing -Z (north)
   * @param {number} s.boundary   0..1 proximity to the edge of the valley
   */
  update(dt, s) {
    this._acc += dt;
    if (this._acc < 0.1) return; // 10 Hz is plenty for text
    this._acc = 0;

    if (s.mode !== this._lastMode) {
      this._lastMode = s.mode;
      this.mode.classList.toggle('flying', s.mode === 'flying');
      this.mode.classList.toggle('swimming', s.mode === 'swimming');
      this.modeCn.textContent =
        s.mode === 'flying' ? '御剑' : s.mode === 'swimming' ? '泅水' : '步行';
      this.modeEn.textContent =
        s.mode === 'flying' ? 'SWORD FLIGHT' : s.mode === 'swimming' ? 'SWIMMING' : 'ON FOOT';
    }

    this.vAlt.textContent = `${Math.round(s.altitude)} m`;
    this.vSpd.textContent = `${s.speed.toFixed(1)} m/s`;
    this.vPos.textContent = `${Math.round(s.x)}, ${Math.round(s.z)}`;

    // Compass: heading 0 points north (-Z).
    const deg = ((s.heading * 180) / Math.PI + 360) % 360;
    this.strip.style.transform = `translateX(${130 - deg * PX_PER_DEG}px)`;

    this.edge.style.opacity = s.boundary > 0.02 ? Math.min(0.85, s.boundary) : 0;
  }

  /** Tints the view when the camera is below the waterline. */
  setUnderwater(amount) {
    if (amount === this._lastUnderwater) return;
    this._lastUnderwater = amount;
    this.underwater.style.opacity = amount.toFixed(2);
  }

  setDebug(lines) {
    this.debug.innerHTML = lines.join('<br>');
  }

  toggleHelp(force) {
    const open = force ?? !this.help.classList.contains('open');
    this.help.classList.toggle('open', open);
    return open;
  }

  toggleDebug() {
    this.debug.classList.toggle('open');
    return this.debug.classList.contains('open');
  }

  setPhotoMode(on) {
    this.root.classList.toggle('hidden', on);
  }

  say(text, ms = 2200) {
    this.toast.textContent = text;
    this.toast.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toast.classList.remove('show'), ms);
  }
}

/** The loading screen, which also reports a fatal failure if one happens. */
export class Loader {
  constructor() {
    this.el = document.getElementById('loader');
    this.bar = document.querySelector('#bar i');
    this.phase = document.getElementById('phase');
    this.enter = document.getElementById('enter');
    this.fail = document.getElementById('fail');
  }

  progress(fraction, label) {
    this.bar.style.width = `${Math.round(fraction * 100)}%`;
    if (label) this.phase.textContent = label;
  }

  ready(onEnter) {
    this.progress(1, '天地已开 · ready');
    this.enter.classList.add('ready');
    this.enter.addEventListener('click', () => {
      this.el.classList.add('done');
      onEnter();
    });
  }

  error(message) {
    this.phase.textContent = '出现了问题 · something went wrong';
    this.fail.classList.add('show');
    this.fail.innerHTML = `<code>${escapeHtml(message)}</code>`;
    this.enter.classList.remove('ready');
  }

  hide() {
    this.el.classList.add('done');
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}
