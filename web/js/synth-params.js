// Parameter descriptions shared by the synth engine (CC mapping) and the UI:
// ranges, scaling, display formats and grouping. Nothing here touches audio.

export const WAVES = ['sawtooth', 'square', 'triangle', 'sine'];
export const FILTER_TYPES = ['lowpass', 'highpass', 'bandpass'];
export const LFO_SHAPES = ['sine', 'triangle', 'square', 'sawtooth'];
export const DELAY_DIVS = { '1/16': 0.25, '1/8T': 1 / 3, '1/8': 0.5, '1/8.': 0.75, '1/4T': 2 / 3, '1/4': 1, '1/4.': 1.5, '1/2': 2 };

// ---- formatting helpers ------------------------------------------------------
export const ms = v => (v >= 1 ? `${v.toFixed(2)}s` : `${Math.round(v * 1000)}ms`);
export const hz = v => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);
export const pct = v => `${Math.round(v * 100)}%`;
export const num = d => v => (+v).toFixed(d);
export const cents = v => `${Math.round(v)}c`;
export const semis = v => (v > 0 ? `+${v}` : `${v}`) + 'st';
export const panFmt = v => (Math.abs(v) < 0.02 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`);
const times = v => `×${(+v).toFixed(2)}`;
const signedPct = v => (Math.abs(v) < 0.005 ? '0' : (v > 0 ? '+' : '−') + Math.round(Math.abs(v) * 100));

// A control: [key, label, min, max, step, format, scale] or
// [key, label, 'select', options] or [key, label, 'check'].
export const SYNTH_SECTIONS = [
  { title: 'Oscillators', items: [
    ['wave', 'Osc 1', 'select', WAVES],
    ['wave2', 'Osc 2', 'select', WAVES],
    ['osc2Semi', 'Osc 2 pitch', -24, 24, 1, semis],
    ['detune', 'Detune', 0, 50, 0.5, cents],
    ['oscMix', 'Osc 1 ↔ 2', 0, 1, 0.01, v => (v < 0.5 ? `1 · ${pct(v * 2)}` : v > 0.5 ? `${pct((1 - v) * 2)} · 2` : 'both')],
    ['oscLevel', 'Osc level', 0, 1, 0.01, pct],
    ['subLevel', 'Sub −1 oct', 0, 1, 0.01, pct],
    ['noiseLevel', 'Noise', 0, 1, 0.01, pct],
  ] },
  { title: 'Filter', items: [
    ['filterType', 'Type', 'select', FILTER_TYPES],
    ['cutoff', 'Cutoff', 40, 16000, 0, hz, 'log'],
    ['resonance', 'Resonance', 0.1, 20, 0.1, num(1)],
    ['envAmount', 'Env amount', 1, 10, 0.1, v => `×${(+v).toFixed(1)}`],
    ['keyTrack', 'Key track', 0, 1, 0.01, pct],
    ['velToFilter', 'Velocity', 0, 1, 0.01, pct],
  ] },
  { title: 'Filter envelope', items: [
    ['fAttack', 'Attack', 0.001, 4, 0, ms, 'log'],
    ['fDecay', 'Decay', 0.01, 4, 0, ms, 'log'],
    ['fSustain', 'Sustain', 0, 1, 0.01, pct],
    ['fRelease', 'Release', 0.01, 5, 0, ms, 'log'],
  ] },
  { title: 'Amp envelope', items: [
    ['attack', 'Attack', 0.001, 4, 0, ms, 'log'],
    ['decay', 'Decay', 0.01, 4, 0, ms, 'log'],
    ['sustain', 'Sustain', 0, 1, 0.01, pct],
    ['release', 'Release', 0.01, 5, 0, ms, 'log'],
    ['velToAmp', 'Velocity', 0, 1, 0.01, pct],
  ] },
  { title: 'LFO', items: [
    ['lfoShape', 'Shape', 'select', LFO_SHAPES],
    ['vibratoRate', 'Rate', 0.05, 20, 0, v => `${(+v).toFixed(2)}Hz`, 'log'],
    ['lfoPitch', 'Vibrato', 0, 100, 1, cents],
    ['vibratoDepth', 'Mod wheel vib.', 0, 200, 1, cents],
    ['lfoFilter', 'Filter', 0, 4800, 10, cents],
    ['lfoAmp', 'Tremolo', 0, 1, 0.01, pct],
  ] },
  { title: 'Voice', items: [
    ['glide', 'Glide', 0, 1, 0.005, v => (v <= 0 ? 'off' : ms(v))],
    ['drive', 'Drive', 0, 1, 0.01, pct],
    ['bendRange', 'Bend range', 1, 12, 1, v => `±${v}st`],
  ] },
  { title: 'Output', items: [
    ['level', 'Level', 0, 1.5, 0.01, pct],
    ['pan', 'Pan', -1, 1, 0.01, panFmt],
    ['reverbSend', 'Reverb send', 0, 1, 0.01, pct],
    ['delaySend', 'Delay send', 0, 1, 0.01, pct],
  ] },
];

export const FX_SECTIONS = [
  { title: 'Reverb', items: [
    ['reverbSize', 'Size', 0.3, 8, 0.1, v => `${(+v).toFixed(1)}s`],
    ['reverbDamp', 'Damping', 500, 16000, 0, hz, 'log'],
    ['reverbReturn', 'Return', 0, 1.5, 0.01, pct],
  ] },
  { title: 'Delay', items: [
    ['delayDiv', 'Time', 'select', Object.keys(DELAY_DIVS)],
    ['delayFeedback', 'Feedback', 0, 0.9, 0.01, pct],
    ['delayTone', 'Tone', 500, 12000, 0, hz, 'log'],
    ['delayReturn', 'Return', 0, 1.5, 0.01, pct],
    ['pingPong', 'Ping-pong', 'check'],
  ] },
  { title: 'Master', items: [
    ['masterVolume', 'Volume', 0, 1.5, 0.01, pct],
  ] },
];

export const KIT_ITEMS = [
  ['kitVolume', 'Kit volume', 0, 1.5, 0.01, pct],
  ['kitReverb', 'Reverb send', 0, 1, 0.01, pct],
  ['kitDelay', 'Delay send', 0, 1, 0.01, pct],
];

// ---- drum sounds -----------------------------------------------------------------
// Every drum has level, pitch, decay, tone and pan; some have one or two more.
// The defaults reproduce the original kit.
const DRUM_COMMON = [
  ['level', 'Level', 0, 1.5, 0.01, pct],
  ['pitch', 'Pitch', -24, 24, 0.5, v => semis(+(+v).toFixed(1))],
  ['decay', 'Decay', 0.25, 4, 0, times, 'log'],
  ['tone', 'Tone', -1, 1, 0.01, signedPct],
  ['pan', 'Pan', -1, 1, 0.01, panFmt],
];
const DRUM_EXTRA = {
  kick: [['punch', 'Punch', 0, 1, 0.01, pct], ['click', 'Click', 0, 1, 0.01, pct], ['drive', 'Drive', 0, 1, 0.01, pct]],
  snare: [['body', 'Body', 0, 1, 0.01, pct], ['snappy', 'Snappy', 0, 1, 0.01, pct]],
  clap: [['spread', 'Spread', 2, 30, 0.5, v => `${(+v).toFixed(1)}ms`]],
  chh: [],
  ohh: [],
  perc: [['click', 'Click', 0, 1, 0.01, pct]],
  crash: [],
};
export const DRUM_SPECS = Object.fromEntries(Object.entries(DRUM_EXTRA).map(([id, extra]) => [id, [...DRUM_COMMON, ...extra]]));

const DRUM_BASE = { level: 1, pitch: 0, decay: 1, tone: 0, pan: 0 };
export const DRUM_DEFAULTS = {
  kick: { ...DRUM_BASE, punch: 0.5, click: 0.35, drive: 0 },
  snare: { ...DRUM_BASE, body: 0.45, snappy: 0.55 },
  clap: { ...DRUM_BASE, spread: 11 },
  chh: { ...DRUM_BASE },
  ohh: { ...DRUM_BASE },
  perc: { ...DRUM_BASE, click: 0.2 },
  crash: { ...DRUM_BASE },
};

export function normalizeKitParams(k) {
  const out = {};
  for (const [id, def] of Object.entries(DRUM_DEFAULTS)) {
    out[id] = { ...def };
    const src = k?.[id];
    if (src) for (const key of Object.keys(def)) if (typeof src[key] === 'number' && isFinite(src[key])) out[id][key] = src[key];
  }
  return out;
}

// ---- CC mapping ----------------------------------------------------------------------
const SYNTH_SPEC = new Map(SYNTH_SECTIONS.flatMap(s => s.items.map(i => [i[0], i])));

// Synth parameters a CC can be mapped to, grouped like the Sound card: [{ title, items: [[key, label]] }]
export const MAPPABLE = SYNTH_SECTIONS.map(s => ({ title: s.title, items: s.items.map(i => [i[0], i[1]]) }));
export const isMappable = key => SYNTH_SPEC.has(key);

// A CC value (0..127) as a value of a synth parameter: across the control's
// whole range (log controls logarithmically), or through the options of a menu.
export function ccToParam(key, value) {
  const spec = SYNTH_SPEC.get(key);
  if (!spec) return undefined;
  const x = Math.max(0, Math.min(127, value)) / 127;
  const [, , a, b, step, , scale] = spec;
  if (a === 'select') return b[Math.min(b.length - 1, Math.floor(x * b.length))];
  if (a === 'check') return x >= 0.5;
  let v = scale === 'log' ? a * Math.pow(b / a, x) : a + x * (b - a);
  if (step > 0) v = Math.round(v / step) * step;
  return scale === 'log' ? +v.toPrecision(3) : +v.toFixed(4);
}

// The CCs the synths already answer to without a mapping (a mapping takes over).
export const BUILTIN_CCS = { 1: 'mod wheel (vibrato)', 7: 'volume', 64: 'sustain', 74: 'brightness' };

// ---- drum parameters as CCs on channel 10 ----------------------------------------------
// Drum cells change drum sounds by sending CCs on channel 10, so the same pattern
// also drives an external drum machine. Each drum has a block of 8 CCs from 20:
// kick 20-27, snare 28-35, clap 36-43, closed hat 44-51, open hat 52-59,
// perc 60-67, crash 68-75, in the order of its controls (level, pitch, decay,
// tone, pan, then the drum's own ones).
export const DRUM_IDS = ['kick', 'snare', 'clap', 'chh', 'ohh', 'perc', 'crash'];
export const DRUM_NAMES = { kick: 'Kick', snare: 'Snare', clap: 'Clap', chh: 'Closed hat', ohh: 'Open hat', perc: 'Perc', crash: 'Crash' };
const DRUM_CC_BASE = 20;
export const drumParamCC = (id, key) => {
  const d = DRUM_IDS.indexOf(id), k = DRUM_SPECS[id]?.findIndex(s => s[0] === key) ?? -1;
  return d < 0 || k < 0 ? -1 : DRUM_CC_BASE + d * 8 + k;
};
export function drumParamForCC(cc) {
  const i = cc - DRUM_CC_BASE;
  if (i < 0 || i >= DRUM_IDS.length * 8) return null;
  const id = DRUM_IDS[Math.floor(i / 8)], spec = DRUM_SPECS[id][i % 8];
  return spec ? { id, key: spec[0], spec } : null;
}

// numeric control spec: CC value 0..127 <-> parameter value
export function specFromCC(spec, value) {
  const x = Math.max(0, Math.min(127, value)) / 127;
  const [, , a, b, step, , scale] = spec;
  let v = scale === 'log' ? a * Math.pow(b / a, x) : a + x * (b - a);
  if (step > 0) v = Math.round(v / step) * step;
  return scale === 'log' ? +v.toPrecision(3) : +v.toFixed(4);
}
export function specToCC(spec, v) {
  const [, , a, b, , , scale] = spec;
  const x = scale === 'log' ? Math.log(Math.max(a, v) / a) / Math.log(b / a) : (v - a) / (b - a);
  return Math.max(0, Math.min(127, Math.round(x * 127)));
}

// Every drum parameter: [{ cc, id, key, label }] grouped by drum, for menus
export const DRUM_PARAM_LIST = DRUM_IDS.map(id => ({
  id, title: DRUM_NAMES[id],
  items: DRUM_SPECS[id].map(s => ({ cc: drumParamCC(id, s[0]), key: s[0], label: s[1] })),
}));

// synth parameter value -> CC value (inverse of ccToParam), for the engine's start values
export function paramToCC(key, v) {
  const spec = SYNTH_SPEC.get(key);
  if (!spec) return 0;
  const [, , a, b] = spec;
  if (a === 'select') return Math.min(127, Math.round(((Math.max(0, b.indexOf(v)) + 0.5) / b.length) * 127));
  if (a === 'check') return v ? 127 : 0;
  return specToCC(spec, v);
}

// ---- the singing voice (channel 4) ------------------------------------------------------
// In the order of the C++ enum VoiceParam (synth/include/hexseq/voice.h).
const humanFmt = v => (v <= 0.02 ? 'robot' : v >= 0.98 ? 'human' : `${Math.round(v * 100)}% human`);
const genderFmt = v => (v <= 0.02 ? 'male' : v >= 0.98 ? 'female' : `${Math.round(v * 100)}% female`);
export const VOICE_SECTIONS = [
  { title: 'Character', items: [
    ['human', 'Robot ↔ human', 0, 1, 0.01, humanFmt],
    ['gender', 'Male ↔ female', 0, 1, 0.01, genderFmt],
    ['breath', 'Breath', 0, 1, 0.01, pct],
    ['brightness', 'Brightness', 0, 1, 0.01, pct],
  ] },
  { title: 'Consonants', items: [
    ['consonants', 'Hard (p t k s, hiss)', 0, 2, 0.01, pct],
    ['softCons', 'Soft (b d g, hum)', 0, 2, 0.01, pct],
    ['hardTransient', 'Hard transient', 0, 2, 0.01, pct],
    ['softTransient', 'Soft transient', 0, 2, 0.01, pct],
    ['hiss', 'Hiss tone', 0, 1, 0.01, v => (v < 0.3 ? `dark ${pct(v)}` : v > 0.75 ? `bright ${pct(v)}` : pct(v))],
    ['consLength', 'Length', 0.5, 2, 0.01, v => `×${(+v).toFixed(2)}`],
  ] },
  { title: 'Choir & vibrato', items: [
    ['choir', 'Choir voices', 1, 4, 1, v => (v <= 1 ? 'solo' : `${v} voices`)],
    ['detune', 'Choir detune', 0, 40, 0.5, cents],
    ['vibratoDepth', 'Vibrato', 0, 100, 1, cents],
    ['vibratoRate', 'Vibrato rate', 1, 9, 0.1, v => `${(+v).toFixed(1)}Hz`],
  ] },
  { title: 'Notes', items: [
    ['attack', 'Attack', 0.002, 1, 0, ms, 'log'],
    ['release', 'Release', 0.01, 3, 0, ms, 'log'],
    ['glide', 'Glide', 0, 0.5, 0.005, v => (v <= 0 ? 'off' : ms(v))],
    ['legato', 'Legato at 100% gate', 'check'],
    ['octave', 'Octave', -2, 2, 1, v => (Math.round(v) === 0 ? '0' : `${v > 0 ? '+' : '−'}${Math.abs(Math.round(v))}`)],
  ] },
  { title: 'Output', items: [
    ['level', 'Level', 0, 2, 0.01, pct],
    ['pan', 'Pan', -1, 1, 0.01, panFmt],
    ['reverbSend', 'Reverb send', 0, 1, 0.01, pct],
    ['delaySend', 'Delay send', 0, 1, 0.01, pct],
  ] },
  { title: 'Timing', items: [
    ['autoLead', 'Vowel on the beat', 'check'],
    ['lead', 'Lead', -50, 150, 1, v => (Math.round(v) === 0 ? '0' : `${v > 0 ? '+' : '−'}${Math.abs(Math.round(v))}ms`)],
  ] },
];
export const VOICE_DEFAULTS = {
  human: 0.75, gender: 0, breath: 0.15, vibratoDepth: 25, vibratoRate: 5.2, choir: 1, detune: 12,
  attack: 0.03, release: 0.25, glide: 0, consonants: 1, brightness: 0.7,
  level: 1, pan: 0, reverbSend: 0.15, delaySend: 0, legato: 1, maxVoices: 6,
  // timing, used by the JS side only (after maxVoices: not engine parameters)
  autoLead: 1, lead: 0,
  // consonants (engine ids 18-22; CC 36-40)
  softCons: 1, hardTransient: 1, softTransient: 1, hiss: 0.55, consLength: 1,
  octave: 0,   // JS side: the voice sings this many octaves up or down
};
// settings the main thread uses itself (not engine parameters, no CC)
export const VOICE_JS_ONLY = new Set(['autoLead', 'lead', 'octave']);
// engine ids (enum VoiceParam): the order of VOICE_DEFAULTS without the JS-only timing keys
export const VOICE_ENGINE_IDS = Object.fromEntries(
  Object.keys(VOICE_DEFAULTS).filter(k => !VOICE_JS_ONLY.has(k)).map((k, i) => [k, i]));
export const VOICE_KEYS = Object.keys(VOICE_DEFAULTS);           // engine ids, in order
export const VOICE_SOUND_KEYS = VOICE_KEYS.filter(k => k !== 'maxVoices');
const VOICE_SPEC = new Map(VOICE_SECTIONS.flatMap(s => s.items.map(i => [i[0], i])));
export const VOICE_PRESETS = [
  { name: 'Singer', params: {} },
  { name: 'Soprano', params: { gender: 1, breath: 0.2, vibratoDepth: 35, brightness: 0.8 } },
  { name: 'Choir', params: { human: 0.9, choir: 4, detune: 14, breath: 0.25, vibratoDepth: 20, attack: 0.12, release: 0.6, reverbSend: 0.4 } },
  { name: 'Robot', params: { human: 0, breath: 0, vibratoDepth: 0, brightness: 0.9, attack: 0.005, release: 0.08 } },
  { name: 'Kraftwerk', params: { human: 0.1, breath: 0.05, vibratoDepth: 0, choir: 2, detune: 6, glide: 0.06, delaySend: 0.25 } },
  { name: 'Speak & Spell', params: { human: 0.2, gender: 0.5, breath: 0, vibratoDepth: 0, brightness: 1, consonants: 1.5, attack: 0.003, release: 0.03, reverbSend: 0 } },
  { name: 'Whisper', params: { human: 1, breath: 1, gender: 0.6, vibratoDepth: 0, consonants: 1.3 } },
];
export function normalizeVoiceParams(v) {
  const out = { ...VOICE_DEFAULTS };
  if (v) for (const k of VOICE_KEYS) {
    if (typeof v[k] === 'boolean') out[k] = v[k] ? 1 : 0;
    else if (typeof v[k] === 'number' && isFinite(v[k])) out[k] = v[k];
  }
  return out;
}

// Voice cells change the voice by sending CCs on channel 4, like drum cells:
// CC 20 + the parameter's place among the sliders (robot↔human 20, male↔female 21...).
const VOICE_CC_BASE = 20;
const VOICE_CC_KEYS = VOICE_SOUND_KEYS.filter(k => typeof VOICE_SPEC.get(k)?.[2] === 'number' && !VOICE_JS_ONLY.has(k));
export const voiceParamCC = key => {
  const i = VOICE_CC_KEYS.indexOf(key);
  return i < 0 ? -1 : VOICE_CC_BASE + i;
};
export function voiceParamForCC(cc) {
  const key = VOICE_CC_KEYS[cc - VOICE_CC_BASE];
  return key ? { key, spec: VOICE_SPEC.get(key) } : null;
}
export const VOICE_PARAM_LIST = VOICE_SECTIONS.map(s => ({
  title: s.title, items: s.items.filter(i => voiceParamCC(i[0]) >= 0).map(i => ({ cc: voiceParamCC(i[0]), key: i[0], label: i[1] })),
}));
