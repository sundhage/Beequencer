import { DrumKit } from './drums.js';
import { FACTORY_PRESETS, RACK_PRESETS } from './presets.js';
import { WAVES, FILTER_TYPES, LFO_SHAPES, DELAY_DIVS, ccToParam, isMappable, normalizeKitParams, paramToCC } from './synth-params.js';

export { WAVES, FILTER_TYPES, LFO_SHAPES, DELAY_DIVS };

// A small polyphonic WebAudio test synth driven by raw MIDI bytes, and a rack of
// three of them (channels 1-3) plus a drum kit (channel 10) feeding shared
// reverb and delay.
//
// Each synth voice: osc 1 + osc 2 (own wave, pitch, detune) + sub + noise ->
// filter (LP/HP/BP, own envelope, key tracking) -> amp envelope.
// Per synth: LFO (vibrato, filter, tremolo), glide, drive, level, pan, sends.
// MIDI: note on/off + velocity, pitch bend, CC1 mod wheel (vibrato), CC7 volume,
// CC74 brightness, CC64 sustain, CC120/123 all sound/notes off.


export const DEFAULT_PARAMS = {
  // oscillators
  wave: 'sawtooth',      // osc 1
  wave2: 'sawtooth',     // osc 2
  osc2Semi: 0,           // osc 2 pitch, semitones
  detune: 7,             // cents: osc 1 down, osc 2 up
  oscMix: 0.5,           // 0 = osc 1 only, 1 = osc 2 only, 0.5 = both full
  oscLevel: 1,
  subLevel: 0,           // square one octave below
  noiseLevel: 0,
  // filter
  filterType: 'lowpass',
  cutoff: 1800,          // Hz
  resonance: 5,
  envAmount: 3,          // filter envelope peak = cutoff x this
  keyTrack: 0,           // 0..1: cutoff follows the note
  velToFilter: 0.7,      // 0..1
  fAttack: 0.004,
  fDecay: 0.25,
  fSustain: 0,           // 0..1 of the envelope
  fRelease: 0.3,
  // amp
  attack: 0.004,
  decay: 0.25,
  sustain: 0.55,
  release: 0.3,
  velToAmp: 1,           // 0..1
  // LFO (rate and the mod-wheel vibrato keep their original names)
  lfoShape: 'sine',
  vibratoRate: 5.5,      // Hz
  vibratoDepth: 60,      // cents at full mod wheel
  lfoPitch: 0,           // cents, always on
  lfoFilter: 0,          // cents
  lfoAmp: 0,             // tremolo 0..1
  // voice
  glide: 0,              // seconds
  drive: 0,              // 0..1
  bendRange: 2,          // semitones
  // output
  level: 1,
  pan: 0,
  reverbSend: 0,
  delaySend: 0,
  maxVoices: 16,
};

// Saved/editable parameters (everything but the voice limit)
export const SOUND_PARAM_KEYS = Object.keys(DEFAULT_PARAMS).filter(k => k !== 'maxVoices');

export const FX_DEFAULTS = {
  reverbSize: 2.5,       // seconds
  reverbDamp: 6000,      // Hz
  reverbReturn: 0.8,
  delayDiv: '1/8.',
  delayFeedback: 0.35,
  delayTone: 3500,       // Hz
  delayReturn: 0.7,
  pingPong: true,
  masterVolume: 0.9,
};


export const RACK_SIZE = 3;

// Full parameter set for a preset (defaults + the preset's changes).
export function presetParams(name) {
  const p = FACTORY_PRESETS.find(x => x.name === name);
  return { ...DEFAULT_PARAMS, ...(p ? p.params : {}) };
}

export const RACK_DEFAULTS = RACK_PRESETS.map(presetParams);

const soundOnly = p => Object.fromEntries(SOUND_PARAM_KEYS.map(k => [k, p[k]]));

export function defaultRackSettings() {
  return {
    synths: RACK_PRESETS.map(name => ({ ...soundOnly(presetParams(name)), preset: name, ccMap: [] })),
    kitVolume: 0.8, kitReverb: 0.08, kitDelay: 0,
    kit: normalizeKitParams(null),
    fx: { ...FX_DEFAULTS },
  };
}

// Fills in anything missing (older patterns, partial files). Synth params that
// predate a feature get the neutral default, so old patterns sound the same.
export function normalizeRackSettings(s) {
  const def = defaultRackSettings();
  if (!s) return def;
  const synths = def.synths.map((d, i) => {
    const src = s.synths?.[i];
    if (!src) return d;
    const merged = { ...soundOnly(DEFAULT_PARAMS), ...src };
    if (src.wave2 === undefined && src.wave) merged.wave2 = src.wave; // osc 2 used to follow osc 1
    merged.preset = typeof src.preset === 'string' ? src.preset : '';
    merged.ccMap = normalizeCCMap(src.ccMap);
    return merged;
  });
  return {
    synths,
    kitVolume: typeof s.kitVolume === 'number' ? s.kitVolume : def.kitVolume,
    kitReverb: typeof s.kitReverb === 'number' ? s.kitReverb : (s.synths ? 0 : def.kitReverb),
    kitDelay: typeof s.kitDelay === 'number' ? s.kitDelay : def.kitDelay,
    kit: normalizeKitParams(s.kit),
    fx: { ...FX_DEFAULTS, ...(s.fx || {}) },
  };
}

// CC mappings: [{ cc: 0..119, param: synth parameter key }]
export function normalizeCCMap(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(m => m && Number.isInteger(m.cc) && m.cc >= 0 && m.cc < 120 && (m.param === '' || isMappable(m.param)))
    .slice(0, 32)
    .map(m => ({ cc: m.cc, param: m.param }));
}

// ---------------------------------------------------------------------------

function driveCurve(amount) {
  if (amount <= 0) return null;
  const k = 1 + amount * 30, n = 1024, curve = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  return curve;
}

// Sets an AudioParam: immediately (while building a synth, so nothing fades in
// from the node's default) or with a short glide (live edits).
function setAP(param, value, t, immediate, tc = 0.02) {
  if (immediate) { param.cancelScheduledValues(0); param.value = value; }
  else param.setTargetAtTime(value, t, tc);
}

// Value of an ADSR-shaped envelope (0..1, sustain level s) at time `dt` after
// the note started (exponential decay like setTargetAtTime with tau = d/3).
function adsrAt(dt, a, d, s) {
  if (dt <= 0) return 0;
  if (dt < a) return dt / a;
  return s + (1 - s) * Math.exp(-(dt - a) / Math.max(1e-4, d / 3));
}

export class Synth {
  constructor(ctx, out, { params = DEFAULT_PARAMS, sends = null, noise = null } = {}) {
    this.ctx = ctx;
    this.params = { ...DEFAULT_PARAMS, ...params };
    this.state = {
      mod: 0, bendRaw: 0, brightness: 64, volume: 100, sustain: false,
      lastNote: null, lastVelocity: 0, voices: 0, events: 0,
    };
    this.voices = [];
    this.listeners = [];
    this.displayQueue = [];
    this.noiseBuffer = noise;
    this.lastFreq = null;
    this.ccMap = [];          // CC -> parameter mappings (a mapped CC loses its built-in job)
    this.paramsMoved = false; // set when a mapped CC changed a parameter (for the UI)
    this._cc7 = 100;

    // voices -> drive -> tremolo -> master (CC7 x level) -> pan -> out + sends
    this.voiceBus = ctx.createGain();
    this.drive = ctx.createWaveShaper();
    this.drive.oversample = '2x';
    this.trem = ctx.createGain();
    this.master = ctx.createGain();
    this.panner = ctx.createStereoPanner();
    this.voiceBus.connect(this.drive).connect(this.trem).connect(this.master).connect(this.panner).connect(out);
    this.reverbSend = ctx.createGain();
    this.delaySend = ctx.createGain();
    if (sends) {
      this.panner.connect(this.reverbSend).connect(sends.reverb);
      this.panner.connect(this.delaySend).connect(sends.delay);
    }

    this.lfo = ctx.createOscillator();
    this.lfoPitchGain = ctx.createGain();   // cents -> osc detune
    this.lfoFilterGain = ctx.createGain();  // cents -> filter detune
    this.lfoAmpGain = ctx.createGain();     // -> tremolo gain
    this.lfo.connect(this.lfoPitchGain);
    this.lfo.connect(this.lfoFilterGain);
    this.lfo.connect(this.lfoAmpGain).connect(this.trem.gain);
    this.lfo.start();

    this.bendSrc = ctx.createConstantSource();   // cents -> osc detune
    this.bendSrc.offset.value = 0;
    this.bendSrc.start();
    this.brightSrc = ctx.createConstantSource(); // cents -> filter detune (CC74)
    this.brightSrc.offset.value = 0;
    this.brightSrc.start();

    this._immediate = true;
    for (const k of SOUND_PARAM_KEYS) this._applyParam(k, this.params[k], ctx.currentTime);
    this._applyLevel(ctx.currentTime);
    this._immediate = false;
  }

  // t: when the change takes effect (AudioContext time, default now)
  setParam(name, value, t = this.ctx.currentTime) {
    this.params[name] = value;
    this._applyParam(name, value, Math.max(t, this.ctx.currentTime));
  }

  // Sets several sound parameters at once (unknown keys are ignored).
  applyParams(p) {
    for (const k of SOUND_PARAM_KEYS) if (p && p[k] !== undefined) this.setParam(k, p[k]);
  }

  soundParams() { return soundOnly(this.params); }

  addListener(fn) { this.listeners.push(fn); }

  // bytes: array-like MIDI message; time: AudioContext time (undefined = now)
  handleMidi(bytes, time) {
    const t = Math.max(time ?? 0, this.ctx.currentTime);
    const status = bytes[0] & 0xF0;
    const d1 = bytes[1] ?? 0, d2 = bytes[2] ?? 0;
    if (status < 0x80 || status === 0xF0) return;
    for (const fn of this.listeners) fn(bytes, t);
    switch (status) {
      case 0x90:
        if (d2 > 0) this.noteOn(d1, d2, t); else this.noteOff(d1, t);
        break;
      case 0x80:
        this.noteOff(d1, t);
        break;
      case 0xB0:
        this.controlChange(d1, d2, t);
        break;
      case 0xE0: {
        const raw = ((d2 << 7) | d1) - 8192;
        this._bendRaw = raw;
        this._applyBend(t);
        this._display(t, s => { s.bendRaw = raw; });
        break;
      }
      default:
        return;
    }
    this._display(t, s => { s.events++; });
  }

  controlChange(cc, value, t) {
    if (cc < 120) {
      let mapped = false;
      for (const m of this.ccMap) {
        if (m.cc !== cc || !m.param) continue;
        mapped = true;
        const v = ccToParam(m.param, value);
        if (v === undefined) continue;
        // Set right away: MIDI arrives in time order, so a note scheduled for the
        // same moment (the sequencer schedules a little ahead) already uses it.
        // Sounding notes and audio settings change at the CC's own time t.
        this.setParam(m.param, v, t);
        this._display(t, () => { this.paramsMoved = true; });
      }
      if (mapped) { this._display(t, s => { s.lastCC = { cc, value }; }); return; }
    }
    switch (cc) {
      case 1:
        this._modValue = value;
        this._applyMod(t);
        this._display(t, s => { s.mod = value; });
        break;
      case 7:
        this._cc7 = value;
        this._applyLevel(t);
        this._display(t, s => { s.volume = value; });
        break;
      case 74:
        this.brightSrc.offset.setTargetAtTime(((value - 64) / 64) * 2400, t, 0.01);
        this._display(t, s => { s.brightness = value; });
        break;
      case 64: {
        const down = value >= 64;
        this._sustainDown = down;
        if (!down) for (const v of this.voices) if (v.held && !v.released) this._release(v, t);
        this._display(t, s => { s.sustain = down; });
        break;
      }
      case 120:
        for (const v of this.voices) this._release(v, t, true);
        break;
      case 123:
        for (const v of this.voices) this._release(v, t);
        break;
    }
  }

  noteOn(note, velocity, t) {
    const p = this.params, ctx = this.ctx;
    for (const v of this.voices) if (v.note === note && !v.released) this._release(v, t, true);
    const sounding = this.voices.filter(v => !v.released);
    if (sounding.length >= p.maxVoices) this._release(sounding[0], t, true);

    const vel = velocity / 127;
    const freq = 440 * Math.pow(2, (note - 69) / 12);
    const fromFreq = p.glide > 0 && this.lastFreq ? this.lastFreq : null;
    this.lastFreq = freq;

    // ---- filter with its own envelope
    const filt = ctx.createBiquadFilter();
    filt.type = FILTER_TYPES.includes(p.filterType) ? p.filterType : 'lowpass';
    filt.Q.value = p.resonance;
    const velScale = 1 - p.velToFilter + p.velToFilter * vel * 1.5;
    const keyScale = Math.pow(2, ((note - 60) / 12) * p.keyTrack);
    const base = Math.min(16000, Math.max(40, p.cutoff * velScale * keyScale));
    const peak = Math.min(18000, Math.max(40, base * p.envAmount));
    const fSus = base + (peak - base) * p.fSustain;
    filt.frequency.setValueAtTime(base, t);
    filt.frequency.linearRampToValueAtTime(peak, t + p.fAttack);
    filt.frequency.setTargetAtTime(fSus, t + p.fAttack, Math.max(1e-4, p.fDecay / 3));
    this.brightSrc.connect(filt.detune);
    this.lfoFilterGain.connect(filt.detune);

    // ---- amp envelope
    const amp = ctx.createGain();
    const velCurve = 0.02 + 0.22 * Math.pow(vel, 1.6);
    const peakGain = p.velToAmp * velCurve + (1 - p.velToAmp) * 0.2;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peakGain, t + p.attack);
    amp.gain.setTargetAtTime(peakGain * p.sustain, t + p.attack, Math.max(1e-4, p.decay / 3));

    // ---- sources
    const sources = [];
    const mix = Math.min(1, Math.max(0, p.oscMix));
    const addOsc = (type, ratio, cents, level, modulated = true) => {
      if (level <= 0) return;
      const o = ctx.createOscillator();
      o.type = WAVES.includes(type) ? type : 'sawtooth';
      const target = freq * ratio;
      if (fromFreq) {
        o.frequency.setValueAtTime(fromFreq * ratio, t);
        o.frequency.exponentialRampToValueAtTime(target, t + p.glide);
      } else {
        o.frequency.setValueAtTime(target, t);
      }
      o.detune.value = cents;
      if (modulated) {
        this.lfoPitchGain.connect(o.detune);
        this.bendSrc.connect(o.detune);
      }
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(filt);
      o.start(t);
      sources.push(o);
    };
    addOsc(p.wave, 1, -p.detune, Math.min(1, 2 * (1 - mix)) * p.oscLevel);
    addOsc(p.wave2, Math.pow(2, p.osc2Semi / 12), p.detune, Math.min(1, 2 * mix) * p.oscLevel);
    addOsc('square', 0.5, 0, p.subLevel * 0.8);
    if (p.noiseLevel > 0 && this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      n.loop = true;
      const g = ctx.createGain();
      g.gain.value = p.noiseLevel * 0.6;
      n.connect(g).connect(filt);
      n.start(t, Math.random() * 1.5);
      sources.push(n);
    }
    if (!sources.length) { // everything at zero: keep a silent source so the voice ends normally
      const o = ctx.createOscillator();
      o.connect(ctx.createGain()).gain.value = 0;
      o.start(t);
      sources.push(o);
    }
    filt.connect(amp).connect(this.voiceBus);

    const voice = {
      note, t, sources, filt, amp, peakGain, released: false, held: false,
      cutoffAt: p.cutoff, // cutoff when the note started; later changes bend its filter
      a: p.attack, d: p.decay, s: p.sustain,
      fa: p.fAttack, fd: p.fDecay, fs: p.fSustain, base, peak,
    };
    sources[0].onended = () => this._cleanup(voice);
    this.voices.push(voice);
    this._display(t, s => { s.lastNote = note; s.lastVelocity = velocity; });
  }

  noteOff(note, t) {
    for (const v of this.voices) {
      if (v.note !== note || v.released || v.held) continue;
      if (this._sustainDown) v.held = true;
      else this._release(v, t);
    }
  }

  allOff() {
    const t = this.ctx.currentTime;
    for (const v of this.voices) this._release(v, t, true);
  }

  pollDisplay() {
    const now = this.ctx.currentTime;
    while (this.displayQueue.length && this.displayQueue[0].t <= now) this.displayQueue.shift().fn(this.state);
    this.state.voices = this.voices.filter(v => !v.released).length;
  }

  // ---- internals ---------------------------------------------------------

  _applyParam(name, value, t) {
    const im = this._immediate;
    switch (name) {
      case 'vibratoRate': setAP(this.lfo.frequency, value, t, im); break;
      case 'lfoShape': this.lfo.type = LFO_SHAPES.includes(value) ? value : 'sine'; break;
      case 'vibratoDepth': case 'lfoPitch': this._applyMod(t); break;
      case 'lfoFilter': setAP(this.lfoFilterGain.gain, value, t, im); break;
      case 'lfoAmp':
        setAP(this.lfoAmpGain.gain, value * 0.5, t, im);
        setAP(this.trem.gain, 1 - value * 0.5, t, im);
        break;
      case 'bendRange': this._applyBend(t); break;
      case 'drive': this.drive.curve = driveCurve(value); this._applyLevel(t); break;
      case 'level': this._applyLevel(t); break;
      case 'pan': setAP(this.panner.pan, Math.max(-1, Math.min(1, value)), t, im); break;
      case 'reverbSend': setAP(this.reverbSend.gain, value, t, im); break;
      case 'delaySend': setAP(this.delaySend.gain, value, t, im); break;
      // filter changes reach the notes that are already sounding, too
      case 'cutoff':
        for (const v of this.voices)
          setAP(v.filt.detune, 1200 * Math.log2(Math.max(1, value) / Math.max(1, v.cutoffAt)), t, im, 0.01);
        break;
      case 'resonance':
        for (const v of this.voices) setAP(v.filt.Q, value, t, im, 0.01);
        break;
      case 'filterType':
        for (const v of this.voices) if (FILTER_TYPES.includes(value)) v.filt.type = value;
        break;
    }
  }

  _applyLevel(t) {
    const x = this._cc7 / 127;
    // drive adds gain; compensate a little so presets stay at similar loudness
    const driveComp = 1 / (1 + this.params.drive * 1.5);
    setAP(this.master.gain, 0.9 * x * x * this.params.level * driveComp, t, this._immediate);
  }

  _display(t, fn) {
    const q = this.displayQueue;
    let i = q.length;
    while (i > 0 && q[i - 1].t > t) i--;
    q.splice(i, 0, { t, fn });
  }

  _applyMod(t) {
    const depth = this.params.lfoPitch + ((this._modValue ?? 0) / 127) * this.params.vibratoDepth;
    setAP(this.lfoPitchGain.gain, depth, t, this._immediate, 0.015);
  }

  _applyBend(t) {
    const raw = this._bendRaw ?? 0;
    const norm = raw >= 0 ? raw / 8191 : raw / 8192;
    this.bendSrc.offset.setValueAtTime(norm * this.params.bendRange * 100, t);
  }

  _release(v, t, fast = false) {
    if (v.released) return;
    v.released = true;
    const rel = fast ? 0.012 : this.params.release;
    const dt = t - v.t;
    const g = v.amp.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(v.peakGain * adsrAt(dt, v.a, v.d, v.s), t);
    g.setTargetAtTime(0, t, rel / 4);
    // filter envelope release back to the base cutoff
    const f = v.filt.frequency;
    const fNow = v.base + (v.peak - v.base) * adsrAt(dt, v.fa, v.fd, v.fs);
    f.cancelScheduledValues(t);
    f.setValueAtTime(Math.max(20, fNow), t);
    f.setTargetAtTime(v.base, t, Math.max(0.005, (fast ? 0.012 : this.params.fRelease) / 4));
    const end = t + rel * 1.5 + 0.05;
    for (const o of v.sources) { try { o.stop(end); } catch { /* already stopped */ } }
  }

  _cleanup(v) {
    for (const o of v.sources) {
      try { this.lfoPitchGain.disconnect(o.detune); } catch {}
      try { this.bendSrc.disconnect(o.detune); } catch {}
      o.disconnect();
    }
    try { this.brightSrc.disconnect(v.filt.detune); } catch {}
    try { this.lfoFilterGain.disconnect(v.filt.detune); } catch {}
    v.filt.disconnect();
    v.amp.disconnect();
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }
}

// ---------------------------------------------------------------------------
// Three synths on MIDI channels 1-3 plus the drum kit on channel 10, all into a
// shared bus with reverb and delay. Other channels are ignored.

export class SynthRack {
  constructor(ctx, destination = ctx.destination) {
    this.ctx = ctx;
    this.listeners = [];
    this.state = { drumHits: {} };
    this.displayQueue = [];
    this.bpm = 120;
    this.fx = { ...FX_DEFAULTS };

    // master: bus -> limiter -> volume -> out
    this.bus = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -10;
    this.limiter.knee.value = 6;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.15;
    this.masterGain = ctx.createGain();
    this.bus.connect(this.limiter).connect(this.masterGain).connect(destination);

    // reverb: convolver with a generated stereo impulse, damped
    this.revIn = ctx.createGain();
    this.convolver = ctx.createConvolver();
    this.revDamp = ctx.createBiquadFilter();
    this.revDamp.type = 'lowpass';
    this.revReturn = ctx.createGain();
    this.revIn.connect(this.convolver).connect(this.revDamp).connect(this.revReturn).connect(this.bus);

    // delay: two lines feeding each other (ping-pong), tone filter in the loop
    this.delIn = ctx.createGain();
    this.delayL = ctx.createDelay(4);
    this.delayR = ctx.createDelay(4);
    this.fbA = ctx.createGain();
    this.fbB = ctx.createGain();
    this.delTone = ctx.createBiquadFilter();
    this.delTone.type = 'lowpass';
    this.panL = ctx.createStereoPanner();
    this.panR = ctx.createStereoPanner();
    this.delReturn = ctx.createGain();
    this.delIn.connect(this.delayL);
    this.delayL.connect(this.delTone).connect(this.fbA).connect(this.delayR);
    this.delayR.connect(this.fbB).connect(this.delayL);
    this.delayL.connect(this.panL).connect(this.delReturn);
    this.delayR.connect(this.panR).connect(this.delReturn);
    this.delReturn.connect(this.bus);

    const sends = { reverb: this.revIn, delay: this.delIn };
    this.noise = this._makeNoise(2);
    const def = defaultRackSettings();
    this.synths = def.synths.map(p => new Synth(ctx, this.bus, { params: p, sends, noise: this.noise }));
    this.presetNames = def.synths.map(p => p.preset);

    // drum kit with its own sends
    this.kitBus = ctx.createGain();
    this.kitRev = ctx.createGain();
    this.kitDel = ctx.createGain();
    this.kitBus.connect(this.bus);
    this.kitBus.connect(this.kitRev).connect(this.revIn);
    this.kitBus.connect(this.kitDel).connect(this.delIn);
    this.drums = new DrumKit(ctx, this.kitBus);
    this.drumChannel = 9;

    this._immediate = true;
    this.applySettings(def);
    this._applyDelayTime();
    this._immediate = false;
  }

  addListener(fn) { this.listeners.push(fn); }

  // [[channel, cc, value]]: the CC values matching the current sounds, for
  // mapped synth parameters and the drum parameters (relative changes in cells
  // start from these)
  ccStartValues() {
    const out = [];
    this.synths.forEach((s, ch) => {
      for (const m of s.ccMap) if (m.param) out.push([ch, m.cc, paramToCC(m.param, s.params[m.param])]);
    });
    for (const [cc, v] of this.drums.ccValues()) out.push([this.drumChannel, cc, v]);
    return out;
  }

  handleMidi(bytes, time) {
    const status = bytes[0] & 0xF0;
    if (status < 0x80 || status === 0xF0) return;
    const ch = bytes[0] & 0x0F;
    const t = Math.max(time ?? 0, this.ctx.currentTime);
    if (ch === this.drumChannel) {
      for (const fn of this.listeners) fn(bytes, t);
      // drums are one-shots (note-offs are ignored); CCs set drum parameters
      if (status === 0x90 && (bytes[2] ?? 0) > 0) {
        const id = this.drums.noteOn(bytes[1], bytes[2], t);
        this._display(t, s => { s.drumHits[id] = t; });
      } else if (status === 0xB0) {
        this.drums.controlChange(bytes[1], bytes[2] ?? 0, t);
      }
      return;
    }
    const target = this.synths[ch];
    if (!target) return;
    for (const fn of this.listeners) fn(bytes, t);
    target.handleMidi(bytes, t);
  }

  pollDisplay() {
    const now = this.ctx.currentTime;
    while (this.displayQueue.length && this.displayQueue[0].t <= now) this.displayQueue.shift().fn(this.state);
    for (const s of this.synths) s.pollDisplay();
  }

  allOff() { for (const s of this.synths) s.allOff(); }

  setTempo(bpm) {
    if (!(bpm > 0)) return;
    this.bpm = bpm;
    this._applyDelayTime();
  }

  setFx(name, value) {
    this.fx[name] = value;
    const t = this.ctx.currentTime, im = this._immediate;
    switch (name) {
      case 'reverbSize': this._scheduleImpulse(); break;
      case 'reverbDamp': setAP(this.revDamp.frequency, value, t, im); break;
      case 'reverbReturn': setAP(this.revReturn.gain, value, t, im); break;
      case 'delayDiv': this._applyDelayTime(); break;
      case 'delayFeedback':
        setAP(this.fbA.gain, Math.min(0.95, value), t, im);
        setAP(this.fbB.gain, Math.min(0.95, value), t, im);
        break;
      case 'delayTone': setAP(this.delTone.frequency, value, t, im); break;
      case 'delayReturn': setAP(this.delReturn.gain, value, t, im); break;
      case 'pingPong':
        setAP(this.panL.pan, value ? -0.8 : 0, t, im);
        setAP(this.panR.pan, value ? 0.8 : 0, t, im);
        break;
      case 'masterVolume': setAP(this.masterGain.gain, value, t, im); break;
    }
  }

  setKit(name, value) {
    const t = this.ctx.currentTime, im = this._immediate;
    if (name === 'kitVolume') setAP(this.drums.out.gain, value, t, im);
    if (name === 'kitReverb') setAP(this.kitRev.gain, value, t, im);
    if (name === 'kitDelay') setAP(this.kitDel.gain, value, t, im);
    this[`_${name}`] = value;
  }

  // { synths: [params + preset x3], kitVolume, kitReverb, kitDelay, fx } — saved with a pattern
  getSettings() {
    return {
      synths: this.synths.map((s, i) => ({ ...s.soundParams(), preset: this.presetNames[i] || '', ccMap: s.ccMap.map(m => ({ ...m })) })),
      kit: this.drums.getParams(),
      kitVolume: Math.round((this._kitVolume ?? 0.8) * 100) / 100,
      kitReverb: Math.round((this._kitReverb ?? 0) * 100) / 100,
      kitDelay: Math.round((this._kitDelay ?? 0) * 100) / 100,
      fx: { ...this.fx },
    };
  }

  applySettings(settings) {
    const s = normalizeRackSettings(settings);
    s.synths.forEach((p, i) => {
      this.synths[i].applyParams(p);
      this.presetNames[i] = p.preset || '';
      this.synths[i].ccMap = p.ccMap.map(m => ({ ...m }));
    });
    this.drums.setParams(s.kit, this._immediate);
    for (const k of ['kitVolume', 'kitReverb', 'kitDelay']) this.setKit(k, s[k]);
    const sizeChanged = s.fx.reverbSize !== this.fx.reverbSize || !this.convolver.buffer;
    for (const [k, v] of Object.entries(s.fx)) if (k !== 'reverbSize') this.setFx(k, v);
    this.fx.reverbSize = s.fx.reverbSize;
    if (sizeChanged) this._buildImpulse();
  }

  // ---- internals ---------------------------------------------------------

  _applyDelayTime() {
    const beats = DELAY_DIVS[this.fx.delayDiv] ?? 0.75;
    const sec = Math.min(3.9, (60 / this.bpm) * beats);
    const t = this.ctx.currentTime;
    setAP(this.delayL.delayTime, sec, t, this._immediate, 0.03);
    setAP(this.delayR.delayTime, sec, t, this._immediate, 0.03);
  }

  _scheduleImpulse() {
    clearTimeout(this._irTimer);
    this._irTimer = setTimeout(() => this._buildImpulse(), 150);
  }

  _buildImpulse() {
    const ctx = this.ctx;
    const seconds = Math.max(0.2, Math.min(10, this.fx.reverbSize));
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const x = i / len;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - x, 2.2) * (i < 64 ? i / 64 : 1);
      }
    }
    this.convolver.buffer = buf;
  }

  _makeNoise(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  _display(t, fn) {
    const q = this.displayQueue;
    let i = q.length;
    while (i > 0 && q[i - 1].t > t) i--;
    q.splice(i, 0, { t, fn });
  }
}

// Shared tab-to-tab "virtual MIDI cable" (no loopback driver needed).
export const MIDI_CHANNEL_NAME = 'hexseq-midi';
