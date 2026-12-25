// Loads the C++ engine (WebAssembly) and wraps its flat C API.

// drum cell bits, in the engine's order (kick, snare, clap, closed hat, open hat, perc, crash)
const DRUM_BITS = { kick: 1, snare: 2, clap: 4, chh: 8, ohh: 16, perc: 32, crash: 64 };

export const EVENT_MIDI = 0;
export const EVENT_ENTER = 1;
export const EVENT_END = 2;

import { SCALES, scaleIndex } from './scales.js';
import { cycleSeq } from './hexgrid.js';

const MODE_INDEX = { random: 0, cycle: 1, fork: 2 };
const EVENT_INTS = 8; // tick, kind, a, b, c, d, e, f

export async function loadEngine(url = 'engine/hexseq.wasm') {
  // Always fetch the current build (some dev servers let the browser cache it)
  url += (url.includes('?') ? '&' : '?') + 'v=' + Date.now();
  let instance;
  try {
    ({ instance } = await WebAssembly.instantiateStreaming(fetch(url), {}));
  } catch {
    // Fallback for servers that don't send application/wasm
    const bytes = await (await fetch(url)).arrayBuffer();
    ({ instance } = await WebAssembly.instantiate(bytes, {}));
  }
  return new Engine(instance.exports);
}

export class Engine {
  constructor(ex) {
    this.ex = ex;
    ex.hs_init();
    this.ppq = ex.hs_ppq();
    this.version = ex.hs_version ? ex.hs_version() : 0;
    this.coordLimit = ex.hs_coord_limit();
    this.maxCells = ex.hs_max_cells();
    this.maxParams = ex.hs_max_params();
    if (ex.hs_num_scales() !== SCALES.length) console.warn('Scale tables in JS and C++ differ');
  }

  // Sends the whole grid. Cheap enough to call on every edit, also while playing
  // (cycle counters survive in the engine).
  sync(cells, settings) {
    const ex = this.ex;
    ex.hs_clear_grid();
    for (const c of cells) {
      let mask = 0;
      c.exits.forEach((on, d) => { if (on) mask |= 1 << d; });
      const pitchMode = c.hold ? 3 : c.rest ? 2 : (c.pitch === 'abs' ? 1 : 0);
      ex.hs_set_cell(c.q, c.r, pitchMode, pitchMode === 1 ? c.note : c.step,
        c.vel, c.gate, c.dur, MODE_INDEX[c.mode] ?? 1, mask, c.start ? 1 : 0);
      ex.hs_set_vel_step(c.q, c.r, c.velRel ? 1 : 0, c.velStep | 0);
      // duration: note value (ticks above), a time in ms, or ± ms from the previous step
      if (ex.hs_set_duration) ex.hs_set_duration(c.q, c.r, c.durMode === 'time' ? 1 : c.durMode === 'rel' ? 2 : 0,
        c.durMode === 'time' ? (c.durMs | 0) : c.durMode === 'rel' ? (c.durRel | 0) : 0);
      ex.hs_set_drums(c.q, c.r, (c.drums || []).reduce((m, id) => m | (DRUM_BITS[id] ?? 0), 0));
      ex.hs_set_scale(c.q, c.r, c.setScale ? 1 : 0, c.root, scaleIndex(c.scale));
      // start cells: lifetime of what starts there; other cells may set a new one for passing playheads
      ex.hs_set_lifetime(c.q, c.r, !c.start && c.setLife ? 1 : 0, c.start || c.setLife ? (c.life | 0) : 0);
      // a start cell as an emitter: a new playhead every emitEvery ticks, emitCount in all
      ex.hs_set_emit?.(c.q, c.r, c.start ? (c.emitEvery | 0) : 0, c.emitCount | 0);
      ex.hs_set_cell_channel(c.q, c.r, (c.channel || 1) - 1);
      c.weights.forEach((w, d) => ex.hs_set_weight(c.q, c.r, d, w));
      // cycle mode: order (3 bits per slot, 7 = unused) and repeats
      const seq = cycleSeq(c);
      let packed = 0;
      for (let k = 0; k < 6; k++) packed |= (k < seq.length ? seq[k] : 7) << (3 * k);
      ex.hs_set_cycle_order(c.q, c.r, packed);
      (c.repeats || []).forEach((n, d) => ex.hs_set_repeat(c.q, c.r, d, n | 0));
      for (const p of c.params.slice(0, this.maxParams)) {
        ex.hs_add_param(c.q, c.r, p.type === 'pb' ? 1 : 0, p.cc, p.value, p.ramp ? 1 : 0, p.rel ? 1 : 0);
      }
    }
    if (ex.hs_set_tempo && settings.bpm) ex.hs_set_tempo(settings.bpm);
    ex.hs_set_max_playheads(settings.maxPlayheads);
    ex.hs_set_merge(settings.merge ? 1 : 0);
    ex.hs_set_channel(0); // fallback; start cells set their own channel
    if (settings.drums) this.syncDrums(settings.drums);
  }

  syncDrums(d) {
    const ex = this.ex;
    ex.hs_drum_config(d.enabled ? 1 : 0, d.steps, this.ppq / 4, d.swing, d.channel - 1);
    const maxTracks = ex.hs_drum_max_tracks(), maxSteps = ex.hs_drum_max_steps();
    for (let t = 0; t < maxTracks; t++) {
      const tr = d.tracks[t];
      ex.hs_drum_track(t, tr ? tr.note : 0, tr ? tr.level : 0, tr ? (tr.mute ? 1 : 0) : 1);
      for (let s = 0; s < maxSteps; s++) ex.hs_drum_step(t, s, tr ? (tr.steps[s] | 0) : 0);
    }
  }

  drumsAudible() { return this.ex.hs_drums_audible() === 1; }

  start(seed) { this.ex.hs_start(seed >>> 0); }

  // [[channel 0-15, cc, value]]: what CCs start from at every start (others start at 0)
  setCCInit(list) {
    for (const [ch, cc] of this._ccInit || []) this.ex.hs_set_cc_init(ch, cc, 0);
    this._ccInit = list;
    for (const [ch, cc, v] of list) this.ex.hs_set_cc_init(ch, cc, v);
  }
  setTempo(bpm) { this.ex.hs_set_tempo?.(bpm); }
  render(toTick) { return this._read(this.ex.hs_render(toTick)); }
  stop(atTick) { return this._read(this.ex.hs_stop(atTick)); }
  activePlayheads() { return this.ex.hs_active_playheads(); }
  pending() { return this.ex.hs_pending(); }

  _read(count) {
    if (count === 0) return [];
    const view = new Int32Array(this.ex.memory.buffer, this.ex.hs_events(), count * EVENT_INTS);
    const out = new Array(count);
    for (let i = 0; i < count; i++) {
      const o = i * EVENT_INTS;
      out[i] = { tick: view[o], kind: view[o + 1], a: view[o + 2], b: view[o + 3], c: view[o + 4], d: view[o + 5], e: view[o + 6], f: view[o + 7] };
    }
    return out;
  }
}
