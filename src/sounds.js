// Sons de Pulse : tout est fabriqué en direct avec le synthé du navigateur (pas de fichiers audio).
const Sound = (() => {
  let ctx = null;
  let enabled = true;
  let volume = 0.5;
  let lastHover = 0;

  const audio = () => {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  };

  function tone({ freq = 440, to = null, type = 'sine', dur = 0.1, gain = 0.2, delay = 0, attack = 0.004 }) {
    if (!enabled || volume <= 0) return;
    const c = audio();
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain * volume), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  function whoosh({ dur = 0.5, gain = 0.18, from = 300, to = 5000, delay = 0 }) {
    if (!enabled || volume <= 0) return;
    const c = audio();
    const t = c.currentTime + delay;
    const len = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buf;
    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.2;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain * volume, t + dur * 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(c.destination);
    src.start(t);
  }

  return {
    configure(on, vol) { enabled = !!on; volume = Number(vol); },
    hover() {
      const now = performance.now();
      if (now - lastHover < 70) return;
      lastHover = now;
      tone({ freq: 1750, type: 'sine', dur: 0.035, gain: 0.045 });
    },
    click() { tone({ freq: 880, to: 620, type: 'triangle', dur: 0.07, gain: 0.12 }); },
    open() { tone({ freq: 420, to: 820, type: 'sine', dur: 0.12, gain: 0.08 }); },
    tick() { tone({ freq: 2300, type: 'square', dur: 0.02, gain: 0.035 }); },
    launch() {
      whoosh({ dur: 0.55, gain: 0.2 });
      [392, 523, 659, 784].forEach((f, i) => tone({ freq: f, type: 'sawtooth', dur: 0.32, gain: 0.05, delay: 0.12 + i * 0.06 }));
      tone({ freq: 110, to: 55, type: 'sine', dur: 0.5, gain: 0.25, delay: 0.05 });
    },
    win() {
      [523, 659, 784, 1047].forEach((f, i) => tone({ freq: f, type: 'triangle', dur: 0.28, gain: 0.14, delay: i * 0.09 }));
    },
    trophy() {
      [784, 988, 1175, 1568].forEach((f, i) => tone({ freq: f, type: 'triangle', dur: 0.4, gain: 0.12, delay: i * 0.08 }));
      [2093, 2637, 3136].forEach((f, i) => tone({ freq: f, type: 'sine', dur: 0.25, gain: 0.04, delay: 0.35 + i * 0.05 }));
    }
  };
})();
