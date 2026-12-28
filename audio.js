// Synthesised audio; no sound files required.
export class Sound {
  constructor() { this.ctx = null; this.volume = 0.6; }

  unlock() {
    try {
      if (!this.ctx) this.build();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch { /* audio is optional */ }
  }

  build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = this.volume; this.master.connect(ctx.destination);
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) { b = b * 0.96 + (Math.random() * 2 - 1) * 0.2; d[i] = b; }
    this.noise = buf;
    const loop = (freq, type) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master); src.start();
      return { f, g };
    };
    this.roar = loop(300, 'lowpass');
    this.wind = loop(900, 'bandpass');
    this.whine = ctx.createOscillator(); this.whine.type = 'sawtooth'; this.whine.frequency.value = 200;
    const wf = ctx.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 1400; wf.Q.value = 3;
    this.whineGain = ctx.createGain(); this.whineGain.gain.value = 0;
    this.whine.connect(wf).connect(this.whineGain).connect(this.master); this.whine.start();
  }

  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }

  update(active, throttle, boost, speed, prop) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, set = (p, v) => p.setTargetAtTime(v, t, 0.08);
    set(this.roar.g.gain, active ? 0.18 + throttle * 0.35 + boost * 0.4 : 0);
    set(this.roar.f.frequency, prop ? 120 + throttle * 160 : 220 + throttle * 500 + boost * 900);
    set(this.wind.g.gain, active ? Math.min(0.5, speed / 900) : 0);
    set(this.wind.f.frequency, 500 + speed * 2);
    set(this.whineGain.gain, active ? (prop ? 0.05 : 0.012 + throttle * 0.025) : 0);
    set(this.whine.frequency, prop ? 60 + throttle * 60 : 180 + throttle * 650);
  }

  tone(freq, dur, vol = 0.2, type = 'sine', delay = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur);
  }

  chime() { this.tone(880, 0.25); this.tone(1320, 0.35, 0.18, 'sine', 0.08); }
  fanfare() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.4, 0.16, 'triangle', i * 0.11)); }
  blip() { this.tone(520, 0.05, 0.08, 'square'); }
  warn() { this.tone(720, 0.18, 0.14, 'square'); this.tone(540, 0.18, 0.14, 'square', 0.2); }

  burst(vol, freq, dur) {
    if (!this.ctx) return;
    const src = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain(), t = this.ctx.currentTime;
    src.buffer = this.noise; src.loop = true; f.type = 'lowpass'; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master); src.start(); src.stop(t + dur);
  }
}
