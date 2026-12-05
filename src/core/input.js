/**
 * Keyboard + mouse input, collapsed into one snapshot per frame.
 *
 * Mouse look works under pointer lock, and falls back to click-drag when the
 * browser will not grant it (which is also what makes it testable headlessly).
 */

const MOVE_KEYS = {
  KeyW: 'f+',
  ArrowUp: 'f+',
  KeyS: 'f-',
  ArrowDown: 'f-',
  KeyA: 'r-',
  ArrowLeft: 'r-',
  KeyD: 'r+',
  ArrowRight: 'r+',
};

export class Input {
  constructor(element) {
    this.element = element;
    this.keys = new Set();
    this.locked = false;
    this.dragging = false;
    this.sensitivity = 0.0022;

    this._lookDX = 0;
    this._lookDY = 0;
    this._wheel = 0;
    this._pressed = new Set();
    this._dashClick = false;
    this.enabled = true;
    /** Lifetime count of wheel events, so tests can tell "the wheel did
     *  nothing" apart from "the wheel never arrived". */
    this.wheelEvents = 0;

    this._onKeyDown = (e) => {
      if (!this.enabled) return;
      if (e.repeat) {
        e.preventDefault();
        return;
      }
      // Never swallow the browser's own shortcuts.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      this.keys.add(e.code);
      this._pressed.add(e.code);
      if (HANDLED.has(e.code)) e.preventDefault();
    };
    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };
    this._onBlur = () => {
      this.keys.clear();
    };

    this._onMouseMove = (e) => {
      if (!this.enabled) return;
      if (this.locked) {
        this._lookDX += e.movementX * this.sensitivity;
        this._lookDY += e.movementY * this.sensitivity;
      } else if (this.dragging) {
        this._lookDX += e.movementX * this.sensitivity;
        this._lookDY += e.movementY * this.sensitivity;
      }
    };
    this._onMouseDown = (e) => {
      if (e.button === 0) this.dragging = true;
      // Right button is the dash, so the hand on the mouse can throw it.
      if (e.button === 2 && this.enabled) this._dashClick = true;
    };
    this._onContextMenu = (e) => {
      if (this.enabled) e.preventDefault();
    };
    this._onMouseUp = () => {
      this.dragging = false;
    };
    this._onWheel = (e) => {
      if (!this.enabled) return;
      this._wheel += Math.sign(e.deltaY) * 0.8;
      this.wheelEvents++;
      e.preventDefault();
    };
    this._onLockChange = () => {
      this.locked = document.pointerLockElement === this.element;
      if (this.onLockChange) this.onLockChange(this.locked);
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    element.addEventListener('contextmenu', this._onContextMenu);
    element.addEventListener('wheel', this._onWheel, { passive: false });
    document.addEventListener('pointerlockchange', this._onLockChange);
  }

  requestLock() {
    const r = this.element.requestPointerLock?.();
    // Chrome returns a promise in newer versions; a rejection is not fatal.
    if (r && typeof r.catch === 'function') r.catch(() => {});
  }

  releaseLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** True on the frame the key went down. */
  pressed(code) {
    return this._pressed.has(code);
  }

  down(code) {
    return this.keys.has(code);
  }

  /** The per-frame snapshot handed to the controller. */
  sample() {
    let forward = 0;
    let right = 0;
    for (const code of this.keys) {
      const m = MOVE_KEYS[code];
      if (!m) continue;
      if (m === 'f+') forward += 1;
      else if (m === 'f-') forward -= 1;
      else if (m === 'r+') right += 1;
      else if (m === 'r-') right -= 1;
    }

    const state = {
      forward: Math.max(-1, Math.min(1, forward)),
      right: Math.max(-1, Math.min(1, right)),
      jump: this.pressed('Space'),
      up: this.down('Space'),
      down: this.down('KeyC') || this.down('ShiftRight'),
      boost: this.down('ShiftLeft'),
      toggleFly: this.pressed('KeyF'),
      dash: this.pressed('KeyQ') || this._dashClick,
      lookDX: this._lookDX,
      lookDY: this._lookDY,
      wheel: this._wheel,
    };
    return state;
  }

  /** Clears edge-triggered state. Call once per frame, after sampling. */
  endFrame() {
    this._pressed.clear();
    this._dashClick = false;
    this._lookDX = 0;
    this._lookDY = 0;
    this._wheel = 0;
  }

  /** Test/automation hook: nudge the look angles without a real mouse. */
  injectLook(dx, dy) {
    this._lookDX += dx;
    this._lookDY += dy;
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    this.element.removeEventListener('contextmenu', this._onContextMenu);
    this.element.removeEventListener('wheel', this._onWheel);
    document.removeEventListener('pointerlockchange', this._onLockChange);
  }
}

const HANDLED = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyC', 'KeyH', 'KeyP', 'KeyM', 'KeyR', 'KeyQ',
  'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight',
  'Digit1', 'Digit2', 'Digit3',
]);
