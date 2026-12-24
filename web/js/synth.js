import { DrumKit } from './drums.js';
import { FACTORY_PRESETS, RACK_PRESETS } from './presets.js';
import { WAVES, FILTER_TYPES, LFO_SHAPES, DELAY_DIVS, ccToParam, isMappable, normalizeKitParams, paramToCC,
  VOICE_KEYS, VOICE_SOUND_KEYS, VOICE_ENGINE_IDS, VOICE_JS_ONLY, normalizeVoiceParams, voiceParamForCC, specFromCC, specToCC, voiceParamCC } from './synth-params.js';
import { syllableIds, syllableToPhonemes, syllableTiming, dictionaryVersion } from './g2p.js';

export { WAVES, FILTER_TYPES, LFO_SHAPES, DELAY_DIVS };

// A rack of three polyphonic synths (channels 1-3), a singing voice (channel 4)
// and a drum kit (channel 10)
// feeding a shared reverb and delay, driven by raw MIDI bytes. The sound is made
// by the C++ engine (synth/src/dsp.cpp, compiled to web/engine/dsp.wasm) in an
// AudioWorklet; the classes here keep the parameters (for the UI, presets and
// saving), resolve CC mappings, and send timed events to it.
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
export const VOICE_CHANNEL = 3;   // MIDI channel index of the singing voice (shown as 4)
export const VOICE_MAX_LEAD = 0.3; // seconds a voice note may be sent early (the sequencer looks this much further ahead)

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
    voice: { ...normalizeVoiceParams(null), preset: 'Singer' },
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
    voice: { ...normalizeVoiceParams(s.voice), preset: typeof s.voice?.preset === 'string' ? s.voice.preset : (s.voice ? '' : 'Singer') },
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
// Engine ids: synth parameters are numbered in DEFAULT_PARAMS order (the C++
// enum SynthParam follows it); menus are sent as their index.

const SYNTH_IDS = new Map(Object.keys(DEFAULT_PARAMS).map((k, i) => [k, i]));
const RACK_IDS = {
  reverbSize: 0, reverbDamp: 1, reverbReturn: 2, delayTime: 3, delayFeedback: 4, delayTone: 5,
  delayReturn: 6, pingPong: 7, masterVolume: 8, kitVolume: 9, kitReverb: 10, kitDelay: 11, limiter: 12,
};
const MENUS = { wave: WAVES, wave2: WAVES, filterType: FILTER_TYPES, lfoShape: LFO_SHAPES };
function encode(key, v) {
  if (MENUS[key]) return Math.max(0, MENUS[key].indexOf(v));
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = +v;
  return Number.isFinite(n) ? n : 0;
}

export class Synth {
  constructor(rack, channel, params = DEFAULT_PARAMS) {
    this.rack = rack;
    this.ctx = rack.ctx;
    this.channel = channel;
    this.params = { ...DEFAULT_PARAMS, ...params };
    this.state = {
      mod: 0, bendRaw: 0, brightness: 64, volume: 100, sustain: false,
      lastNote: null, lastVelocity: 0, voices: 0, events: 0,
    };
    this.listeners = [];
    this.displayQueue = [];
    this.ccMap = [];          // CC -> parameter mappings (a mapped CC loses its built-in job)
    this.paramsMoved = false; // set when a mapped CC changed a parameter (for the UI)
    for (const k of SOUND_PARAM_KEYS) this.setParam(k, this.params[k]);
    this.setParam('maxVoices', this.params.maxVoices);
  }

  // t: when the change takes effect (AudioContext time, 0 = now)
  setParam(name, value, t = 0) {
    this.params[name] = value;
    const id = SYNTH_IDS.get(name);
    if (id !== undefined) this.rack._send(['p', t, this.channel, id, encode(name, value)]);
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
    const send = () => this.rack._send(['m', t, status | this.channel, d1, d2]);
    switch (status) {
      case 0x90:
        send();
        if (d2 > 0) this._display(t, s => { s.lastNote = d1; s.lastVelocity = d2; });
        break;
      case 0x80:
        send();
        break;
      case 0xB0:
        this.controlChange(d1, d2, t);
        break;
      case 0xE0: {
        send();
        const raw = ((d2 << 7) | d1) - 8192;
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
        // takes effect at the CC's own time, so a note at the same moment uses it
        this.setParam(m.param, v, t);
        this._display(t, () => { this.paramsMoved = true; });
      }
      if (mapped) { this._display(t, s => { s.lastCC = { cc, value }; }); return; }
    }
    this.rack._send(['m', t, 0xB0 | this.channel, cc, value]);
    switch (cc) {
      case 1: this._display(t, s => { s.mod = value; }); break;
      case 7: this._display(t, s => { s.volume = value; }); break;
      case 74: this._display(t, s => { s.brightness = value; }); break;
      case 64: this._display(t, s => { s.sustain = value >= 64; }); break;
    }
  }

  allOff() { this.rack._send(['m', 0, 0xB0 | this.channel, 120, 0]); }

  pollDisplay() {
    const now = this.ctx.currentTime;
    while (this.displayQueue.length && this.displayQueue[0].t <= now) this.displayQueue.shift().fn(this.state);
    this.state.voices = this.rack._voices[this.channel] || 0;
  }

  _display(t, fn) {
    const q = this.displayQueue;
    let i = q.length;
    while (i > 0 && q[i - 1].t > t) i--;
    q.splice(i, 0, { t, fn });
  }
}

// ---------------------------------------------------------------------------
// The singing voice on channel 4 (synth/src/voice.cpp). A note-on sings the
// syllable given with it (handleMidi's third argument: text like "hel"); CC 20-35
// set its parameters (see voiceParamCC), CC 1 adds vibrato, CC 7 is volume.
//
// Timing: consonants before a vowel take time (the "str" of "street" ~0.2 s),
// and the beat is heard where the vowel starts. So each note is sent early by
// its syllable's onset (plus, in legato, the previous syllable's closing
// consonants, which are sung first), and by the Lead setting on top. A note-off
// at the moment of the next note-on moves with it, so legato still meets.

export class Voice {
  constructor(rack) {
    this.rack = rack;
    this.ctx = rack.ctx;
    this.channel = VOICE_CHANNEL;
    this.params = normalizeVoiceParams(null);
    this.state = { lastNote: null, lastVelocity: 0, lastSyllable: '', voices: 0 };
    this.paramsMoved = false;
    this.displayQueue = [];
    this._ids = new Map();       // syllable text -> { ids, onset, coda } (cache)
    this._pendingOffs = [];      // note-offs waiting to see whether a note-on follows at the same time
    this._lead = new Map();      // note -> how early its note-on was sent (its note-off follows)
    this._syl = new Map();       // note -> its syllable's timing
    this._sent = new Map();      // note -> the note sung (Octave moves it; its note-off follows)
    for (const k of VOICE_KEYS) this.setParam(k, this.params[k]);
  }

  setParam(name, value, t = 0) {
    if (VOICE_JS_ONLY.has(name)) { this.params[name] = typeof value === 'boolean' ? +value : value; return; } // used here only
    const id = VOICE_ENGINE_IDS[name];
    if (id === undefined) return;
    this.params[name] = typeof value === 'boolean' ? +value : value;
    this.rack._send(['v', t, id, +value || 0]);
  }

  applyParams(p) {
    for (const k of VOICE_SOUND_KEYS) if (p && (typeof p[k] === 'number' || typeof p[k] === 'boolean')) this.setParam(k, +p[k]);
  }

  soundParams() { return Object.fromEntries(VOICE_SOUND_KEYS.map(k => [k, this.params[k]])); }

  sylOf(syllable) {
    if (this._dictVer !== dictionaryVersion()) { this._ids.clear(); this._dictVer = dictionaryVersion(); }  // the dictionary arrived
    const key = syllable || '';
    let v = this._ids.get(key);
    if (!v) {
      v = { ids: syllableIds(key), ph: syllableToPhonemes(key) };
      if (this._ids.size > 500) this._ids.clear();
      this._ids.set(key, v);
    }
    return v;
  }
  idsOf(syllable) { return this.sylOf(syllable).ids; }

  // how early a note-on is sent: its onset (+ the previous syllable's coda in legato) + Lead
  leadFor(syl, prev) {
    const len = this.params.consLength ?? 1;
    const auto = this.params.autoLead ? syllableTiming(syl.ph, len).onset + (prev ? syllableTiming(prev.ph, len).coda : 0) : 0;
    return Math.max(-0.05, Math.min(VOICE_MAX_LEAD, auto + (this.params.lead || 0) / 1000));
  }

  _sendOff(note, t) {
    const sung = this._sent.get(note) ?? note;
    this._sent.delete(note);
    this.rack._send(['m', Math.max(0, t), 0x80 | this.channel, sung, 0]);
  }

  _flushOffs() {
    const list = this._pendingOffs;
    this._pendingOffs = [];
    for (const o of list) this._sendOff(o.note, o.t - (this._lead.get(o.note) ?? 0));
  }

  handleMidi(bytes, t, syllable) {
    const status = bytes[0] & 0xF0, d1 = bytes[1] ?? 0, d2 = bytes[2] ?? 0;
    if (status === 0x90 && d2 > 0) {
      // a note-off at this very moment: legato (when on); it moves with this note-on
      const at = this._pendingOffs.findIndex(o => Math.abs(o.t - t) < 0.0005);
      const off = at >= 0 ? this._pendingOffs.splice(at, 1)[0] : null;
      const syl = this.sylOf(syllable);
      const prev = off && this.params.legato >= 0.5 ? this._syl.get(off.note) : null;
      const lead = this.leadFor(syl, prev);
      const now = this.ctx.currentTime;
      const ts = Math.max(now, t - lead);
      if (off) this._sendOff(off.note, ts);
      const sung = Math.max(0, Math.min(127, d1 + 12 * Math.round(this.params.octave || 0)));
      this._sent.set(d1, sung);
      this.rack._send(['sn', ts, 0x90 | this.channel, sung, d2, syl.ids]);
      this._lead.set(d1, t - ts);
      this._syl.set(d1, syl);
      this._display(t, s => { s.lastNote = sung; s.lastVelocity = d2; s.lastSyllable = syllable || ''; });
    } else if (status === 0x80 || status === 0x90) {
      // wait for the rest of this batch: a note-on at the same time takes it along
      if (!this._pendingOffs.length) queueMicrotask(() => this._flushOffs());
      this._pendingOffs.push({ note: d1, t });
    } else if (status === 0xB0 && d1 < 120 && voiceParamForCC(d1)) {
      const m = voiceParamForCC(d1);
      this.setParam(m.key, specFromCC(m.spec, d2), t);
      this._display(t, () => { this.paramsMoved = true; });
    } else if (status >= 0x80 && status !== 0xF0) {
      this.rack._send(['m', t, status | this.channel, d1, d2]);
    }
  }

  // [[cc, value]] matching the current sound (relative changes in cells start here)
  ccValues() {
    return VOICE_SOUND_KEYS.filter(k => voiceParamCC(k) >= 0)
      .map(k => [voiceParamCC(k), specToCC(voiceParamForCC(voiceParamCC(k)).spec, this.params[k])]);
  }

  allOff() { this.rack._send(['m', 0, 0xB0 | this.channel, 120, 0]); }

  pollDisplay() {
    const now = this.ctx.currentTime;
    while (this.displayQueue.length && this.displayQueue[0].t <= now) this.displayQueue.shift().fn(this.state);
    this.state.voices = this.rack._voices[this.channel] || 0;
  }

  _display(t, fn) {
    const q = this.displayQueue;
    let i = q.length;
    while (i > 0 && q[i - 1].t > t) i--;
    q.splice(i, 0, { t, fn });
  }
}

// ---------------------------------------------------------------------------
// Three synths on MIDI channels 1-3, the voice on 4, the drum kit on channel 10, all into a
// shared bus with reverb and delay. Other channels are ignored.

const WORKLET_URL = new URL('./dsp-worklet.js', import.meta.url);
const WASM_URL = new URL('../engine/dsp.wasm', import.meta.url);

// With the offline copy (service worker) active, fetch the sound engine's files
// once in the background, so the app also plays offline before Play was pressed.
export function prefetchSoundEngine() {
  if (!navigator.serviceWorker?.controller) return;
  for (const url of [WORKLET_URL, WASM_URL]) fetch(url).catch(() => {});
}

export class SynthRack {
  constructor(ctx, destination = ctx.destination) {
    this.ctx = ctx;
    this.listeners = [];
    this.state = { drumHits: {} };
    this.displayQueue = [];
    this.bpm = 120;
    this.fx = { ...FX_DEFAULTS };
    this._voices = [0, 0, 0, 0];
    this._out = [];
    this._pending = [];
    this._flushQueued = false;
    this._pongs = new Map();
    this.node = null;
    // the engine's output; the level meter listens here
    this.masterGain = ctx.createGain();
    this.masterGain.connect(destination);

    const def = defaultRackSettings();
    this.synths = def.synths.map((p, ch) => new Synth(this, ch, p));
    this.presetNames = def.synths.map(p => p.preset);
    this.drumChannel = 9;
    this.drums = new DrumKit(ev => this._send(ev), this.drumChannel);
    this.voice = new Voice(this);
    this.voicePreset = 'Singer';
    this.applySettings(def);
    this._applyDelayTime();
    this._send(['snap', 0]);
    this.ready = this._load();
  }

  async _load() {
    const ctx = this.ctx;
    // fetched as text and loaded from a blob: worklet scripts bypass the service
    // worker, a normal fetch doesn't, so this also works offline
    const code = await (await fetch(`${WORKLET_URL}?v=${Date.now()}`)).text();
    const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    try { await ctx.audioWorklet.addModule(blobUrl); } finally { URL.revokeObjectURL(blobUrl); }
    const wasm = await (await fetch(`${WASM_URL}?v=${Date.now()}`)).arrayBuffer();
    const node = new AudioWorkletNode(ctx, 'beequencer-dsp', {
      // output 0: the mix; 1-5: synth 1-3, the drums and the voice on their own (for visuals)
      numberOfInputs: 0, numberOfOutputs: 6, outputChannelCount: [2, 1, 1, 1, 1, 1], processorOptions: { wasm },
    });
    await new Promise((resolve, reject) => {
      node.port.onmessage = ({ data }) => {
        if (data.type === 'voices') this._voices = data.voices;
        else if (data.type === 'ready') resolve();
        else if (data.type === 'pong') { this._pongs.get(data.id)?.(); this._pongs.delete(data.id); }
        else if (data.type === 'error') { console.error('Sound engine:', data.message); reject(new Error(data.message)); }
      };
    });
    node.connect(this.masterGain);
    this.node = node;
    this._flush();
  }

  // events for the worklet, posted together once per task
  _send(ev) {
    this._out.push(ev);
    if (!this._flushQueued) { this._flushQueued = true; queueMicrotask(() => this._flush()); }
  }

  _flush() {
    this._flushQueued = false;
    if (!this._out.length && !(this.node && this._pending.length)) return;
    if (!this.node) { this._pending.push(...this._out); this._out = []; return; }
    const list = this._pending.length ? [...this._pending, ...this._out] : this._out;
    this._pending = [];
    this._out = [];
    this.node.port.postMessage({ list });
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
    for (const [cc, v] of this.voice.ccValues()) out.push([VOICE_CHANNEL, cc, v]);
    return out;
  }

  // syllable: what a voice note-on (channel 4) sings
  handleMidi(bytes, time, syllable) {
    const status = bytes[0] & 0xF0;
    if (status < 0x80 || status === 0xF0) return;
    const ch = bytes[0] & 0x0F;
    const t = Math.max(time ?? 0, this.ctx.currentTime);
    if (ch === VOICE_CHANNEL) {
      for (const fn of this.listeners) fn(bytes, t);
      this.voice.handleMidi(bytes, t, syllable);
      return;
    }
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
    this.voice.pollDisplay();
  }

  allOff() { for (const s of this.synths) s.allOff(); this.voice.allOff(); }

  // Analysers on each source's own signal: [synth 1, synth 2, synth 3, drums, voice]
  async sourceAnalysers(fftSize = 1024) {
    if (this._srcAnalysers) return this._srcAnalysers;
    await this.ready;
    this._srcAnalysers = [1, 2, 3, 4, 5].map(i => {
      const a = this.ctx.createAnalyser();
      a.fftSize = fftSize;
      a.smoothingTimeConstant = 0.5;
      this.node.connect(a, i);
      return a;
    });
    return this._srcAnalysers;
  }

  // Resolves once the engine has received everything sent so far (offline rendering)
  async flushed() {
    await this.ready;
    const id = Math.random();
    const done = new Promise(resolve => this._pongs.set(id, resolve));
    this._send(['ping', id]);
    this._flush();
    return done;
  }

  // Master limiter on/off (stems are exported without it, at the same level)
  setLimiter(on) { this._send(['r', 0, RACK_IDS.limiter, on ? 1 : 0]); }

  // Stop: notes and hits already queued for time t or later won't start
  cancelFrom(t) { this._send(['cut', t]); }

  setTempo(bpm) {
    if (!(bpm > 0)) return;
    this.bpm = bpm;
    this._applyDelayTime();
  }

  setFx(name, value) {
    this.fx[name] = value;
    if (name === 'delayDiv') this._applyDelayTime();
    else if (name in RACK_IDS) this._send(['r', 0, RACK_IDS[name], encode(name, value)]);
  }

  setKit(name, value) {
    if (name in RACK_IDS) this._send(['r', 0, RACK_IDS[name], value]);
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
      voice: { ...this.voice.soundParams(), preset: this.voicePreset || '' },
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
    this.drums.setParams(s.kit);
    this.voice.applyParams(s.voice);
    this.voicePreset = s.voice.preset || '';
    for (const k of ['kitVolume', 'kitReverb', 'kitDelay']) this.setKit(k, s[k]);
    for (const [k, v] of Object.entries(s.fx)) this.setFx(k, v);
  }

  // ---- internals ---------------------------------------------------------

  _applyDelayTime() {
    const beats = DELAY_DIVS[this.fx.delayDiv] ?? 0.75;
    this._send(['r', 0, RACK_IDS.delayTime, Math.min(3.9, (60 / this.bpm) * beats)]);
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
