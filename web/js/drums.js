// A small synthesized EDM drum kit (no samples), played by MIDI notes on the
// GM drum map. Used by the test synth for channel 10.

export const DRUM_VOICES = [
  // id, name, default GM note
  { id: 'kick',  name: 'Kick',       note: 36 },
  { id: 'snare', name: 'Snare',      note: 38 },
  { id: 'clap',  name: 'Clap',       note: 39 },
  { id: 'chh',   name: 'Closed hat', note: 42 },
  { id: 'ohh',   name: 'Open hat',   note: 46 },
  { id: 'perc',  name: 'Perc',       note: 37 },
  { id: 'crash', name: 'Crash',      note: 49 },
];

// GM notes -> voice
const NOTE_MAP = new Map([
  [35, 'kick'], [36, 'kick'],
  [37, 'perc'], [56, 'perc'], [75, 'perc'], [76, 'perc'], [77, 'perc'],
  [38, 'snare'], [40, 'snare'],
  [39, 'clap'],
  [42, 'chh'], [44, 'chh'],
  [46, 'ohh'],
  [49, 'crash'], [57, 'crash'], [51, 'crash'], [52, 'crash'], [55, 'crash'], [59, 'crash'],
]);

export function voiceForNote(note) {
  return NOTE_MAP.get(note) ?? 'perc';
}

export class DrumKit {
  constructor(ctx, destination) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0.8;
    this.out.connect(destination);
    this.noise = this._makeNoise(2);
    this.openHat = null; // for choking
  }

  setVolume(v) { this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); }

  // Returns the voice id that was played (or null).
  noteOn(note, velocity, t) {
    const id = voiceForNote(note);
    const v = Math.pow(velocity / 127, 1.4);
    switch (id) {
      case 'kick': this._kick(t, v); break;
      case 'snare': this._snare(t, v); break;
      case 'clap': this._clap(t, v); break;
      case 'chh': this._chokeOpenHat(t); this._hat(t, v, 0.045, 0.5); break;
      case 'ohh': this._chokeOpenHat(t); this.openHat = this._hat(t, v, 0.38, 0.45); break;
      case 'crash': this._crash(t, v); break;
      default: this._perc(t, v); break;
    }
    return id;
  }

  // ---- voices ---------------------------------------------------------------

  _kick(t, v) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.11);
    osc.frequency.exponentialRampToValueAtTime(40, t + 0.4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1.0 * v, t + 0.002);
    g.gain.setTargetAtTime(0, t + 0.06, 0.11);
    osc.connect(g).connect(this.out);
    osc.start(t);
    osc.stop(t + 0.7);
    // click transient
    this._noiseBurst(t, 0.012, 0.35 * v, 'highpass', 3000, 0.7);
  }

  _snare(t, v) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(160, t + 0.08);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.45 * v, t);
    g.gain.setTargetAtTime(0, t, 0.04);
    osc.connect(g).connect(this.out);
    osc.start(t);
    osc.stop(t + 0.3);
    this._noiseBurst(t, 0.22, 0.55 * v, 'bandpass', 2200, 0.8, 0.05);
  }

  _clap(t, v) {
    const ctx = this.ctx;
    const src = this._noiseSource(t, 0.5);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1300; bp.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    // three quick bursts, then a decaying tail
    for (let i = 0; i < 3; i++) {
      const s = t + i * 0.011;
      g.gain.setValueAtTime(0.8 * v, s);
      g.gain.setTargetAtTime(0.1 * v, s + 0.001, 0.004);
    }
    g.gain.setValueAtTime(0.65 * v, t + 0.034);
    g.gain.setTargetAtTime(0, t + 0.035, 0.06);
    src.connect(bp).connect(g).connect(this.out);
  }

  _hat(t, v, decay, level) {
    const ctx = this.ctx;
    const src = this._noiseSource(t, decay * 4 + 0.05);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 7000;
    const peak = ctx.createBiquadFilter();
    peak.type = 'peaking'; peak.frequency.value = 10000; peak.gain.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level * v, t);
    g.gain.setTargetAtTime(0, t + 0.002, decay / 3);
    src.connect(hp).connect(peak).connect(g).connect(this.out);
    return { gain: g, t };
  }

  _chokeOpenHat(t) {
    if (this.openHat && t > this.openHat.t) {
      const g = this.openHat.gain.gain;
      g.cancelScheduledValues(t);
      g.setTargetAtTime(0, t, 0.008);
    }
    this.openHat = null;
  }

  _perc(t, v) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(820, t);
    osc.frequency.exponentialRampToValueAtTime(560, t + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.45 * v, t);
    g.gain.setTargetAtTime(0, t, 0.018);
    osc.connect(g).connect(this.out);
    osc.start(t);
    osc.stop(t + 0.15);
    this._noiseBurst(t, 0.02, 0.2 * v, 'highpass', 4000, 0.7);
  }

  _crash(t, v) {
    const ctx = this.ctx;
    const src = this._noiseSource(t, 2.2);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 4500;
    const bp = ctx.createBiquadFilter();
    bp.type = 'peaking'; bp.frequency.value = 7500; bp.gain.value = 5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.4 * v, t);
    g.gain.setTargetAtTime(0, t + 0.01, 0.45);
    src.connect(hp).connect(bp).connect(g).connect(this.out);
  }

  // ---- helpers ----------------------------------------------------------------

  _makeNoise(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  _noiseSource(t, dur) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.start(t, Math.random() * 1.0);
    src.stop(t + dur);
    return src;
  }

  _noiseBurst(t, dur, level, type, freq, q, tau) {
    const src = this._noiseSource(t, dur + 0.3);
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.setTargetAtTime(0, t, tau ?? dur / 3);
    src.connect(f).connect(g).connect(this.out);
  }
}
