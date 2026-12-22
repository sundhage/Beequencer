// The drum kit's settings on the main thread. The sound itself is made by the
// C++ engine (synth/src/dsp.cpp) in the AudioWorklet; this keeps the parameter
// values (for the UI and saving) and sends changes and hits to it.
// Played by MIDI notes on the GM drum map (channel 10). Every drum has level,
// pitch, decay, tone and pan, plus a few drum-specific settings.

import { normalizeKitParams, drumParamForCC, specFromCC, drumParamCC, specToCC, DRUM_SPECS, DRUM_IDS } from './synth-params.js';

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

// GM notes -> voice (the C++ engine uses the same map)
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

// slot of a drum parameter in the engine: its index in DRUM_SPECS[id]
const slotOf = (id, key) => DRUM_SPECS[id].findIndex(s => s[0] === key);

export class DrumKit {
  // send(event): see web/js/dsp-worklet.js
  constructor(send, channel = 9) {
    this.send = send;
    this.channel = channel;
    this.params = normalizeKitParams(null);
    this.paramsMoved = false;
  }

  setVoiceParam(id, key, value, t = 0) {
    const p = this.params[id];
    if (!p || !(key in p)) return;
    p[key] = value;
    this.send(['d', t, DRUM_IDS.indexOf(id), slotOf(id, key), value]);
  }

  setParams(kit) {
    const k = normalizeKitParams(kit);
    for (const [id, p] of Object.entries(k)) for (const [key, v] of Object.entries(p)) this.setVoiceParam(id, key, v);
  }

  getParams() { return JSON.parse(JSON.stringify(this.params)); }

  // A CC on channel 10 sets one drum parameter (see drumParamForCC), at the
  // CC's own time, so a hit at the same moment already uses it.
  controlChange(cc, value, t) {
    const m = drumParamForCC(cc);
    if (!m) return false;
    this.setVoiceParam(m.id, m.key, specFromCC(m.spec, value), t);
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

  // Returns the voice id that was played.
  noteOn(note, velocity, t) {
    this.send(['m', t, 0x90 | this.channel, note, velocity]);
    return voiceForNote(note);
  }
}
