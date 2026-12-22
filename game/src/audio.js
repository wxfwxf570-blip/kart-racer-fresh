// audio.js — synthesized WebAudio: engine hum that follows speed, countdown
// beeps, pickup chime, boost whoosh, banana slip and a finish fanfare.
// No audio files, created lazily on the first user gesture.

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    // Engine: two detuned saws through a lowpass, pitch tracks speed.
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc2 = this.ctx.createOscillator();
    this.engineOsc2.type = 'square';
    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 700;
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(this.engineFilter);
    this.engineOsc2.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();
    this.engineOsc2.start();
  }
  engine(speedRatio, boosting) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = 55 + speedRatio * 190 + (boosting ? 45 : 0);
    this.engineOsc.frequency.setTargetAtTime(f, t, 0.06);
    this.engineOsc2.frequency.setTargetAtTime(f * 1.5 + 3, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(500 + speedRatio * 1600, t, 0.08);
    this.engineGain.gain.setTargetAtTime(this.muted ? 0 : 0.055, t, 0.1);
  }
  engineOff() {
    if (!this.ctx) return;
    this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
  }
  tone(freq, dur, type = 'sine', vol = 0.18, slideTo = null, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }
  countBeep(final) { this.tone(final ? 880 : 440, final ? 0.5 : 0.18, 'square', 0.14); }
  pickup() { this.tone(660, 0.12, 'sine', 0.2); this.tone(990, 0.16, 'sine', 0.2, null, 0.09); }
  boost() { this.tone(300, 0.45, 'sawtooth', 0.12, 1200); }
  slip() { this.tone(900, 0.5, 'sine', 0.2, 180); }
  thud() { this.tone(90, 0.18, 'sine', 0.3, 45); }
  lap() { this.tone(784, 0.14, 'triangle', 0.2); this.tone(1047, 0.22, 'triangle', 0.2, null, 0.13); }
  fanfare() {
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) =>
      this.tone(f, 0.34, 'triangle', 0.22, null, i * 0.16));
  }
  toggleMute() {
    this.muted = !this.muted;
    if (this.muted) this.engineOff();
    return this.muted;
  }
}
