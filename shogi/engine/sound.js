// Procedural Web Audio API Japanese Shogi Sound Studio (zero external audio dependencies)
// Realistic Honkaya wood piece clacks ("パチッ"), promotion resonance, check alert, victory taiko!

class ShogiSoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this._iosUnlocked = false;
    this._unlockEl = null;
    if (typeof window !== 'undefined') {
      const unlock = () => { if (this.enabled) this._unlockIOS(); };
      ['touchstart', 'touchend', 'pointerdown', 'mousedown'].forEach((ev) => {
        window.addEventListener(ev, unlock, { passive: true });
      });
    }
  }

  _unlockIOS() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
        navigator.audioSession.type = 'playback';
      }
    } catch {}
    if (!this._unlockEl && typeof document !== 'undefined') {
      try {
        this._unlockEl = document.createElement('audio');
        this._unlockEl.setAttribute('playsinline', '');
        this._unlockEl.setAttribute('webkit-playsinline', '');
        this._unlockEl.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        this._unlockEl.volume = 0.01;
      } catch {}
    }
    if (this._unlockEl && !this._iosUnlocked) {
      const p = this._unlockEl.play();
      if (p && typeof p.then === 'function') p.then(() => { this._iosUnlocked = true; }).catch(() => {});
      else this._iosUnlocked = true;
    }
    this._ensure();
  }

  _ensure() {
    if (!this.enabled) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  // Authentic wooden piece snap ("パチッ") tuned by piece importance (major pieces sound fuller & deeper)
  playMove({ heavy = false, capture = false, promote = false, check = false } = {}) {
    const ctx = this._ensure();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Sharp wood transient (bandpassed noise burst)
    const bufLen = Math.floor(ctx.sampleRate * 0.045);
    const buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      const env = Math.pow(1 - i / bufLen, 2.8);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(heavy || capture ? 1450 : 1850, now);
    filter.Q.setValueAtTime(2.6, now);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(capture ? 0.55 : heavy ? 0.48 : 0.36, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    noise.connect(filter).connect(nGain).connect(ctx.destination);
    noise.start(now);

    // 2. Honkaya board wooden body resonance (short pitched woody knock)
    const body = ctx.createOscillator();
    body.type = 'triangle';
    const baseFreq = heavy || capture ? 240 : 320;
    body.frequency.setValueAtTime(baseFreq * 1.4, now);
    body.frequency.exponentialRampToValueAtTime(baseFreq * 0.65, now + 0.055);

    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(capture ? 0.35 : 0.25, now);
    bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

    body.connect(bGain).connect(ctx.destination);
    body.start(now);
    body.stop(now + 0.065);

    // 3. Promotion crisp harmonic glint
    if (promote) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now + 0.04);
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.20);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.14, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.connect(g).connect(ctx.destination);
      osc.start(now + 0.04);
      osc.stop(now + 0.25);
    }

    // 4. Check dramatic low koto/taiko accent
    if (check) {
      const chk = ctx.createOscillator();
      chk.type = 'sine';
      chk.frequency.setValueAtTime(523.25, now + 0.05);
      chk.frequency.exponentialRampToValueAtTime(392.0, now + 0.28);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.18, now + 0.05);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
      chk.connect(cg).connect(ctx.destination);
      chk.start(now + 0.05);
      chk.stop(now + 0.32);
    }
  }

  playSelect() {
    const ctx = this._ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.035);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.07, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playWarn() {
    const ctx = this._ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    [330, 277].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.10);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.14, now + idx * 0.10);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.10 + 0.14);
      osc.connect(g).connect(ctx.destination);
      osc.start(now + idx * 0.10);
      osc.stop(now + idx * 0.10 + 0.15);
    });
  }

  playSuccess() {
    const ctx = this._ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Pentatonic Japanese celebratory chime (D - E - A - D)
    [587.33, 659.25, 880.0, 1174.66].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.085);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.15, now + idx * 0.085);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.085 + 0.35);
      osc.connect(g).connect(ctx.destination);
      osc.start(now + idx * 0.085);
      osc.stop(now + idx * 0.085 + 0.36);
    });
  }
}

export const soundFX = new ShogiSoundEngine();
