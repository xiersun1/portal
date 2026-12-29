// ============================================================================
// 深夜ケバブ伝説 〜MIDNIGHT KEBAB LEGEND〜
// Procedural Web Audio API Engine:
//   - Middle-Eastern Hijaz Scale × Tokyo Midnight Lo-Fi Groove BGM
//   - Juicy Cooking & Arcade SFX (Sizzle, Slice, Squirt, Foil, Grill Ding, Coin!)
// ============================================================================

window.KebabAudio = (function () {
  let ctx = null;
  let masterGain = null;
  let bgmGain = null;
  let sfxGain = null;
  let muted = false;
  let bgmPlaying = false;
  let bgmTimer = null;
  let stepIndex = 0;
  let feverMode = false;
  let noiseBuffer = null;

  // Hijaz (Phrygian Dominant) in D: D4, Eb4, F#4, G4, A4, Bb4, C5, D5, Eb5, F#5
  const HIJAZ_MELODY = [
    293.66, 311.13, 369.99, 392.00, 440.00, 392.00, 369.99, 311.13,
    293.66, 0,      440.00, 466.16, 523.25, 466.16, 440.00, 369.99,
    392.00, 440.00, 466.16, 440.00, 392.00, 369.99, 311.13, 369.99,
    293.66, 0,      293.66, 369.99, 440.00, 369.99, 311.13, 293.66
  ];
  const BASS_LINE = [
    146.83, 0, 146.83, 0, 155.56, 0, 146.83, 0,
    146.83, 0, 110.00, 0, 130.81, 0, 146.83, 0,
    196.00, 0, 196.00, 0, 155.56, 0, 146.83, 0,
    146.83, 0, 110.00, 0, 155.56, 0, 146.83, 0
  ];
  // Darbuka Maqsum-inspired 16-step pattern: D=dum, T=tek, k=ka
  const DARBUKA = ['D', '.', 'k', 'T', '.', 'k', 'D', '.', 'T', '.', 'k', 'T', 'D', '.', 'T', 'k'];

  let iosUnlocked = false;
  let unlockEl = null;
  const SILENT_WAV = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

  function unlockIOSMediaChannel() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
        navigator.audioSession.type = 'playback';
      }
    } catch {}
    if (!unlockEl && typeof document !== 'undefined') {
      try {
        unlockEl = document.createElement('audio');
        unlockEl.setAttribute('playsinline', '');
        unlockEl.setAttribute('webkit-playsinline', '');
        unlockEl.src = SILENT_WAV;
        unlockEl.volume = 0.01;
      } catch {}
    }
    if (unlockEl && !iosUnlocked) {
      const p = unlockEl.play();
      if (p && typeof p.then === 'function') p.then(() => { iosUnlocked = true; }).catch(() => {});
      else iosUnlocked = true;
    }
  }

  function ensureContext() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
      masterGain = ctx.createGain();
      masterGain.gain.value = muted ? 0 : 0.85;
      masterGain.connect(ctx.destination);

      bgmGain = ctx.createGain();
      bgmGain.gain.value = 0.24;
      bgmGain.connect(masterGain);

      sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.9;
      sfxGain.connect(masterGain);

      // Shared white noise buffer for sizzle/foil/percussion
      const len = ctx.sampleRate * 1.2;
      noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    if (ctx && ctx.state !== 'running') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function unlock() {
    unlockIOSMediaChannel();
    const ac = ensureContext();
    if (ac) {
      try {
        const b = ac.createBuffer(1, 1, ac.sampleRate);
        const s = ac.createBufferSource();
        s.buffer = b;
        s.connect(ac.destination);
        s.start(0);
      } catch {}
    }
  }

  if (typeof window !== 'undefined') {
    ['touchstart', 'touchend', 'pointerdown', 'mousedown'].forEach((ev) => {
      window.addEventListener(ev, () => { if (!muted) unlock(); }, { passive: true });
    });
  }

  function setMuted(val) {
    muted = !!val;
    if (masterGain && ctx) {
      masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, ctx.currentTime, 0.02);
    }
  }

  function isMuted() {
    return muted;
  }

  function setFever(isFever) {
    feverMode = !!isFever;
  }

  // ---- BGM SEQUENCER ----
  function playOudNote(freq, time, dur) {
    if (!ctx || freq <= 0) return;
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    osc.type = 'triangle';
    osc2.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 1.003, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(feverMode ? 2400 : 1650, time);
    filter.frequency.exponentialRampToValueAtTime(420, time + dur);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.18, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(bgmGain);

    osc.start(time);
    osc2.start(time);
    osc.stop(time + dur + 0.02);
    osc2.stop(time + dur + 0.02);
  }

  function playBassNote(freq, time, dur) {
    if (!ctx || freq <= 0) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.28, time + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(gain);
    gain.connect(bgmGain);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  function playDarbuka(hit, time) {
    if (!ctx || hit === '.') return;
    if (hit === 'D') {
      // Deep Dum
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, time);
      osc.frequency.exponentialRampToValueAtTime(62, time + 0.12);
      g.gain.setValueAtTime(0.38, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
      osc.connect(g);
      g.connect(bgmGain);
      osc.start(time);
      osc.stop(time + 0.15);
    } else if (hit === 'T' || hit === 'k') {
      // Crisp Tek / Ka
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(hit === 'T' ? 2800 : 4200, time);
      bp.Q.value = 3.0;
      const g = ctx.createGain();
      g.gain.setValueAtTime(hit === 'T' ? 0.22 : 0.12, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.055);
      src.connect(bp);
      bp.connect(g);
      g.connect(bgmGain);
      src.start(time);
      src.stop(time + 0.06);
    }
  }

  function bgmTick() {
    if (!bgmPlaying) return;
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime + 0.02;
    const stepMs = feverMode ? 132 : 162; // Upbeat Middle-Eastern groove (~112-135 BPM)
    const dur = (stepMs / 1000) * 1.45;

    const mIdx = stepIndex % HIJAZ_MELODY.length;
    const dIdx = stepIndex % DARBUKA.length;

    const mel = HIJAZ_MELODY[mIdx];
    const bass = BASS_LINE[mIdx];
    if (mel > 0) {
      playOudNote(feverMode ? mel * 1.122 : mel, now, dur);
    }
    if (bass > 0) {
      playBassNote(feverMode ? bass * 1.122 : bass, now, dur * 1.1);
    }
    playDarbuka(DARBUKA[dIdx], now);

    stepIndex++;
    bgmTimer = setTimeout(bgmTick, stepMs);
  }

  function startBGM() {
    if (bgmPlaying) return;
    ensureContext();
    bgmPlaying = true;
    bgmTick();
  }

  function stopBGM() {
    bgmPlaying = false;
    if (bgmTimer) {
      clearTimeout(bgmTimer);
      bgmTimer = null;
    }
  }

  // ---- TACTILE SFX ----
  function sfxSlice() {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    // Metallic knife swish + meat sizzle burst
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    const hp = c.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(3200, t);
    hp.frequency.exponentialRampToValueAtTime(1100, t + 0.11);
    hp.Q.value = 2.0;

    const g = c.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);

    src.connect(hp);
    hp.connect(g);
    g.connect(sfxGain);
    src.start(t);
    src.stop(t + 0.14);

    // Subtle knife ring
    const osc = c.createOscillator();
    const og = c.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1650 + Math.random() * 350, t);
    osc.frequency.exponentialRampToValueAtTime(880, t + 0.08);
    og.gain.setValueAtTime(0.09, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(og);
    og.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 0.095);
  }

  function sfxSizzle(duration = 0.28) {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2600, t);
    const g = c.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.22, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    src.connect(hp);
    hp.connect(g);
    g.connect(sfxGain);
    src.start(t);
    src.stop(t + duration + 0.02);
  }

  function sfxPlop(layerIdx = 0) {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    const base = 240 + Math.min(layerIdx, 8) * 45;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.exponentialRampToValueAtTime(base * 1.45, t + 0.065);
    g.gain.setValueAtTime(0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(g);
    g.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 0.095);
  }

  function sfxSquirt() {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    // Wet rubbery squirt sweep
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 6.5;
    bp.frequency.setValueAtTime(600, t);
    bp.frequency.exponentialRampToValueAtTime(1950, t + 0.09);
    bp.frequency.exponentialRampToValueAtTime(480, t + 0.18);
    const g = c.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
    src.connect(bp);
    bp.connect(g);
    g.connect(sfxGain);
    src.start(t);
    src.stop(t + 0.2);
  }

  function sfxFoilWrap() {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    // Crisp crinkly foil burst + uplifting pop
    [0, 0.05, 0.11].forEach((offset, i) => {
      const src = c.createBufferSource();
      src.buffer = noiseBuffer;
      const hp = c.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(3600 + i * 900, t + offset);
      hp.Q.value = 1.6;
      const g = c.createGain();
      g.gain.setValueAtTime(0.22, t + offset);
      g.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.07);
      src.connect(hp);
      hp.connect(g);
      g.connect(sfxGain);
      src.start(t + offset);
      src.stop(t + offset + 0.08);
    });
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(440, t + 0.1);
    osc.frequency.exponentialRampToValueAtTime(880, t + 0.2);
    g.gain.setValueAtTime(0.18, t + 0.1);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(g);
    g.connect(sfxGain);
    osc.start(t + 0.1);
    osc.stop(t + 0.23);
  }

  function sfxGrillDing() {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    [1318.5, 1975.5].forEach((freq, i) => {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + i * 0.06);
      g.gain.setValueAtTime(0.24, t + i * 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35 + i * 0.06);
      osc.connect(g);
      g.connect(sfxGain);
      osc.start(t + i * 0.06);
      osc.stop(t + 0.42);
    });
  }

  function sfxPour() {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, t);
    bp.frequency.linearRampToValueAtTime(3400, t + 0.26);
    bp.Q.value = 3.5;
    const g = c.createGain();
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    src.connect(bp);
    bp.connect(g);
    g.connect(sfxGain);
    src.start(t);
    src.stop(t + 0.3);
  }

  function sfxCoin(count = 2) {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    const n = Math.min(Math.max(count, 1), 6);
    for (let i = 0; i < n; i++) {
      const st = t + i * 0.055;
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'sine';
      const f = 1480 + i * 185;
      osc.frequency.setValueAtTime(f, st);
      osc.frequency.setValueAtTime(f * 1.33, st + 0.035);
      g.gain.setValueAtTime(0.2, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.22);
      osc.connect(g);
      g.connect(sfxGain);
      osc.start(st);
      osc.stop(st + 0.24);
    }
  }

  function sfxViral() {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    const notes = [587.33, 739.99, 880, 1174.66, 1479.98];
    notes.forEach((f, i) => {
      const st = t + i * 0.065;
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, st);
      g.gain.setValueAtTime(0.24, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.32);
      osc.connect(g);
      g.connect(sfxGain);
      osc.start(st);
      osc.stop(st + 0.34);
    });
  }

  function sfxBonk() {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, t);
    osc.frequency.exponentialRampToValueAtTime(95, t + 0.14);
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(g);
    g.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 0.17);
    sfxCoin(3);
  }

  function sfxError() {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.linearRampToValueAtTime(140, t + 0.22);
    g.gain.setValueAtTime(0.2, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    osc.connect(g);
    g.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 0.25);
  }

  function sfxRegister() {
    const c = ensureContext();
    if (!c || muted) return;
    const t = c.currentTime;
    [987.77, 1318.51, 1975.53].forEach((f, i) => {
      const st = t + i * 0.055;
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, st);
      g.gain.setValueAtTime(0.24, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.28);
      osc.connect(g);
      g.connect(sfxGain);
      osc.start(st);
      osc.stop(st + 0.3);
    });
  }

  return {
    unlock,
    setMuted,
    isMuted,
    setFever,
    startBGM,
    stopBGM,
    sfxSlice,
    sfxSizzle,
    sfxPlop,
    sfxSquirt,
    sfxFoilWrap,
    sfxGrillDing,
    sfxPour,
    sfxCoin,
    sfxViral,
    sfxBonk,
    sfxError,
    sfxRegister
  };
})();
