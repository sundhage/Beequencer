// A small synthesized EDM drum kit (no samples), played by MIDI notes on the
// GM drum map (channel 10). Every drum has its own sound settings (level,
// pitch, decay, tone, pan and a few drum-specific ones) and its own level and
// pan on the way to the kit output.

import { DRUM_DEFAULTS, normalizeKitParams, drumParamForCC, specFromCC, drumParamCC, specToCC, DRUM_SPECS } from './synth-params.js';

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

function driveCurve(amount) {
  const k = 1 + amount * 12, n = 1024, curve = new Float32Array(n), norm = Math.tanh(k);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(k * x) / norm; }
  return curve;
}

export class DrumKit {
  constructor(ctx, destination) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0.8;
    this.out.connect(destination);
    this.noise = this._makeNoise(2);
    this.openHat = null; // for choking
    this.params = normalizeKitParams(null);
    // per drum: level -> pan -> kit output
    this.vout = {};
    for (const id of Object.keys(DRUM_DEFAULTS)) {
      const gain = ctx.createGain();
      const pan = ctx.createStereoPanner();
      gain.connect(pan).connect(this.out);
      this.vout[id] = { gain, pan };
      gain.gain.value = this.params[id].level;
    }
  }

  setVolume(v) { this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); }

  setVoiceParam(id, key, value, immediate = false) {
    const p = this.params[id];
    if (!p || !(key in p)) return;
    p[key] = value;
    const node = key === 'level' ? this.vout[id].gain.gain : key === 'pan' ? this.vout[id].pan.pan : null;
    if (!node) return;
    const v = key === 'pan' ? Math.max(-1, Math.min(1, value)) : value;
    if (immediate) { node.cancelScheduledValues(0); node.value = v; }
    else node.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  setParams(kit, immediate = false) {
    const k = normalizeKitParams(kit);
    for (const [id, p] of Object.entries(k)) for (const [key, v] of Object.entries(p)) this.setVoiceParam(id, key, v, immediate);
  }

  getParams() { return JSON.parse(JSON.stringify(this.params)); }

  // A CC on channel 10 sets one drum parameter (see drumParamForCC). It is set
  // at once: hits are built when they are scheduled, in time order, so a hit at
  // the same moment already uses it; level and pan follow at the CC's time.
  controlChange(cc, value, t) {
    const m = drumParamForCC(cc);
    if (!m) return false;
    this.params[m.id][m.key] = specFromCC(m.spec, value);
    if (m.key === 'level' || m.key === 'pan') {
      const node = m.key === 'level' ? this.vout[m.id].gain.gain : this.vout[m.id].pan.pan;
      node.setTargetAtTime(this.params[m.id][m.key], Math.max(t, this.ctx.currentTime), 0.01);
    }
    this.paramsMoved = true;
    return true;
  }

  // CC values matching the current drum settings: [[cc, value]]
  ccValues() {
    const out = [];
    for (const [id, p] of Object.entries(this.params))
      for (const spec of DRUM_SPECS[id]) out.push([drumParamCC(id, spec[0]), specToCC(spec, p[spec[0]])]);
    return out;
  }

  // Returns the voice id that was played (or null).
  noteOn(note, velocity, t) {
    const id = voiceForNote(note);
    const v = Math.pow(velocity / 127, 1.4);
    const p = this.params[id], dst = this.vout[id].gain;
    switch (id) {
      case 'kick': this._kick(t, v, p, dst); break;
      case 'snare': this._snare(t, v, p, dst); break;
      case 'clap': this._clap(t, v, p, dst); break;
      case 'chh': this._chokeOpenHat(t); this._hat(t, v, 0.045, 0.5, p, dst); break;
      case 'ohh': this._chokeOpenHat(t); this.openHat = this._hat(t, v, 0.38, 0.45, p, dst); break;
      case 'crash': this._crash(t, v, p, dst); break;
      default: this._perc(t, v, p, dst); break;
    }
    return id;
  }

  // ---- voices ---------------------------------------------------------------
  // r: pitch ratio, d: decay factor, b: brightness factor (filters), all from p

  _kick(t, v, p, dst) {
    const ctx = this.ctx, r = 2 ** (p.pitch / 12), d = p.decay, b = 2 ** (1.5 * p.tone);
    const base = 48 * r;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base * (1 + p.punch * 4.67), t);
    osc.frequency.exponentialRampToValueAtTime(base, t + 0.11 * Math.sqrt(d));
    osc.frequency.exponentialRampToValueAtTime(base * 0.833, t + 0.4 * d);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1.0 * v, t + 0.002);
    g.gain.setTargetAtTime(0, t + 0.06 * d, 0.11 * d);
    let chain = osc.connect(g);
    if (p.drive > 0) {
      const sh = ctx.createWaveShaper();
      sh.curve = driveCurve(p.drive);
      const comp = ctx.createGain();
      comp.gain.value = 1 / (1 + p.drive * 0.8);
      chain = chain.connect(sh).connect(comp);
    }
    chain.connect(dst);
    osc.start(t);
    osc.stop(t + 0.7 * d + 0.1);
    if (p.click > 0) this._noiseBurst(t, 0.012, p.click * v, 'highpass', 3000 * b, 0.7, undefined, dst);
  }

  _snare(t, v, p, dst) {
    const ctx = this.ctx, r = 2 ** (p.pitch / 12), d = p.decay, b = 2 ** (1.5 * p.tone);
    if (p.body > 0) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220 * r, t);
      osc.frequency.exponentialRampToValueAtTime(160 * r, t + 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(p.body * v, t);
      g.gain.setTargetAtTime(0, t, 0.04 * d);
      osc.connect(g).connect(dst);
      osc.start(t);
      osc.stop(t + 0.3 * d + 0.05);
    }
    if (p.snappy > 0) this._noiseBurst(t, 0.22 * d, p.snappy * v, 'bandpass', 2200 * r * b, 0.8, 0.05 * d, dst);
  }

  _clap(t, v, p, dst) {
    const ctx = this.ctx, r = 2 ** (p.pitch / 12), d = p.decay, b = 2 ** (1.5 * p.tone);
    const gap = p.spread / 1000;
    const src = this._noiseSource(t, 0.5 * d + 3 * gap + 0.05);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = this._f(1300 * r * b); bp.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    // three quick bursts, then a decaying tail
    for (let i = 0; i < 3; i++) {
      const s = t + i * gap;
      g.gain.setValueAtTime(0.8 * v, s);
      g.gain.setTargetAtTime(0.1 * v, s + 0.001, 0.004);
    }
    g.gain.setValueAtTime(0.65 * v, t + 3 * gap + 0.001);
    g.gain.setTargetAtTime(0, t + 3 * gap + 0.002, 0.06 * d);
    src.connect(bp).connect(g).connect(dst);
  }

  _hat(t, v, decay, level, p, dst) {
    const ctx = this.ctx, r = 2 ** (p.pitch / 12), dec = decay * p.decay, b = 2 ** (1.5 * p.tone);
    const src = this._noiseSource(t, dec * 4 + 0.05);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = this._f(7000 * r * b);
    const peak = ctx.createBiquadFilter();
    peak.type = 'peaking'; peak.frequency.value = this._f(10000 * r * b); peak.gain.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level * v, t);
    g.gain.setTargetAtTime(0, t + 0.002, dec / 3);
    src.connect(hp).connect(peak).connect(g).connect(dst);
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

  _perc(t, v, p, dst) {
    const ctx = this.ctx, r = 2 ** (p.pitch / 12), d = p.decay, b = 2 ** (1.5 * p.tone);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(820 * r, t);
    osc.frequency.exponentialRampToValueAtTime(560 * r, t + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.45 * v, t);
    g.gain.setTargetAtTime(0, t, 0.018 * d);
    osc.connect(g).connect(dst);
    osc.start(t);
    osc.stop(t + 0.15 * d + 0.05);
    if (p.click > 0) this._noiseBurst(t, 0.02, p.click * v, 'highpass', 4000 * b, 0.7, undefined, dst);
  }

  _crash(t, v, p, dst) {
    const ctx = this.ctx, r = 2 ** (p.pitch / 12), d = p.decay, b = 2 ** (1.5 * p.tone);
    const src = this._noiseSource(t, 2.2 * d);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = this._f(4500 * r * b);
    const bp = ctx.createBiquadFilter();
    bp.type = 'peaking'; bp.frequency.value = this._f(7500 * r * b); bp.gain.value = 5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.4 * v, t);
    g.gain.setTargetAtTime(0, t + 0.01, 0.45 * d);
    src.connect(hp).connect(bp).connect(g).connect(dst);
  }

  // ---- helpers ----------------------------------------------------------------

  // keeps filter frequencies below Nyquist
  _f(freq) { return Math.max(20, Math.min(this.ctx.sampleRate * 0.45, freq)); }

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
    src.loop = true; // long decays may outlast the buffer
    src.start(t, Math.random() * 1.0);
    src.stop(t + dur);
    return src;
  }

  _noiseBurst(t, dur, level, type, freq, q, tau, dst) {
    const src = this._noiseSource(t, dur + 0.3);
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = this._f(freq); f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.setTargetAtTime(0, t, tau ?? dur / 3);
    src.connect(f).connect(g).connect(dst ?? this.out);
  }
}
