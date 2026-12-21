import { loadEngine, EVENT_MIDI, EVENT_ENTER, EVENT_END } from './engine.js';
import { SynthRack, defaultRackSettings, normalizeRackSettings, RACK_SIZE } from './synth.js';
import { mountSynthUI, SYNTH_COLORS } from './synth-ui.js';
import { DRUM_IDS, DRUM_NAMES, DRUM_PARAM_LIST, DRUM_DEFAULTS, drumParamForCC, drumParamCC, specFromCC, specToCC } from './synth-params.js';
import * as H from './hexgrid.js';
import { BEATS, beatSteps } from './beats.js';
import { makeShareLink, readSharedPattern, clearShareFragment } from './share.js';
import { SCALES, scaleById, noteFromDegree } from './scales.js';

// ---------------------------------------------------------------------------
// Constants

// The grid is practically endless (engine: sparse table). The area you can see
// and pan around is the content's hex-shaped bounds plus a margin, so it grows
// when you build near the edge.
const COORD_LIMIT = 30000;     // engine coordinate limit (|q|, |r|, |s|)
const MAX_CELLS = 4096;        // engine cell cap
const AREA_MARGIN = 4;         // empty cells around the content
const AREA_MIN_RADIUS = 5;     // smallest area (also the empty grid)
const MAX_ZOOM = 3;
const DRAW_EMPTY_LIMIT = 6000;  // most empty hexes drawn at once (only the visible part of the area)
const HEX = 42;           // hex size in SVG units (centre to corner); text stays the same size, so this sets the room around it
const LOOKAHEAD = 0.12;   // seconds rendered ahead
const TICK_MS = 25;       // scheduler interval
const STORAGE_KEY = 'hexseq.pattern.v1';

// Play view: phones get a listen-only view (big Play button, the honeycomb
// with its playheads, the drum lights; no editing). ?play forces it, ?edit
// turns it off. In this view nothing is written to the phone's storage.
const urlParams = new URLSearchParams(location.search);
const PLAY_MODE = !urlParams.has('edit') && (urlParams.has('play') ||
  (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600));
if (PLAY_MODE) document.body.classList.add('playmode');

const DURATIONS = [
  ['1/32', 120], ['1/16T', 160], ['1/16', 240], ['1/8T', 320], ['1/16.', 360],
  ['1/8', 480], ['1/4T', 640], ['1/8.', 720], ['1/4', 960], ['1/4.', 1440],
  ['1/2', 1920], ['1 bar', 3840],
];
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const DIR_ARROWS = ['→', '↗', '↖', '←', '↙', '↘'];
const DRUM_COLOR = '#ff8a5c';
const DRUM_CH = 10; // the drum channel, as shown (MIDI channel index 9)
// colour of a channel (1..16 as shown): the synths' colours, coral for drums
const chColor = ch => (ch === DRUM_CH ? DRUM_COLOR : SYNTH_COLORS[(ch - 1) % SYNTH_COLORS.length]);
// the same, fully saturated, for the rings around cells
const EDGE_COLORS = ['#ffd000', '#00f0d8', '#ff3fa4'];
const edgeColor = ch => (ch === DRUM_CH ? '#ff5a1f' : EDGE_COLORS[(ch - 1) % EDGE_COLORS.length]);
const DRUM_SHORT = { kick: 'K', snare: 'S', clap: 'Cl', chh: 'HH', ohh: 'OH', perc: 'P', crash: 'Cr' };
const PH_COLORS = ['#ffcc33', '#4fd1c5', '#f687b3', '#90cdf4', '#f6ad55', '#b794f4', '#68d391', '#fc8181'];

const noteName = n => NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 1); // 60 = C4
const fmtStep = n => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const keyLabel = c => `${NOTE_NAMES[c.root % 12]}${c.start ? Math.floor(c.root / 12) - 1 : ''} ${scaleById(c.scale).short}`;

// What a cell shows as its pitch: a step for relative cells, a note name for
// static ones, a dot for rests.
const pitchLabel = c => (c.hold ? '⌒' : c.rest ? '·' : c.pitch === 'abs' ? noteName(c.note) : fmtStep(c.step));

// The note a cell would play on its own, for previews. Relative cells depend on
// the path that leads to them, so only start cells and static notes have one.
function nominalNote(c) {
  if (c.rest || c.hold) return null;
  if (c.pitch === 'abs') return c.note;
  if (c.start) return Math.min(127, Math.max(0, noteFromDegree(c.root, c.scale, c.step)));
  return null;
}
const durLabel = t => (DURATIONS.find(d => d[1] === t) || [t + 't'])[0];
const key = (q, r) => `${q},${r}`;
const $ = id => document.getElementById(id);

// ---------------------------------------------------------------------------
// State

const state = {
  cells: new Map(),
  selected: null,        // key of the primary (edited) cell
  selection: new Set(),  // keys of all selected cells (includes primary)
  bpm: 120, seed: 1234, randomizeSeed: false,
  maxPlayheads: 8, merge: true, channel: 1, output: 'internal',
  drums: null,           // set by defaultDrums() / loaded patterns
  synthSettings: defaultRackSettings(), // Synth 1-3 sounds + presets, drum sends, effects; saved with the pattern
  view: null,            // { cx, cy, zoom } of the grid, saved with the pattern
};

// ---- drum pattern defaults --------------------------------------------------
const DRUM_STEP_SLOTS = 32;
function drumTrack(name, note, level, fn = () => 0) {
  return { name, note, level, mute: false, steps: Array.from({ length: DRUM_STEP_SLOTS }, (_, i) => fn(i % 16)) };
}
function defaultDrums() {
  // A plain house beat: four on the floor, clap on 2 and 4, open hats on the
  // offbeats, closed hats in between, a bit of syncopated perc.
  return {
    enabled: true, steps: 16, swing: 0, channel: 10,
    tracks: [
      drumTrack('Kick', 36, 127, i => (i % 4 === 0 ? 110 : 0)),
      drumTrack('Snare', 38, 110),
      drumTrack('Clap', 39, 115, i => (i === 4 || i === 12 ? 110 : 0)),
      drumTrack('Closed hat', 42, 80, i => (i % 2 === 1 ? 90 : 0)),
      drumTrack('Open hat', 46, 95, i => (i % 4 === 2 ? 100 : 0)),
      drumTrack('Perc', 37, 85, i => (i === 7 || i === 10 ? 95 : 0)),
      drumTrack('Crash', 49, 90),
    ],
  };
}
state.drums = defaultDrums();

let engine = null;
let audioCtx = null, rack = null, synthUI = null;
let midiAccess = null;

const transport = {
  playing: false, timer: 0,
  anchorTick: 0, anchorTime: 0, renderedTick: 0,
  audioOffset: 0, lastEventTime: 0,
};

const visQueue = [];           // {t, type, id, q, r}
const playheads = new Map();   // id -> {q, r}
let playheadsDirty = true;

function newCell(q, r, tmpl) {
  return {
    q, r,
    pitch: 'rel',                 // 'rel' = scale steps from previous note, 'abs' = static note
    step: tmpl?.pitch === 'rel' ? tmpl.step : 0,
    note: tmpl?.note ?? 60,       // static note
    rest: false,
    hold: false,                  // keep the previous note sounding (no note-off); params still apply
    root: tmpl?.root ?? 57,       // start cell: root MIDI note; key change: pitch class used
    scale: tmpl?.scale ?? 'minpenta',
    setScale: false,              // explicit key change on a non-start cell
    life: 0,                      // lifetime in steps (0 = unlimited): start cell, or other cell with setLife
    setLife: false,               // non-start cell: give the passing playhead a new lifetime
    channel: tmpl?.channel ?? 1,  // start cell: MIDI channel / synth 1-3
    vel: tmpl?.vel ?? 100, gate: tmpl?.gate ?? 80, dur: tmpl?.dur ?? 480,
    velRel: tmpl?.velRel ?? false, // velocity = previous note's velocity + velStep
    velStep: tmpl?.velStep ?? 0,
    mode: tmpl?.mode ?? 'cycle',
    exits: [false, false, false, false, false, false],
    weights: [1, 1, 1, 1, 1, 1],
    order: [],                    // cycle mode: exit order (directions), see H.cycleSeq
    repeats: [1, 1, 1, 1, 1, 1],  // cycle mode: times in a row per exit
    start: false,
    params: [],
    drums: [],                    // drum cell: drums hit by playheads on channel 10 (see DRUM_IDS)
  };
}

// ---------------------------------------------------------------------------
// Worlds: which channels reach each cell, following every exit from every start
// cell. Synth channels (1-3) share cells freely; drum cells (channel 10) are a
// world of their own. A cell reached from both is a conflict.

let reach = new Map(); // cell key -> Set of channels (1..3, 10)
function computeReach() {
  reach = new Map();
  for (const s of state.cells.values()) {
    if (!s.start) continue;
    const ch = s.channel || 1;
    const todo = [s];
    const seen = new Set();
    while (todo.length) {
      const c = todo.pop();
      const k = key(c.q, c.r);
      if (seen.has(k)) continue;
      seen.add(k);
      if (!reach.has(k)) reach.set(k, new Set());
      reach.get(k).add(ch);
      c.exits.forEach((on, d) => {
        if (!on) return;
        const [nq, nr] = H.neighbor(c.q, c.r, d);
        const n = state.cells.get(key(nq, nr));
        if (n && !seen.has(key(nq, nr))) todo.push(n);
      });
    }
  }
}
// 'synth' | 'drum' | 'both' | 'none'
function worldOf(c) {
  const set = reach.get(key(c.q, c.r));
  if (!set || !set.size) return 'none';
  const drum = set.has(DRUM_CH);
  return drum ? (set.size > 1 ? 'both' : 'drum') : 'synth';
}
const isDrumCell = c => worldOf(c) === 'drum';
const drumLabel = c => {
  const ds = DRUM_IDS.filter(id => c.drums?.includes(id));
  if (!ds.length) return '·';
  return ds.length > 3 ? `${ds.slice(0, 2).map(id => DRUM_SHORT[id]).join(' ')} +${ds.length - 2}` : ds.map(id => DRUM_SHORT[id]).join(' ');
};

// ---------------------------------------------------------------------------
// Persistence

function serialize() {
  return {
    format: 'hexseq', version: 3,
    bpm: state.bpm, seed: state.seed, randomizeSeed: state.randomizeSeed,
    maxPlayheads: state.maxPlayheads, merge: state.merge,
    cells: [...state.cells.values()].map(c => structuredClone(c)),
    drums: structuredClone(state.drums),
    synths: structuredClone(state.synthSettings),
    view: state.view ? { ...state.view, hex: HEX } : null,
  };
}

function deserialize(data) {
  if (!data || data.format !== 'hexseq') throw new Error('Not a HexSeq pattern');
  for (const k of ['bpm', 'seed', 'randomizeSeed', 'maxPlayheads', 'merge'])
    if (data[k] !== undefined) state[k] = data[k];
  state.cells.clear();
  for (const c of data.cells || []) {
    if (!H.inRadius(c.q, c.r, COORD_LIMIT)) continue;
    // Patterns from before relative pitch had absolute notes only
    // Patterns from before per-cell channels had one global channel
    const oldChannel = data.channel >= 1 && data.channel <= RACK_SIZE ? data.channel : 1;
    const cell = Object.assign(newCell(c.q, c.r), c.pitch ? {} : { pitch: 'abs' }, { channel: oldChannel }, c);
    state.cells.set(key(c.q, c.r), cell);
  }
  state.drums = loadDrums(data.drums);
  // older patterns lack newer synth features; they get neutral values so they sound the same
  if (data.synths) state.synthSettings = normalizeRackSettings(data.synths);
  state.view = data.view && Number.isFinite(data.view.zoom) ? { ...data.view } : null;
  if (state.view && (state.view.hex ?? 34) !== HEX) { // saved with another hex size: keep the same framing
    const k = HEX / (state.view.hex ?? 34);
    state.view = { cx: state.view.cx * k, cy: state.view.cy * k, zoom: state.view.zoom / k };
  }
  clearSelection();
  applySynthSettings();
}

// Pushes state.synthSettings to the running synths and the Synth tab.
function applySynthSettings() {
  if (rack) { rack.applySettings(state.synthSettings); rack.setTempo(state.bpm); synthUI?.refresh(); }
  syncSynthTabLabels();
}

// Patterns from before the drum sequencer get the default beat.
function loadDrums(d) {
  const def = defaultDrums();
  if (!d || !Array.isArray(d.tracks)) return def;
  const out = Object.assign(def, d, { tracks: [] });
  for (const t of d.tracks.slice(0, 8)) {
    const steps = Array.from({ length: DRUM_STEP_SLOTS }, (_, i) => t.steps?.[i] | 0);
    out.tracks.push(Object.assign(drumTrack(t.name ?? 'Drum', t.note ?? 37, t.level ?? 100), t, { steps }));
  }
  return out;
}

function saveLocal() {
  if (PLAY_MODE) return;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(serialize())); } catch { /* storage unavailable */ }
}

function loadLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) { deserialize(JSON.parse(raw)); return true; }
  } catch { /* ignore */ }
  return false;
}

function loadDemo() {
  // A3 minor pentatonic on Synth 1. A loop around the centre whose steps add up to 0,
  // plus a cycling branch that jumps an octave (+5) and back, a mod-wheel
  // ramp, a pitch-bend cell and a rest.
  const spec = [
    // q, r, step, dur, exit targets [[q, r], ...], extra
    [0, 0, 0, 480, [[1, 0]], { start: true, root: 57, scale: 'minpenta', params: [{ type: 'cc', cc: 1, value: 0, ramp: false }] }],
    [1, 0, 1, 240, [[1, -1]]],
    [1, -1, 1, 240, [[0, -1]]],
    [0, -1, 1, 480, [[-1, 0]], { vel: 120 }],
    [-1, 0, 0, 240, [[-1, 1]], { rest: true }],
    [-1, 1, -1, 480, [[0, 1]], { params: [{ type: 'pb', cc: 0, value: 2731, ramp: false }] }],   // +2/3 of bend range
    [0, 1, -2, 480, [[0, 0], [1, 1]], { mode: 'cycle', params: [{ type: 'pb', cc: 0, value: 0, ramp: false }] }],
    [1, 1, 5, 1440, [[2, 0]], { gate: 95, vel: 90, params: [{ type: 'cc', cc: 1, value: 110, ramp: true }] }],
    [2, 0, -5, 480, [[1, 0]]],
    // a bass line on Synth 2: A2 and E3 in quarter notes
    [-3, 0, 0, 960, [[-2, 0]], { start: true, channel: 2, root: 45, scale: 'minpenta', gate: 60 }],
    [-2, 0, 3, 960, [[-3, 0]], { gate: 60 }],
  ];
  state.cells.clear();
  for (const [q, r, step, dur, targets, extra] of spec) {
    const c = newCell(q, r);
    c.step = step; c.dur = dur;
    for (const [tq, tr] of targets) c.exits[H.dirBetween(q, r, tq, tr)] = true;
    Object.assign(c, extra || {});
    state.cells.set(key(q, r), c);
  }
  clearSelection();
}

// ---------------------------------------------------------------------------
// Engine sync, undo & selection

function commit({ redrawPanel = true } = {}) {
  recordHistory();
  if (engine) engine.sync(state.cells.values(), state);
  renderGrid();
  updateViewBox();
  renderDrums();
  if (redrawPanel) renderPanel();
  saveLocal();
}

// Undo/redo works on snapshots of the cells and the drum pattern; commit() records one whenever
// the cells actually changed (selection changes are not recorded).
const undoStack = [], redoStack = [];
let lastSnapshot = null;
const snapshotCells = () => JSON.stringify({ cells: [...state.cells.values()], drums: state.drums });

function recordHistory() {
  const cur = snapshotCells();
  if (lastSnapshot !== null && cur !== lastSnapshot) {
    undoStack.push(lastSnapshot);
    if (undoStack.length > 200) undoStack.shift();
    redoStack.length = 0;
  }
  lastSnapshot = cur;
}

function restoreCells(json) {
  const snap = JSON.parse(json);
  state.cells.clear();
  for (const c of snap.cells) state.cells.set(key(c.q, c.r), c);
  state.drums = snap.drums;
  pruneSelection();
  lastSnapshot = json;
  if (engine) engine.sync(state.cells.values(), state);
  renderGrid();
  updateViewBox();
  renderDrums();
  syncDrumBar();
  renderPanel();
  saveLocal();
}

function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshotCells());
  restoreCells(undoStack.pop());
  setStatus(`Undo (${undoStack.length} left)`);
}

function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshotCells());
  restoreCells(redoStack.pop());
  setStatus('Redo');
}

function selectedCell() {
  return state.selected ? state.cells.get(state.selected) : null;
}

function selectedCells() {
  return [...state.selection].map(k => state.cells.get(k)).filter(Boolean);
}

function clearSelection() {
  state.selection = new Set();
  state.selected = null;
}

function selectOnly(k) {
  state.selection = new Set(k ? [k] : []);
  state.selected = k;
}

function selectAll() {
  state.selection = new Set(state.cells.keys());
  if (!state.selection.has(state.selected)) state.selected = state.selection.values().next().value ?? null;
  commit();
}

function pruneSelection() {
  for (const k of [...state.selection]) if (!state.cells.has(k)) state.selection.delete(k);
  if (!state.selection.has(state.selected)) state.selected = state.selection.values().next().value ?? null;
}

function onHexClick(q, r, { shift = false, ctrl = false } = {}) {
  if (!inArea(q, r)) { clearSelection(); commit(); return; }
  const k = key(q, r);
  const sel = selectedCell();
  const existing = state.cells.get(k);

  if (shift && sel && k !== state.selected) {
    const d = H.dirBetween(sel.q, sel.r, q, r);
    if (d >= 0) { sel.exits[d] = !sel.exits[d]; commit(); }
    return;
  }

  if (ctrl) {
    if (existing) {
      if (state.selection.has(k)) {
        state.selection.delete(k);
        if (state.selected === k) state.selected = state.selection.values().next().value ?? null;
      } else {
        state.selection.add(k);
        state.selected = k;
      }
      commit();
    }
    return;
  }

  if (existing) {
    selectOnly(k);
  } else {
    if (state.cells.size >= MAX_CELLS) { setStatus(`The grid is full (${MAX_CELLS} cells).`); return; }
    const cell = newCell(q, r, sel);
    cell.exits = [false, false, false, false, false, false];
    if (state.cells.size === 0) cell.start = true;
    if (sel && state.selection.size === 1) {
      const d = H.dirBetween(sel.q, sel.r, q, r);
      if (d >= 0) sel.exits[d] = true;
    }
    state.cells.set(k, cell);
    selectOnly(k);
    preview(cell);
  }
  commit();
}

function deleteSelection() {
  const doomed = selectedCells();
  if (!doomed.length) return;
  const doomedKeys = new Set(doomed.map(c => key(c.q, c.r)));
  for (const k of doomedKeys) state.cells.delete(k);
  // remove exits pointing at deleted cells
  for (const c of state.cells.values()) {
    c.exits.forEach((on, d) => {
      if (on && doomedKeys.has(key(...H.neighbor(c.q, c.r, d)))) c.exits[d] = false;
    });
  }
  clearSelection();
  commit();
}

// ---- moving, copying, pasting --------------------------------------------
// Exits are stored as directions, so a moved or copied group keeps its
// internal connections. Exits from other cells into the old spot stay put
// (shown dimmed) until something is placed there again.

// Can `cells` be placed at an offset? With `asCopy`, every occupied target is
// blocked; when moving, targets occupied by the moving cells themselves are fine.
function canPlace(cells, dq, dr, asCopy) {
  if (asCopy && state.cells.size + cells.length > MAX_CELLS) return false;
  for (const c of cells) {
    const q = c.q + dq, r = c.r + dr;
    if (!H.inRadius(q, r, COORD_LIMIT)) return false;
    const k = key(q, r);
    if (state.cells.has(k) && (asCopy || !state.selection.has(k))) return false;
  }
  return true;
}

// Places clones of `cells` at an offset and selects them. `primary` is the
// source cell whose clone becomes the edited cell.
function placeCells(cells, dq, dr, { removeOriginals = false, primary = null } = {}) {
  const clones = cells.map(c => Object.assign(structuredClone(c), { q: c.q + dq, r: c.r + dr }));
  if (removeOriginals) for (const c of cells) state.cells.delete(key(c.q, c.r));
  for (const c of clones) state.cells.set(key(c.q, c.r), c);
  state.selection = new Set(clones.map(c => key(c.q, c.r)));
  state.selected = primary ? key(primary.q + dq, primary.r + dr) : key(clones[0].q, clones[0].r);
}

let clipboard = null;   // { format, version, cells: [...] } positions relative to the anchor
let pasteState = null;  // { cells } while waiting for a click to place

function makeClip() {
  const cells = selectedCells();
  if (!cells.length) return null;
  const anchor = selectedCell() || cells[0];
  return {
    format: 'hexseq-clip', version: 1,
    cells: cells.map(c => Object.assign(structuredClone(c), { q: c.q - anchor.q, r: c.r - anchor.r })),
  };
}

function startPaste(clip) {
  if (!clip?.cells?.length) return;
  pasteState = { cells: clip.cells };
  setStatus(`Click to place ${clip.cells.length} cell${clip.cells.length > 1 ? 's' : ''} (Esc cancels)`);
  svg.classList.add('pasting');
  renderOverlay();
}

function finishPaste() {
  if (!pasteState || !hoverHex) return;
  const [q, r] = hoverHex;
  if (!canPlace(pasteState.cells, q, r, true)) {
    setStatus('Can\'t paste there: cells would overlap or leave the grid (Esc cancels)');
    return;
  }
  const anchor = pasteState.cells.find(c => c.q === 0 && c.r === 0) || pasteState.cells[0];
  placeCells(pasteState.cells, q, r, { primary: anchor });
  cancelPaste('Pasted');
  commit();
}

function cancelPaste(msg = 'Paste cancelled') {
  if (!pasteState) return;
  pasteState = null;
  svg.classList.remove('pasting');
  setStatus(msg);
  renderOverlay();
}

const editingText = () => {
  const t = document.activeElement?.tagName;
  return t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA';
};

// System clipboard events: work without a permission prompt and let you paste
// cells into another tab or keep them as text.
document.addEventListener('copy', e => {
  if (editingText()) return;
  const clip = makeClip();
  if (!clip) return;
  clipboard = clip;
  e.clipboardData.setData('text/plain', JSON.stringify(clip));
  e.preventDefault();
  setStatus(`Copied ${clip.cells.length} cell${clip.cells.length > 1 ? 's' : ''}`);
});
document.addEventListener('cut', e => {
  if (editingText()) return;
  const clip = makeClip();
  if (!clip) return;
  clipboard = clip;
  e.clipboardData.setData('text/plain', JSON.stringify(clip));
  e.preventDefault();
  deleteSelection();
  setStatus(`Cut ${clip.cells.length} cell${clip.cells.length > 1 ? 's' : ''}`);
});
document.addEventListener('paste', e => {
  if (editingText()) return;
  let clip = clipboard;
  try {
    const parsed = JSON.parse(e.clipboardData.getData('text/plain'));
    if (parsed?.format === 'hexseq-clip') clip = parsed;
  } catch { /* not ours: use the internal clipboard */ }
  if (!clip) return;
  e.preventDefault();
  startPaste(clip);
});

// ---------------------------------------------------------------------------
// Grid rendering (SVG)

const svg = $('grid');
const SVGNS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};


const defs = el('defs', {}, svg);
for (const m of ['random', 'cycle', 'fork']) {
  const marker = el('marker', { id: `arrow-${m}`, viewBox: '0 0 10 10', refX: 8, refY: 5,
    markerWidth: 3.4, markerHeight: 3.4, orient: 'auto-start-reverse' }, defs);
  el('path', { d: 'M0,0 L10,5 L0,10 z', class: `arrowhead ${m}` }, marker);
}
for (const [id, cls] of [['arrow-link', 'link'], ['arrow-link-remove', 'link remove'], ['arrow-ontint', 'ontint']]) {
  const marker = el('marker', { id, viewBox: '0 0 10 10', refX: 8, refY: 5,
    markerWidth: 3.5, markerHeight: 3.5, orient: 'auto-start-reverse' }, defs);
  el('path', { d: 'M0,0 L10,5 L0,10 z', class: `arrowhead ${cls}` }, marker);
}
const gEmpty = el('g', { class: 'empties' }, svg); // empty positions in view
const gHex = el('g', {}, svg);                     // cells
const gStart = el('g', { class: 'startglow' }, svg); // glowing outlines of start cells, above all cells
const gFlash = el('g', { class: 'flashes' }, svg);  // cells lighting up as playheads pass
const gArrows = el('g', { class: 'arrows' }, svg);
const gLabels = el('g', { class: 'labels' }, svg);
const gPlayheads = el('g', { class: 'playheads' }, svg);
const gOverlay = el('g', { class: 'overlay' }, svg);  // drag/paste ghosts, marquee

// ---- area & view -------------------------------------------------------------

let area = null; // { qmin, qmax, rmin, rmax, smin, smax, count, box: {x0, y0, x1, y1} }

// Hex-shaped bounds of the content (in cube coordinates) plus a margin, never
// smaller than AREA_MIN_RADIUS. Empty grid: that radius around the origin.
function computeArea() {
  const b = { qmin: Infinity, qmax: -Infinity, rmin: Infinity, rmax: -Infinity, smin: Infinity, smax: -Infinity };
  for (const c of state.cells.values()) {
    const s = -c.q - c.r;
    b.qmin = Math.min(b.qmin, c.q); b.qmax = Math.max(b.qmax, c.q);
    b.rmin = Math.min(b.rmin, c.r); b.rmax = Math.max(b.rmax, c.r);
    b.smin = Math.min(b.smin, s); b.smax = Math.max(b.smax, s);
  }
  if (!state.cells.size) {
    for (const a of ['q', 'r', 's']) { b[a + 'min'] = 0; b[a + 'max'] = 0; }
  }
  for (const a of ['q', 'r', 's']) {
    b[a + 'min'] -= AREA_MARGIN; b[a + 'max'] += AREA_MARGIN;
    const span = b[a + 'max'] - b[a + 'min'];
    if (span < 2 * AREA_MIN_RADIUS) {
      const grow = 2 * AREA_MIN_RADIUS - span;
      b[a + 'min'] -= Math.floor(grow / 2);
      b[a + 'max'] += Math.ceil(grow / 2);
    }
  }
  // pixel bounds + hex count
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, count = 0;
  for (let r = b.rmin; r <= b.rmax; r++) {
    const qlo = Math.max(b.qmin, -r - b.smax), qhi = Math.min(b.qmax, -r - b.smin);
    if (qlo > qhi) continue;
    count += qhi - qlo + 1;
    const p0 = H.hexToPixel(qlo, r, HEX), p1 = H.hexToPixel(qhi, r, HEX);
    x0 = Math.min(x0, p0.x); x1 = Math.max(x1, p1.x);
    y0 = Math.min(y0, p0.y); y1 = Math.max(y1, p0.y);
  }
  b.count = count;
  b.box = { x0: x0 - HEX, y0: y0 - HEX, x1: x1 + HEX, y1: y1 + HEX };
  return b;
}

function inArea(q, r) {
  const s = -q - r;
  return area && q >= area.qmin && q <= area.qmax && r >= area.rmin && r <= area.rmax && s >= area.smin && s <= area.smax;
}


// state.view = { cx, cy, zoom }: centre in grid pixels, zoom 1 = 1 grid px per screen px
const svgSize = () => ({ w: svg.clientWidth || 1, h: svg.clientHeight || 1 });

function minZoom() {
  const { w, h } = svgSize();
  const bw = area.box.x1 - area.box.x0, bh = area.box.y1 - area.box.y0;
  return Math.min(MAX_ZOOM, Math.min(w / bw, h / bh));
}

function clampView() {
  const v = state.view;
  v.zoom = Math.min(MAX_ZOOM, Math.max(minZoom(), v.zoom));
  const { w, h } = svgSize();
  const hw = w / v.zoom / 2, hh = h / v.zoom / 2;
  const { x0, y0, x1, y1 } = area.box;
  v.cx = (x1 - x0) <= 2 * hw ? (x0 + x1) / 2 : Math.min(x1 - hw, Math.max(x0 + hw, v.cx));
  v.cy = (y1 - y0) <= 2 * hh ? (y0 + y1) / 2 : Math.min(y1 - hh, Math.max(y0 + hh, v.cy));
}

function updateViewBox() {
  if (!area) return;
  if (!state.view) fitView({ save: false });
  clampView();
  const v = state.view, { w, h } = svgSize();
  const vw = w / v.zoom, vh = h / v.zoom;
  svg.setAttribute('viewBox', `${v.cx - vw / 2} ${v.cy - vh / 2} ${vw} ${vh}`);
  $('zoomInfo').textContent = `${Math.round(v.zoom * 100)}%`;
  scheduleEmpties();
  renderPlayheads();
}

// Empty positions are decoration only (clicks use coordinates), so just the
// part of the area that is on screen is drawn, redrawn as the view moves.
let emptiesPending = false;
function scheduleEmpties() {
  if (emptiesPending) return;
  emptiesPending = true;
  requestAnimationFrame(() => { emptiesPending = false; renderEmpties(); });
}
function renderEmpties() {
  gEmpty.replaceChildren();
  const vb = svg.viewBox.baseVal;
  if (!area || !vb || !vb.width) return;
  const rowH = HEX * 1.5, colW = HEX * Math.sqrt(3);
  const r0 = Math.max(area.rmin, Math.floor(vb.y / rowH) - 1);
  const r1 = Math.min(area.rmax, Math.ceil((vb.y + vb.height) / rowH) + 1);
  const hexes = [];
  for (let r = r0; r <= r1 && hexes.length <= DRAW_EMPTY_LIMIT; r++) {
    const q0 = Math.floor(vb.x / colW - r / 2) - 1, q1 = Math.ceil((vb.x + vb.width) / colW - r / 2) + 1;
    const qlo = Math.max(q0, area.qmin, -r - area.smax), qhi = Math.min(q1, area.qmax, -r - area.smin);
    for (let q = qlo; q <= qhi; q++) if (!state.cells.has(key(q, r))) hexes.push([q, r]);
  }
  if (hexes.length > DRAW_EMPTY_LIMIT) { // zoomed far out over a huge area: just the outline
    const { x0, y0, x1, y1 } = area.box;
    el('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, class: 'areabg' }, gEmpty);
    return;
  }
  for (const [q, r] of hexes) {
    const { x, y } = H.hexToPixel(q, r, HEX);
    el('polygon', { points: H.cornerPoints(x, y, HEX - 1.5), class: 'hex', 'data-q': q, 'data-r': r }, gEmpty);
  }
}

// Zoom to the content (or the whole area when empty).
function fitView({ save = true } = {}) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of state.cells.values()) {
    const p = H.hexToPixel(c.q, c.r, HEX);
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  if (!state.cells.size) ({ x0, y0, x1, y1 } = area.box);
  else { const m = HEX * (PLAY_MODE ? 1.3 : 2.5); x0 -= m; x1 += m; y0 -= m; y1 += m; }
  const { w, h } = svgSize();
  state.view = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, zoom: Math.min(1.6, w / (x1 - x0), h / (y1 - y0)) };
  if (save) { updateViewBox(); saveViewSoon(); }
}

let viewSaveTimer = 0;
function saveViewSoon() { clearTimeout(viewSaveTimer); viewSaveTimer = setTimeout(saveLocal, 400); }

function zoomAt(clientX, clientY, factor) {
  const v = state.view;
  const p = svgPoint({ clientX, clientY });
  const z = Math.min(MAX_ZOOM, Math.max(minZoom(), v.zoom * factor));
  v.cx = p.x - (p.x - v.cx) * v.zoom / z;
  v.cy = p.y - (p.y - v.cy) * v.zoom / z;
  v.zoom = z;
  updateViewBox();
  saveViewSoon();
}

function renderGrid() {
  gHex.replaceChildren(); gArrows.replaceChildren(); gLabels.replaceChildren(); gStart.replaceChildren();
  area = computeArea();
  computeReach();

  // cells only; empty positions are drawn by renderEmpties()
  for (const c0 of state.cells.values()) {
    const q = c0.q, r = c0.r;
    const { x, y } = H.hexToPixel(q, r, HEX);
    const c = state.cells.get(key(q, r));
    const occupied = [...playheads.values()].some(p => p.q === q && p.r === r);
    const cls = ['hex'];
    if (c) cls.push('cell', c.mode);
    if (c?.start) cls.push('start');
    if (c?.rest) cls.push('rest');
    if (state.selection.has(key(q, r))) cls.push('sel');
    if (state.selected === key(q, r)) cls.push('primary');
    if (occupied) cls.push('lit');
    const world = c ? worldOf(c) : 'none';
    if (c && world === 'none') cls.push('orphan');
    if (world === 'both') cls.push('conflict');
    if (world === 'drum') cls.push('drumcell');
    el('polygon', { points: H.cornerPoints(x, y, HEX - 1.5), class: cls.join(' '),
      'data-q': q, 'data-r': r }, gHex);
    if (c?.start && world !== 'none')
      el('polygon', { points: H.cornerPoints(x, y, HEX - 1.5), class: 'startring', style: `--glow:${edgeColor(c.channel || 1)}` }, gStart);

    if (!c) continue;
    drawTint(x, y, reach.get(key(q, r)), (state.selection.has(key(q, r)) ? ' sel' : '') + (c.rest && !isDrumCell(c) ? ' rest' : ''),
      c.start ? (c.channel || 1) : 0);
    const tinted = world !== 'none';

    const ns = HEX * Math.sqrt(3); // distance to neighbour centre
    c.exits.forEach((on, d) => {
      if (!on) return;
      const v = H.dirVector(d);
      const [nq, nr] = H.neighbor(q, r, d);
      const dangling = !state.cells.has(key(nq, nr));
      // stays inside the cell: the edge is at 0.5, the arrowhead ends before it
      el('line', {
        x1: x + v.x * ns * 0.25, y1: y + v.y * ns * 0.25,
        x2: x + v.x * ns * 0.4, y2: y + v.y * ns * 0.4,
        class: `exit ${c.mode}${dangling ? ' dangling' : ''}`,
        'marker-end': `url(#arrow-${c.mode})`,
      }, gArrows);
    });

    // cycle order and repeats, e.g. "1×4", as a small badge on each arrow
    if (c.mode === 'cycle') {
      const seq = H.cycleSeq(c);
      const showOrder = seq.length > 1;
      seq.forEach((d, i) => {
        const rep = c.repeats?.[d] || 1;
        if (!showOrder && rep === 1) return;
        const v = H.dirVector(d);
        const text = (showOrder ? `${i + 1}` : '') + (rep > 1 ? `×${rep}` : '');
        // on the border by the arrow tip, nudged to one side so a neighbour's
        // badge for the opposite arrow sits on the other side
        const px = -v.y, py = v.x;
        const bx = x + v.x * ns * 0.5 + px * 7, by = y + v.y * ns * 0.5 + py * 7;
        const w = 7 + text.length * 5.6, h = 12;
        el('rect', { x: bx - w / 2, y: by - h / 2, width: w, height: h, rx: h / 2, class: 'cyclebadge' }, gArrows);
        const t = el('text', { x: bx, y: by + 0.5, class: 'cyclelabel' }, gArrows);
        t.textContent = text;
      });
    }

    const drum = world === 'drum';
    const main = el('text', { x, y: y + 1, class: (drum ? `note drums${c.drums?.length ? '' : ' rest'}` : `note ${c.hold ? 'hold' : c.rest ? 'rest' : c.pitch}`) }, gLabels);
    main.textContent = drum ? drumLabel(c) : pitchLabel(c);
    const sub = el('text', { x, y: y + 15, class: 'dur' }, gLabels);
    sub.textContent = durLabel(c.dur) + (c.params.length ? ' ~' : '') + (c.start && c.life > 0 ? ` ↓${c.life}` : !c.start && c.setLife ? ` ↓${c.life || '∞'}` : '');
    const top = el('text', { x, y: y - 15, class: (c.start || c.setScale ? 'mode key' : 'mode') }, gLabels);
    const drumStart = c.start && c.channel === DRUM_CH;
    top.textContent = drumStart ? '▶ Drums' : c.start ? `▶${c.channel} ${NOTE_NAMES[c.root % 12]}${Math.floor(c.root / 12) - 1}` : c.setScale && !drum ? `♮ ${keyLabel(c)}` : '';
    if (c.start) top.style.fill = edgeColor(c.channel || 1);
  }
  playheadsDirty = true;
  scheduleEmpties();
}

// Channel colours on a cell: a vivid ring along its edges, around a neutral
// middle. One channel makes the whole ring; several share it as slices (whole
// triangles of the hexagon, so 2 channels get 3 sides each, 3 get 2 each).
function drawTint(x, y, set, coreCls = '', startCh = 0) {
  if (!set || !set.size) return;
  const chans = [...set].sort((a, b) => a - b);
  const R = HEX - 3, band = 6;
  const core = () => {
    el('polygon', { points: H.cornerPoints(x, y, R - band), class: `tintcore${coreCls}` }, gHex);
    // start cells: the middle glows in their colour too
    if (startCh) el('polygon', { points: H.cornerPoints(x, y, R - band), class: 'startcore', fill: edgeColor(startCh) }, gHex);
  };
  if (chans.length === 1) {
    el('polygon', { points: H.cornerPoints(x, y, R), class: 'tint', fill: edgeColor(chans[0]) }, gHex);
    core();
    return;
  }
  const pts = H.cornerPoints(x, y, R).split(' ').map(p => p.split(',').map(Number));
  // spread 6 triangles as evenly as possible, in contiguous runs
  let tri = 0;
  chans.forEach((ch, i) => {
    const n = Math.round((6 * (i + 1)) / chans.length) - Math.round((6 * i) / chans.length);
    const poly = [[x, y]];
    for (let k = 0; k <= n; k++) poly.push(pts[(tri + k) % 6]);
    tri += n;
    el('polygon', { points: poly.map(p => p.join(',')).join(' '), class: 'tint', fill: edgeColor(ch) }, gHex);
  });
  core();
}

// a cell lights up in the colour of the playhead entering it
function flashCell(q, r, ch) {
  const { x, y } = H.hexToPixel(q, r, HEX);
  const p = el('polygon', { points: H.cornerPoints(x, y, HEX - 3), class: 'flash', fill: edgeColor(ch) }, gFlash);
  setTimeout(() => p.remove(), 450);
}

function renderPlayheads() {
  gPlayheads.replaceChildren();
  for (const [id, p] of playheads) {
    const { x, y } = H.hexToPixel(p.q, p.r, HEX);
    // coloured by synth/channel (same colours as the Synth tab)
    const color = p.ch >= 0 && p.ch < 16 ? edgeColor(p.ch + 1) : PH_COLORS[(id - 1) % PH_COLORS.length];
    el('circle', { cx: x, cy: y, r: HEX * 0.82, class: 'playhead-under' }, gPlayheads);
    el('circle', { cx: x, cy: y, r: HEX * 0.82, class: 'playhead', stroke: color }, gPlayheads);
    if (p.note >= 0) { // the note actually played here
      const bx = x + HEX * 0.62, by = y - HEX * 0.62;
      el('rect', { x: bx - 15, y: by - 8, width: 30, height: 16, rx: 8, class: 'notebadge', fill: color }, gPlayheads);
      const t = el('text', { x: bx, y: by + 0.5, class: 'notebadgetext' }, gPlayheads);
      t.textContent = noteName(p.note);
    }
    if (p.left >= 0) { // steps left in the lifetime
      const bx = x + HEX * 0.62, by = y + HEX * 0.62;
      el('circle', { cx: bx, cy: by, r: 8.5, class: 'lifebadge', stroke: color }, gPlayheads);
      const t = el('text', { x: bx, y: by + 0.5, class: 'lifebadgetext' }, gPlayheads);
      t.textContent = p.left;
    }
  }
  // playheads outside the view: an arrow at the edge pointing towards them
  const vb = svg.viewBox.baseVal;
  if (vb && vb.width) {
    const z = state.view?.zoom || 1, inset = 16 / z, size = 9 / z;
    for (const [id, p] of playheads) {
      const { x, y } = H.hexToPixel(p.q, p.r, HEX);
      if (x >= vb.x && x <= vb.x + vb.width && y >= vb.y && y <= vb.y + vb.height) continue;
      const cx = vb.x + vb.width / 2, cy = vb.y + vb.height / 2;
      const dx = x - cx, dy = y - cy;
      const sx = (vb.width / 2 - inset) / Math.abs(dx || 1e-9), sy = (vb.height / 2 - inset) / Math.abs(dy || 1e-9);
      const s = Math.min(sx, sy);
      const ax = cx + dx * s, ay = cy + dy * s, ang = Math.atan2(dy, dx);
      const pt = (a, d) => `${ax + Math.cos(ang + a) * d},${ay + Math.sin(ang + a) * d}`;
      el('polygon', { points: `${pt(0, size)} ${pt(2.5, size)} ${pt(-2.5, size)}`, class: 'edgearrow',
        fill: SYNTH_COLORS[p.ch] ?? PH_COLORS[(id - 1) % PH_COLORS.length] }, gPlayheads);
    }
  }

  // highlight occupied cells
  for (const poly of gHex.children) {
    if (!poly.dataset.q) continue;
    const q = +poly.dataset.q, r = +poly.dataset.r;
    const lit = [...playheads.values()].some(p => p.q === q && p.r === r);
    poly.classList.toggle('lit', lit);
  }
}

// ---- pointer interaction -----------------------------------------------------
// Click: select / create. Drag a cell: move the selection (Ctrl/Alt: copy).
// Drag elsewhere: marquee select (Ctrl/Shift adds to the selection).

let drag = null;     // active pointer gesture
let hoverHex = null; // hex under the pointer, for pasting

function svgPoint(e) {
  const pt = svg.createSVGPoint();
  pt.x = e.clientX; pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}
const hexAt = e => { const p = svgPoint(e); return H.pixelToHex(p.x, p.y, HEX); };

// ---- pan & zoom: right/middle-drag pans, the wheel zooms (trackpad: two-finger
// sideways scroll pans, pinch zooms)
let pan = null;
svg.addEventListener('contextmenu', e => e.preventDefault());
svg.addEventListener('pointerdown', e => {
  if (e.button !== 1 && e.button !== 2) return;
  e.preventDefault();
  pan = { id: e.pointerId, x: e.clientX, y: e.clientY, cx: state.view.cx, cy: state.view.cy };
  svg.setPointerCapture(e.pointerId);
  svg.classList.add('panning');
});
svg.addEventListener('pointermove', e => {
  if (!pan || e.pointerId !== pan.id) return;
  state.view.cx = pan.cx - (e.clientX - pan.x) / state.view.zoom;
  state.view.cy = pan.cy - (e.clientY - pan.y) / state.view.zoom;
  updateViewBox();
});
const endPan = e => {
  if (!pan || e.pointerId !== pan.id) return;
  pan = null;
  svg.classList.remove('panning');
  saveViewSoon();
};
svg.addEventListener('pointerup', endPan);
svg.addEventListener('pointercancel', endPan);
svg.addEventListener('wheel', e => {
  e.preventDefault();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? svgSize().h : 1;
  const dx = e.deltaX * unit, dy = e.deltaY * unit;
  if (!e.ctrlKey && Math.abs(dx) > Math.abs(dy)) {
    state.view.cx += dx / state.view.zoom;
    updateViewBox();
    saveViewSoon();
  } else {
    zoomAt(e.clientX, e.clientY, Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)));
  }
}, { passive: false });
// In the play view the honeycomb refits when the phone turns, until the
// listener pans or zooms it by hand.
let viewTouched = false;
new ResizeObserver(() => {
  if (PLAY_MODE && !viewTouched) fitView({ save: false });
  updateViewBox();
}).observe(svg);

// Touch in the play view: one finger pans, two fingers pinch-zoom.
if (PLAY_MODE) {
  const touches = new Map();
  const centre = () => {
    const pts = [...touches.values()];
    const x = pts.reduce((s, p) => s + p.x, 0) / pts.length, y = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const d = pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
    return { x, y, d };
  };
  svg.addEventListener('pointerdown', e => {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    svg.setPointerCapture(e.pointerId);
  });
  svg.addEventListener('pointermove', e => {
    if (!touches.has(e.pointerId)) return;
    const before = centre();
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = centre();
    state.view.cx -= (after.x - before.x) / state.view.zoom;
    state.view.cy -= (after.y - before.y) / state.view.zoom;
    if (before.d > 0 && after.d > 0) zoomAt(after.x, after.y, after.d / before.d);
    else updateViewBox();
    viewTouched = true;
  });
  const lift = e => touches.delete(e.pointerId);
  svg.addEventListener('pointerup', lift);
  svg.addEventListener('pointercancel', lift);
}

svg.addEventListener('pointerdown', e => {
  if (e.button !== 0 || PLAY_MODE) return;
  const [q, r] = hexAt(e);
  if (pasteState) { hoverHex = [q, r]; finishPaste(); return; }
  drag = {
    id: e.pointerId, x: e.clientX, y: e.clientY, hex: [q, r], pt: svgPoint(e),
    shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey,
    onCell: state.cells.has(key(q, r)), active: false, mode: null, offset: [0, 0],
  };
  svg.setPointerCapture(e.pointerId);
});

svg.addEventListener('pointermove', e => {
  const [q, r] = hexAt(e);
  const moved = !hoverHex || hoverHex[0] !== q || hoverHex[1] !== r;
  hoverHex = [q, r];
  if (pasteState) { if (moved) renderOverlay(); return; }
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.active) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    startDrag();
  }
  if (drag.mode === 'marquee') {
    updateMarquee(svgPoint(e));
  } else {
    if (drag.mode === 'link' && H.hexDistance(drag.hex[0], drag.hex[1], q, r) >= 2) drag.mode = 'move'; // went further: move instead
    if (drag.mode !== 'link') drag.mode = (e.ctrlKey || e.metaKey) ? 'copy' : 'move';
    drag.offset = [q - drag.hex[0], r - drag.hex[1]];
    renderOverlay();
  }
});

svg.addEventListener('pointerup', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag;
  drag = null;
  if (!d.active) onHexClick(d.hex[0], d.hex[1], { shift: d.shift, ctrl: d.ctrl });
  else finishDrag(d);
});

svg.addEventListener('pointercancel', () => { drag = null; renderOverlay(); });
svg.addEventListener('pointerleave', () => {
  if (pasteState) { hoverHex = null; renderOverlay(); }
});

// Dragging from a cell: to a neighbour = toggle an exit ('link'); Alt+drag,
// dragging further than one cell, or dragging a multi-cell selection = move;
// Ctrl+drag = copy.
function startDrag() {
  drag.active = true;
  const k = key(...drag.hex);
  if (drag.onCell && !drag.shift) {
    const groupDrag = state.selection.size > 1 && state.selection.has(k);
    if (!state.selection.has(k)) { selectOnly(k); refreshSelectionClasses(); renderPanel(); }
    drag.mode = drag.ctrl ? 'copy' : (drag.alt || groupDrag) ? 'move' : 'link';
    drag.offset = [0, 0];
  } else {
    drag.mode = 'marquee';
    drag.base = (drag.ctrl || drag.shift) ? new Set(state.selection) : new Set();
  }
}

function updateMarquee(p) {
  const x0 = Math.min(drag.pt.x, p.x), x1 = Math.max(drag.pt.x, p.x);
  const y0 = Math.min(drag.pt.y, p.y), y1 = Math.max(drag.pt.y, p.y);
  drag.rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const sel = new Set(drag.base);
  for (const c of state.cells.values()) {
    const { x, y } = H.hexToPixel(c.q, c.r, HEX);
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1) sel.add(key(c.q, c.r));
  }
  state.selection = sel;
  if (!sel.has(state.selected)) state.selected = sel.values().next().value ?? null;
  refreshSelectionClasses();
  renderOverlay();
}

function finishDrag(d) {
  if (d.mode === 'marquee') {
    renderOverlay();
    commit();
    return;
  }
  if (d.mode === 'link') {
    renderOverlay();
    toggleExitByDrag(d.hex[0], d.hex[1], d.hex[0] + d.offset[0], d.hex[1] + d.offset[1]);
    return;
  }
  const [dq, dr] = d.offset;
  const cells = selectedCells();
  const asCopy = d.mode === 'copy';
  if ((dq || dr) && cells.length) {
    if (canPlace(cells, dq, dr, asCopy)) {
      placeCells(cells, dq, dr, { removeOriginals: !asCopy, primary: selectedCell() });
      setStatus(`${asCopy ? 'Copied' : 'Moved'} ${cells.length} cell${cells.length > 1 ? 's' : ''}`);
      commit();
    } else {
      setStatus('Can\'t drop there: cells would overlap or leave the grid');
    }
  }
  renderOverlay();
}

function refreshSelectionClasses() {
  for (const poly of gHex.children) {
    const k = key(+poly.dataset.q, +poly.dataset.r);
    poly.classList.toggle('sel', state.selection.has(k));
    poly.classList.toggle('primary', state.selected === k);
  }
}

function drawGhosts(cells, dq, dr, valid) {
  for (const c of cells) {
    const q = c.q + dq, r = c.r + dr;
    const { x, y } = H.hexToPixel(q, r, HEX);
    el('polygon', { points: H.cornerPoints(x, y, HEX - 3), class: `ghost${valid ? '' : ' invalid'}` }, gOverlay);
    const t = el('text', { x, y: y + 1, class: 'ghostlabel' }, gOverlay);
    t.textContent = pitchLabel(c);
  }
}

// Exit drawn by dragging from cell (q1,r1) to neighbour (q2,r2): toggles it.
// An empty neighbour gets a new cell, like clicking there would.
function toggleExitByDrag(q1, r1, q2, r2) {
  const src = state.cells.get(key(q1, r1));
  const d = H.dirBetween(q1, r1, q2, r2);
  if (!src || d < 0) return;
  const k2 = key(q2, r2);
  if (!state.cells.has(k2)) {
    if (state.cells.size >= MAX_CELLS) { setStatus(`The grid is full (${MAX_CELLS} cells).`); return; }
    const cell = newCell(q2, r2, src);
    cell.exits = [false, false, false, false, false, false];
    state.cells.set(k2, cell);
    src.exits[d] = true;
    selectOnly(k2);
    preview(cell);
    setStatus(`New cell with an exit ${H.DIR_NAMES[d]} from ${q1}, ${r1}`);
  } else {
    src.exits[d] = !src.exits[d];
    setStatus(`${src.exits[d] ? 'Added' : 'Removed'} exit ${H.DIR_NAMES[d]} from ${q1}, ${r1}`);
  }
  commit();
}

function renderOverlay() {
  gOverlay.replaceChildren();
  if (drag?.active && drag.mode === 'link') {
    const [q1, r1] = drag.hex, q2 = q1 + drag.offset[0], r2 = r1 + drag.offset[1];
    const d = H.dirBetween(q1, r1, q2, r2);
    if (d >= 0) {
      const src = state.cells.get(key(q1, r1));
      const removing = !!src?.exits[d] && state.cells.has(key(q2, r2));
      const a = H.hexToPixel(q1, r1, HEX), b = H.hexToPixel(q2, r2, HEX);
      el('polygon', { points: H.cornerPoints(b.x, b.y, HEX - 3), class: `linktarget${removing ? ' remove' : ''}` }, gOverlay);
      el('line', {
        x1: a.x + (b.x - a.x) * 0.25, y1: a.y + (b.y - a.y) * 0.25,
        x2: a.x + (b.x - a.x) * 0.72, y2: a.y + (b.y - a.y) * 0.72,
        class: `linkpreview${removing ? ' remove' : ''}`, 'marker-end': `url(#arrow-link${removing ? '-remove' : ''})`,
      }, gOverlay);
    }
    return;
  }
  if (drag?.active && drag.mode === 'marquee' && drag.rect) {
    const { x, y, w, h } = drag.rect;
    el('rect', { x, y, width: w, height: h, class: 'marquee' }, gOverlay);
  } else if (drag?.active && (drag.mode === 'move' || drag.mode === 'copy')) {
    const [dq, dr] = drag.offset;
    if (dq || dr) {
      const cells = selectedCells();
      drawGhosts(cells, dq, dr, canPlace(cells, dq, dr, drag.mode === 'copy'));
    }
  } else if (pasteState && hoverHex) {
    const [q, r] = hoverHex;
    drawGhosts(pasteState.cells, q, r, canPlace(pasteState.cells, q, r, true));
  }
}

// ---------------------------------------------------------------------------
// Side panel

const fDur = $('fDur');
for (const [label, ticks] of DURATIONS) fDur.add(new Option(label, ticks));

const exitPad = $('exitPad');
const exitButtons = DIR_ARROWS.map((arrow, d) => {
  const b = document.createElement('button');
  b.className = 'exitbtn';
  b.textContent = arrow;
  b.title = H.DIR_NAMES[d];
  const v = H.dirVector(d);
  b.style.left = `calc(50% + ${v.x * 44}px)`;
  b.style.top = `calc(50% + ${v.y * 44}px)`;
  b.addEventListener('click', () => {
    const c = selectedCell(); if (!c) return;
    c.exits[d] = !c.exits[d];
    commit();
  });
  exitPad.appendChild(b);
  return b;
});
const padCenter = document.createElement('div');
padCenter.className = 'padcenter';
exitPad.appendChild(padCenter);

function renderPanel() {
  const c = selectedCell();
  $('noSel').hidden = !!c;
  $('editor').hidden = !c;
  if (!c) return;

  const n = state.selection.size;
  $('multiInfo').hidden = n < 2;
  $('multiInfo').textContent = `${n} cells selected. The fields below edit the outlined cell; drag moves all, ↑/↓ changes the pitch of all, Del deletes all.`;

  $('cellTitle').textContent = `Cell ${c.q}, ${c.r}`;
  $('fStart').checked = c.start;

  // drum cells pick drums instead of pitch; key settings don't apply to them
  const world = worldOf(c);
  const drum = world === 'drum';
  const wh = $('worldHint');
  wh.hidden = world !== 'both' && world !== 'none';
  wh.className = `hint small worldhint ${world}`;
  wh.textContent = world === 'both'
    ? 'Conflict: this cell is reached from a drum start cell and a synth start cell. Drum playheads hit its drums, synth playheads play its notes. Keep the two apart.'
    : world === 'none' ? 'No start cell reaches this cell yet. Connect it to a synth start cell (1–3) or a drum start cell (10).' : '';
  $('pitchLegend').textContent = drum ? 'Drums' : 'Pitch';
  $('keyLegend').textContent = drum ? (c.start ? 'Channel & lifetime' : 'Lifetime') : 'Key';
  $('pitchOnly').hidden = drum;
  $('drumPick').hidden = !drum;
  $('gateRow').hidden = drum;
  renderDrumPick(c);
  const pitchKind = c.hold ? 'hold' : c.rest ? 'rest' : c.pitch;
  for (const radio of document.querySelectorAll('input[name=pitch]')) radio.checked = radio.value === pitchKind;
  $('relRow').hidden = pitchKind !== 'rel';
  $('absRow').hidden = pitchKind !== 'abs';
  $('holdHint').hidden = pitchKind !== 'hold';
  $('fStep').value = c.step;
  $('fNote').value = c.note;
  $('fNoteName').textContent = noteName(c.note);

  // Key: start cells always define it; other cells only when explicitly set
  $('setScaleRow').hidden = c.start || drum;
  $('fSetScale').checked = c.setScale;
  const showKey = (c.start || c.setScale) && !drum;
  $('keyRow').hidden = !showKey;
  $('fRootOct').hidden = !c.start;
  $('fRootPc').value = String(c.root % 12);
  $('fRootOct').value = String(Math.floor(c.root / 12) - 1);
  $('fScale').value = c.scale;
  $('fSetLifeLab').hidden = c.start;
  $('fSetLife').checked = !!c.setLife;
  $('fLife').disabled = !c.start && !c.setLife;
  $('lifeHint').textContent = c.start
    ? 'steps, then everything started here stops (empty = forever)'
    : c.setLife
      ? 'steps from here for the playhead passing (this cell included; empty = forever)'
      : 'the passing playhead keeps the lifetime it has';
  $('chanRow').hidden = !c.start;
  $('fChannel').value = String(c.channel || 1);
  $('fLife').value = c.life || '';
  $('keyHint').hidden = drum;
  $('keyHint').textContent = c.start
    ? 'Applied when a playhead starts here. Passing this cell again later does not reset it.'
    : c.setScale
      ? 'New root and scale from here on, continuing from the current pitch.'
      : 'Uses the key carried by the playhead (set by its start cell).';
  showVelocity(c);
  $('fGate').value = c.gate; $('oGate').textContent = c.gate + '%';
  if (![...fDur.options].some(o => +o.value === c.dur)) fDur.add(new Option(`${c.dur} ticks`, c.dur));
  fDur.value = String(c.dur);
  for (const radio of document.querySelectorAll('input[name=mode]')) radio.checked = radio.value === c.mode;

  exitButtons.forEach((b, d) => {
    const [nq, nr] = H.neighbor(c.q, c.r, d);
    b.classList.toggle('on', c.exits[d]);
    b.classList.toggle('dangling', c.exits[d] && !state.cells.has(key(nq, nr)));
    b.disabled = !H.inRadius(nq, nr, COORD_LIMIT);
  });
  padCenter.textContent = c.mode;

  // weights (random mode only)
  const w = $('weights');
  w.replaceChildren();
  w.hidden = c.mode !== 'random';
  if (c.mode === 'random') {
    c.exits.forEach((on, d) => {
      if (!on) return;
      const lab = document.createElement('label');
      lab.textContent = DIR_ARROWS[d] + ' ';
      const inp = document.createElement('input');
      inp.type = 'number'; inp.min = 0; inp.max = 99; inp.value = c.weights[d];
      inp.addEventListener('change', () => { c.weights[d] = clampInt(inp.value, 0, 99, 1); commit({ redrawPanel: false }); });
      lab.appendChild(inp);
      w.appendChild(lab);
    });
    if (!w.children.length) w.textContent = 'Add exits to set weights.';
  }

  renderCycleList(c);
  renderParams(c);
}

// Drum cells: one toggle per drum (keys 1-7)
function renderDrumPick(c) {
  const box = $('drumPick');
  box.replaceChildren();
  DRUM_IDS.forEach((id, i) => {
    const b = document.createElement('button');
    b.className = 'drumtoggle' + (c.drums?.includes(id) ? ' on' : '');
    b.textContent = DRUM_NAMES[id];
    b.title = `Key ${i + 1}`;
    b.addEventListener('click', () => toggleDrum(c, id));
    box.appendChild(b);
  });
  const hint = document.createElement('p');
  hint.className = 'hint small';
  hint.textContent = 'The drums this cell hits, all at once (none = a silent step). Keys 1–7 toggle them.';
  box.appendChild(hint);
}

function toggleDrum(c, id) {
  const on = !c.drums?.includes(id);
  for (const k of state.selection.size > 1 ? state.selection : [key(c.q, c.r)]) {
    const x = state.cells.get(k);
    if (!x || !isDrumCell(x)) continue;
    x.drums = on ? [...new Set([...(x.drums || []), id])] : (x.drums || []).filter(d => d !== id);
  }
  commit();
  preview(c);
}

// Cycle mode: exits in order with a repeat count each, reorderable.
function renderCycleList(c) {
  const seq = H.cycleSeq(c);
  $('cycleBox').hidden = c.mode !== 'cycle' || seq.length === 0;
  const box = $('cycleList');
  box.replaceChildren();
  if (c.mode !== 'cycle') return;
  if (!c.repeats) c.repeats = [1, 1, 1, 1, 1, 1];
  const move = (i, delta) => {
    const s = H.cycleSeq(c);
    const j = i + delta;
    if (j < 0 || j >= s.length) return;
    [s[i], s[j]] = [s[j], s[i]];
    c.order = s;
    commit();
  };
  seq.forEach((d, i) => {
    const row = document.createElement('div');
    row.className = 'cyclerow';
    const pos = document.createElement('span');
    pos.className = 'cyclepos';
    pos.textContent = `${i + 1}.`;
    const dir = document.createElement('span');
    dir.className = 'cycledir';
    dir.textContent = `${DIR_ARROWS[d]} ${H.DIR_NAMES[d]}`;
    const times = document.createElement('label');
    times.textContent = '×';
    const inp = document.createElement('input');
    Object.assign(inp, { type: 'number', min: 1, max: 99, value: c.repeats[d] || 1, title: 'Times in a row' });
    inp.addEventListener('change', () => { c.repeats[d] = clampInt(inp.value, 1, 99, 1); commit({ redrawPanel: false }); });
    times.appendChild(inp);
    const up = document.createElement('button');
    up.textContent = '▲'; up.title = 'Earlier'; up.disabled = i === 0;
    up.addEventListener('click', () => move(i, -1));
    const down = document.createElement('button');
    down.textContent = '▼'; down.title = 'Later'; down.disabled = i === seq.length - 1;
    down.addEventListener('click', () => move(i, 1));
    row.append(pos, dir, times, up, down);
    box.appendChild(row);
  });
}

const signed = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v);

function showVelocity(c) {
  const f = $('fVel');
  $('fVelRel').checked = !!c.velRel;
  if (c.velRel) {
    f.min = -64; f.max = 64; f.value = c.velStep | 0;
    $('oVel').textContent = signed(c.velStep | 0);
    f.title = 'Change from the previous note\'s velocity (double-click: ±0)';
  } else {
    f.min = 1; f.max = 127; f.value = c.vel;
    $('oVel').textContent = c.vel;
    f.title = '';
  }
}

function renderParams(c) {
  const box = $('params');
  box.replaceChildren();
  if (isDrumCell(c)) { renderDrumParams(c, box); return; }
  c.params.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'param';

    const type = document.createElement('select');
    type.add(new Option('CC', 'cc')); type.add(new Option('Pitch bend', 'pb'));
    type.value = p.type;
    const neutral = () => (p.rel || p.type === 'pb' ? 0 : 64);
    type.addEventListener('change', () => {
      p.type = type.value;
      p.value = neutral();
      commit();
    });

    const cc = document.createElement('input');
    cc.type = 'number'; cc.min = 0; cc.max = 127; cc.value = p.cc; cc.title = 'CC number';
    cc.hidden = p.type === 'pb';
    cc.addEventListener('change', () => { p.cc = clampInt(cc.value, 0, 127, 1); commit({ redrawPanel: false }); });

    const val = document.createElement('input');
    val.type = 'range';
    const pb = p.type === 'pb';
    val.min = p.rel ? (pb ? -16383 : -127) : (pb ? -8192 : 0);
    val.max = p.rel ? (pb ? 16383 : 127) : (pb ? 8191 : 127);
    val.value = p.value;
    val.title = p.rel ? 'Change from the channel\'s current value' : '';
    const out = document.createElement('output');
    const fmt = () => {
      if (pb) {
        const t = (p.value / 8192).toFixed(2);
        out.textContent = p.rel && p.value > 0 ? '+' + t : t;
      } else out.textContent = p.rel ? signed(p.value) : p.value;
    };
    fmt();
    val.addEventListener('input', () => { p.value = +val.value; fmt(); });
    val.addEventListener('change', () => commit({ redrawPanel: false }));
    val.addEventListener('dblclick', () => { p.value = neutral(); commit(); });

    const rampLab = document.createElement('label');
    rampLab.className = 'check';
    const ramp = document.createElement('input');
    ramp.type = 'checkbox'; ramp.checked = p.ramp;
    ramp.addEventListener('change', () => { p.ramp = ramp.checked; commit({ redrawPanel: false }); });
    rampLab.append(ramp, ' ramp');
    const relLab = document.createElement('label');
    relLab.className = 'check';
    relLab.title = 'Add to (or subtract from) the channel\'s current value instead of setting it';
    const rel = document.createElement('input');
    rel.type = 'checkbox'; rel.checked = !!p.rel;
    rel.addEventListener('change', () => { p.rel = rel.checked; p.value = neutral(); commit(); });
    relLab.append(rel, ' relative');
    const opts = document.createElement('div');
    opts.className = 'paramopts';
    opts.append(rampLab, relLab);

    const del = document.createElement('button');
    del.textContent = '×'; del.className = 'x';
    del.addEventListener('click', () => { c.params.splice(i, 1); commit(); });

    row.append(type, cc, del, document.createElement('span'), val, out, opts);
    box.appendChild(row);
  });
  $('addParam').disabled = c.params.length >= 4;
}

// Drum cells change drum sounds: each change is a CC on channel 10 (see
// drumParamForCC), shown here as the drum parameter and its value.
function renderDrumParams(c, box) {
  c.params.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'param drumparam';
    let m = drumParamForCC(p.cc);
    const sel = document.createElement('select');
    for (const g of DRUM_PARAM_LIST) {
      const og = document.createElement('optgroup'); og.label = g.title;
      for (const it of g.items) og.appendChild(new Option(`${g.title} · ${it.label}`, it.cc));
      sel.appendChild(og);
    }
    if (!m) { p.cc = drumParamCC('kick', 'pitch'); m = drumParamForCC(p.cc); }
    sel.value = String(p.cc);
    const neutral = () => (p.rel ? 0 : specToCC(m.spec, DRUM_DEFAULTS[m.id][m.key]));
    sel.addEventListener('change', () => { p.type = 'cc'; p.cc = +sel.value; m = drumParamForCC(p.cc); p.value = neutral(); commit(); });

    const val = document.createElement('input');
    val.type = 'range';
    val.min = p.rel ? -127 : 0; val.max = 127; val.value = p.value;
    val.title = p.rel ? 'Change from the current value, in steps of 1/127 of the range (double-click: none)' : 'Double-click: default';
    const out = document.createElement('output');
    const fmt = () => { out.textContent = p.rel ? signed(p.value) : m.spec[5](specFromCC(m.spec, p.value)); };
    fmt();
    val.addEventListener('input', () => { p.value = +val.value; fmt(); });
    val.addEventListener('change', () => commit({ redrawPanel: false }));
    val.addEventListener('dblclick', () => { p.value = neutral(); commit(); });

    const opt = (label, prop, title) => {
      const lab = document.createElement('label');
      lab.className = 'check'; if (title) lab.title = title;
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = !!p[prop];
      cb.addEventListener('change', () => { p[prop] = cb.checked; if (prop === 'rel') p.value = neutral(); commit(prop === 'rel' ? {} : { redrawPanel: false }); });
      lab.append(cb, ` ${label}`);
      return lab;
    };
    const opts = document.createElement('div');
    opts.className = 'paramopts';
    opts.append(opt('ramp', 'ramp'), opt('relative', 'rel', 'Add to (or subtract from) the current value instead of setting it'));

    const del = document.createElement('button');
    del.textContent = '×'; del.className = 'x';
    del.addEventListener('click', () => { c.params.splice(i, 1); commit(); });
    row.append(sel, del, val, out, opts);
    box.appendChild(row);
  });
  $('addParam').disabled = c.params.length >= 4;
}

function clampInt(v, lo, hi, fallback) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

function bindPanel() {
  const withCell = fn => (...args) => { const c = selectedCell(); if (c) fn(c, ...args); };

  $('fStart').addEventListener('change', withCell(c => { c.start = $('fStart').checked; commit(); }));
  for (const radio of document.querySelectorAll('input[name=pitch]'))
    radio.addEventListener('change', withCell(c => {
      c.rest = radio.value === 'rest';
      c.hold = radio.value === 'hold';
      if (radio.value === 'rel' || radio.value === 'abs') c.pitch = radio.value;
      commit(); preview(c);
    }));
  const setStep = (c, v) => { c.step = clampInt(v, -24, 24, c.step); commit(); preview(c); };
  $('fStep').addEventListener('change', withCell(c => setStep(c, $('fStep').value)));
  $('stepDown').addEventListener('click', withCell(c => setStep(c, c.step - 1)));
  $('stepUp').addEventListener('click', withCell(c => setStep(c, c.step + 1)));
  $('fNote').addEventListener('change', withCell(c => {
    c.note = clampInt($('fNote').value, 0, 127, c.note); commit(); preview(c);
  }));

  NOTE_NAMES.forEach((n, i) => $('fRootPc').add(new Option(n, i)));
  for (let o = 0; o <= 7; o++) $('fRootOct').add(new Option(String(o), o));
  for (const sc of SCALES) $('fScale').add(new Option(sc.name, sc.id));
  const setRoot = c => {
    const pc = +$('fRootPc').value;
    const oct = c.start ? +$('fRootOct').value : Math.floor(c.root / 12) - 1;
    c.root = Math.min(127, (oct + 1) * 12 + pc);
    commit(); preview(c);
  };
  $('fRootPc').addEventListener('change', withCell(setRoot));
  $('fRootOct').addEventListener('change', withCell(setRoot));
  $('fScale').addEventListener('change', withCell(c => { c.scale = $('fScale').value; commit(); preview(c); }));
  $('fSetScale').addEventListener('change', withCell(c => { c.setScale = $('fSetScale').checked; commit(); }));
  $('fLife').addEventListener('change', withCell(c => { c.life = clampInt($('fLife').value, 0, 9999, 0); commit(); }));
  $('fSetLife').addEventListener('change', withCell(c => { c.setLife = $('fSetLife').checked; commit(); }));
  $('fChannel').addEventListener('change', withCell(c => {
    const v = +$('fChannel').value;
    c.channel = v === DRUM_CH ? DRUM_CH : clampInt(v, 1, RACK_SIZE, 1); // synths 1-3, or drums
    commit(); preview(c);
  }));
  $('fVel').addEventListener('input', withCell(c => {
    if (c.velRel) c.velStep = +$('fVel').value; else c.vel = +$('fVel').value;
    showVelocity(c);
  }));
  $('fVel').addEventListener('dblclick', withCell(c => { if (c.velRel) { c.velStep = 0; commit(); } }));
  $('fVelRel').addEventListener('change', withCell(c => { c.velRel = $('fVelRel').checked; commit(); }));
  $('fVel').addEventListener('change', () => commit({ redrawPanel: false }));
  $('fGate').addEventListener('input', withCell(c => { c.gate = +$('fGate').value; $('oGate').textContent = c.gate + '%'; }));
  $('fGate').addEventListener('change', () => commit({ redrawPanel: false }));
  fDur.addEventListener('change', withCell(c => { c.dur = +fDur.value; commit(); }));
  for (const radio of document.querySelectorAll('input[name=mode]'))
    radio.addEventListener('change', withCell(c => { c.mode = radio.value; commit(); }));
  $('fDelete').addEventListener('click', deleteSelection);
  $('addParam').addEventListener('click', withCell(c => {
    if (c.params.length >= 4) return;
    if (isDrumCell(c)) {
      const cc = drumParamCC('kick', 'pitch');
      c.params.push({ type: 'cc', cc, value: specToCC(drumParamForCC(cc).spec, 0), ramp: false, rel: false });
    } else c.params.push({ type: 'cc', cc: 1, value: 64, ramp: false, rel: false });
    commit();
  }));

  // transport/settings bar
  $('play').addEventListener('click', () => (transport.playing ? stop() : play()));
  $('bpm').addEventListener('change', () => setTempo(clampInt($('bpm').value, 20, 300, state.bpm)));
  $('seed').addEventListener('change', () => { state.seed = clampInt($('seed').value, 1, 2 ** 31, state.seed); saveLocal(); });
  $('randSeed').addEventListener('change', () => { state.randomizeSeed = $('randSeed').checked; saveLocal(); });
  $('maxPh').addEventListener('change', () => { state.maxPlayheads = clampInt($('maxPh').value, 1, 64, 8); commit({ redrawPanel: false }); });
  $('merge').addEventListener('change', () => { state.merge = $('merge').checked; commit({ redrawPanel: false }); });
  $('output').addEventListener('change', () => { endPreview(); allNotesOff(); state.output = $('output').value; syncSynthTab(); });

  // pattern
  $('save').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(serialize(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'beequencer-pattern.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('load').addEventListener('click', () => $('loadFile').click());
  $('loadFile').addEventListener('change', async () => {
    const f = $('loadFile').files[0];
    if (!f) return;
    try { deserialize(JSON.parse(await f.text())); syncSettingsUI(); commit(); }
    catch (err) { setStatus(`Could not load: ${err.message}`); }
    $('loadFile').value = '';
  });
  $('demo').addEventListener('click', () => { loadDemo(); state.view = null; commit(); });
  $('clear').addEventListener('click', () => {
    if (transport.playing) stop();
    state.cells.clear();
    for (const tr of state.drums.tracks) tr.steps.fill(0);
    clearSelection();
    state.view = null;
    commit();
    setStatus('New pattern. Ctrl+Z brings the old one back.');
  });
  // right panel: minimize / expand (remembered)
  const PANEL_MIN_KEY = 'hexseq.panelMin';
  const setPanelMin = min => {
    document.querySelector('.panel').classList.toggle('minimized', min);
    $('pMin').textContent = min ? '◂' : '▸';
    $('pMin').title = min ? 'Expand the panel' : 'Minimize the panel';
    try { localStorage.setItem(PANEL_MIN_KEY, min ? '1' : '0'); } catch { /* ignore */ }
  };
  $('pMin').addEventListener('click', () => setPanelMin(!document.querySelector('.panel').classList.contains('minimized')));
  let panelMin = false;
  try { panelMin = localStorage.getItem(PANEL_MIN_KEY) === '1'; } catch { /* ignore */ }
  setPanelMin(panelMin);
  $('fitView').addEventListener('click', () => fitView());

  document.addEventListener('keydown', onKey);
}

// ---- panel tabs -----------------------------------------------------------------
const TAB_KEY = 'hexseq.tab';
// Bottom pane tabs: Synth 1-3, the drum sequencer, the drum sounds and the
// shared effects. Everything but the drum sequencer lives in #synthPane.
const BOTTOM_TABS = ['synth0', 'synth1', 'synth2', 'seq', 'drums', 'fx'];
let bottomTab = 'seq';
function showTab(name) {
  if (name === 'synth') name = 'synth0';       // older saved tab names
  if (!BOTTOM_TABS.includes(name)) name = 'seq';
  bottomTab = name;
  for (const b of document.querySelectorAll('.btab')) b.classList.toggle('active', b.dataset.btab === name);
  const rackPane = name === 'seq' ? null : name.startsWith('synth') ? 'synth' : name;
  $('drums').classList.toggle('synthtab', !!rackPane);
  $('synthPane').hidden = !rackPane;
  for (const el of document.querySelectorAll('[data-rackpane]')) el.hidden = el.dataset.rackpane !== rackPane;
  if (name.startsWith('synth')) synthUI?.select(+name.slice(5));
  try { localStorage.setItem(TAB_KEY, name); } catch { /* ignore */ }
  syncSynthTab();
}

// preset names under the synth tabs, activity lights on the tabs
function syncSynthTabLabels() {
  document.querySelectorAll('.synthbtab small').forEach((el, i) => {
    el.textContent = synthUI?.presetName(i) || state.synthSettings?.synths?.[i]?.preset || '';
  });
}
const tabLedTimers = {};
function flashTabLed(ch) {
  const tab = ch === 9 ? 'drums' : ch < 3 ? `synth${ch}` : null;
  const led = tab && document.querySelector(`.btab[data-btab="${tab}"] .led`);
  if (!led) return;
  led.classList.add('on');
  clearTimeout(tabLedTimers[tab]);
  tabLedTimers[tab] = setTimeout(() => led.classList.remove('on'), 90);
}
function syncSynthTab() {
  $('synthOutNote').hidden = state.output === 'internal';
}
function bindTabs() {
  for (const b of document.querySelectorAll('.btab')) b.addEventListener('click', () => {
    showTab(b.dataset.btab);
    if ($('drums').classList.contains('minimized')) setDrumsMinimized(false);
  });
  $('startSynth').addEventListener('click', () => ensureAudio());
  $('useInternal').addEventListener('click', () => {
    endPreview(); allNotesOff();
    state.output = 'internal';
    $('output').value = 'internal';
    syncSynthTab();
  });
  let saved = 'seq';
  try { saved = localStorage.getItem(TAB_KEY) || 'seq'; } catch { /* ignore */ }
  try { // 'drums' used to mean the drum sequencer tab
    if (saved === 'drums' && !localStorage.getItem('hexseq.tab.v2')) saved = 'seq';
    localStorage.setItem('hexseq.tab.v2', '1');
  } catch { /* ignore */ }
  showTab(saved);
  syncSynthTabLabels();
}

function syncSettingsUI() {
  $('bpm').value = state.bpm;
  $('seed').value = state.seed;
  $('randSeed').checked = state.randomizeSeed;
  $('maxPh').value = state.maxPlayheads;
  $('merge').checked = state.merge;
  $('playInfo').textContent = `${state.bpm} BPM`;
}

function onKey(e) {
  if (PLAY_MODE && e.key !== ' ') return;
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  if (e.ctrlKey || e.metaKey) {
    // Ctrl+C / X / V are handled by the copy/cut/paste events
    switch (e.key.toLowerCase()) {
      case 'z': e.preventDefault(); e.shiftKey ? redo() : undo(); break;
      case 'y': e.preventDefault(); redo(); break;
      case 'a': e.preventDefault(); selectAll(); break;
    }
    return;
  }
  switch (e.key) {
    case ' ':
      e.preventDefault();
      transport.playing ? stop() : play();
      return;
    case 'f': case 'F':
      fitView();
      return;
    case 'Escape':
      if (pasteState) { cancelPaste(); return; }
      if (drag?.active) { drag = null; renderOverlay(); commit(); return; }
      clearSelection(); commit();
      return;
  }
  const c = selectedCell();
  if (!c) return;
  if (/^[1-7]$/.test(e.key) && isDrumCell(c)) { toggleDrum(c, DRUM_IDS[+e.key - 1]); return; }
  switch (e.key) {
    case 'ArrowUp':
    case 'ArrowDown': {
      e.preventDefault();
      const step = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1);
      // changes each cell's pitch value: scale steps or the static note
      for (const cell of selectedCells()) {
        if (cell.pitch === 'abs') cell.note = Math.min(127, Math.max(0, cell.note + step));
        else cell.step = Math.min(24, Math.max(-24, cell.step + (e.shiftKey ? Math.sign(step) * 5 : step)));
        cell.rest = false;
        cell.hold = false;
      }
      commit(); preview(c);
      break;
    }
    case 'r': case 'R': {
      const rest = !c.rest;
      for (const cell of selectedCells()) { cell.rest = rest; if (rest) cell.hold = false; }
      commit();
      break;
    }
    case 'h': case 'H': {
      const hold = !c.hold;
      for (const cell of selectedCells()) { cell.hold = hold; if (hold) cell.rest = false; }
      commit();
      break;
    }
    case 's': case 'S': c.start = !c.start; commit(); break;
    case 'Delete': case 'Backspace': e.preventDefault(); deleteSelection(); break;
  }
}

// ---------------------------------------------------------------------------
// Output routing

const nowSec = () => performance.now() / 1000;

function ensureAudio() {
  if (!audioCtx) {
    audioCtx = new AudioContext({ latencyHint: 'interactive' });
    rack = new SynthRack(audioCtx);
    rack.applySettings(state.synthSettings);
    rack.setTempo(state.bpm); // delay time follows the tempo
    // The Synth tab's controls; changes are saved with the pattern
    synthUI = mountSynthUI({ synth: $('synthUI'), drums: $('drumUI'), fx: $('fxUI') }, rack, {
      onChange: settings => { state.synthSettings = settings; saveLocal(); syncSynthTabLabels(); },
      onActivity: flashTabLed,
    });
    if (bottomTab.startsWith('synth')) synthUI.select(+bottomTab.slice(5));
    syncSynthTabLabels();
    $('synthStart').hidden = true;
  }
  // iPhone: play even when the ring/silent switch is on silent
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older Safari */ }
  if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
  transport.audioOffset = audioCtx.currentTime - nowSec();
}

// After a break the audio may be suspended, or the output device may need a
// moment to wake up; its clock then stands still for a while. Scheduling
// against a frozen clock makes the first notes come late and rushed, so wait
// until the clock really runs (normally a few tens of ms, at most 1.5 s).
async function audioClockReady() {
  if (!audioCtx) return;
  if (audioCtx.state !== 'running') {
    try { await audioCtx.resume(); } catch { /* ignore */ }
  }
  const start = performance.now();
  let lastCT = audioCtx.currentTime, lastNow = start, good = 0;
  while (performance.now() - start < 1500) {
    await new Promise(r => setTimeout(r, 25));
    const ct = audioCtx.currentTime, now = performance.now();
    const rate = (ct - lastCT) / ((now - lastNow) / 1000);
    good = rate > 0.6 && rate < 1.4 ? good + 1 : 0;
    lastCT = ct; lastNow = now;
    if (good >= 2) break;
  }
  transport.audioOffset = audioCtx.currentTime - nowSec();
}

// timeSec is on the performance.now() clock, in seconds
function sendMidi(bytes, timeSec) {
  const out = state.output;
  if (out === 'internal') {
    if (rack) rack.handleMidi(bytes, timeSec + transport.audioOffset);
  } else {
    const port = midiAccess?.outputs.get(out);
    if (port) port.send(bytes, Math.max(0, timeSec * 1000));
  }
}

function allNotesOff(at = nowSec()) {
  for (let ch = 0; ch < RACK_SIZE; ch++) {
    sendMidi([0xB0 | ch, 123, 0], at);
    sendMidi([0xE0 | ch, 0, 64], at);   // pitch bend centre
    sendMidi([0xB0 | ch, 1, 0], at);    // mod wheel off
  }
}

// Channel a cell's preview plays on: its own for start cells, otherwise the
// first start cell's (a relative path's real channel depends on the playhead).
const DRUM_NOTE_OF = { kick: 36, snare: 38, clap: 39, chh: 42, ohh: 46, perc: 37, crash: 49 };
function previewChannel(c) {
  if (c.start) return (c.channel || 1) - 1;
  const s = [...state.cells.values()].find(x => x.start);
  return ((s?.channel) || 1) - 1;
}

// Audition a cell's note while editing. Only one preview note sounds at a
// time: a new preview first ends the previous one, so fast edits never leave
// a note without its note-off.
let preview_ = null; // { ch, note, timer }
function endPreview() {
  if (!preview_) return;
  clearTimeout(preview_.timer);
  sendMidi([0x80 | preview_.ch, preview_.note, 0], nowSec());
  preview_ = null;
}
function preview(c) {
  if (isDrumCell(c)) { // play its drums
    if (transport.playing || !c.drums?.length) return;
    if (state.output === 'internal') ensureAudio();
    const vel = c.velRel ? Math.min(127, Math.max(1, 100 + (c.velStep | 0))) : c.vel;
    const t = nowSec();
    for (const id of c.drums) sendMidi([0x99, DRUM_NOTE_OF[id], vel], t);
    return;
  }
  const note = nominalNote(c);
  if (transport.playing || note === null) return;
  if (state.output === 'internal') ensureAudio();
  endPreview();
  const ch = previewChannel(c);
  const vel = c.velRel ? Math.min(127, Math.max(1, 100 + (c.velStep | 0))) : c.vel;
  sendMidi([0x90 | ch, note, vel], nowSec());
  preview_ = { ch, note, timer: setTimeout(endPreview, 220) };
}

async function initMidi() {
  if (!navigator.requestMIDIAccess) return;
  try {
    midiAccess = await navigator.requestMIDIAccess();
    const refresh = () => {
      const sel = $('output');
      for (const o of [...sel.options]) if (o.dataset.port) o.remove();
      for (const port of midiAccess.outputs.values()) {
        const opt = new Option(`MIDI: ${port.name}`, port.id);
        opt.dataset.port = '1';
        sel.add(opt);
      }
      sel.value = state.output;
      if (sel.value !== state.output) { state.output = 'internal'; sel.value = 'internal'; }
    };
    midiAccess.onstatechange = refresh;
    refresh();
  } catch { /* MIDI permission denied or unsupported */ }
}

// ---------------------------------------------------------------------------
// Transport

const ticksPerSec = () => (state.bpm / 60) * engine.ppq;
const tickToTime = t => transport.anchorTime + (t - transport.anchorTick) / ticksPerSec();
const timeToTick = s => Math.floor(transport.anchorTick + (s - transport.anchorTime) * ticksPerSec());

async function play() {
  if (!engine || transport.playing || transport.starting) return;
  engine.sync(state.cells.values(), state);
  if (![...state.cells.values()].some(c => c.start) && !engine.drumsAudible()) {
    setStatus('Nothing to play: add a start cell (select a cell, press S) or some drum steps.');
    return;
  }
  ensureAudio();
  endPreview();
  transport.starting = true;
  setStatus('Starting audio…');
  await audioClockReady();
  transport.starting = false;
  if (state.randomizeSeed) {
    state.seed = 1 + Math.floor(Math.random() * 2 ** 31 - 1);
    $('seed').value = state.seed;
  }
  // every play starts from the saved sounds (cells may have moved them), and
  // relative changes in cells start from those values
  if (rack) {
    rack.applySettings(state.synthSettings);
    synthUI?.refresh();
    engine.setCCInit(rack.ccStartValues());
  }
  engine.sync(state.cells.values(), state);
  engine.start(state.seed);
  transport.anchorTick = 0;
  transport.anchorTime = nowSec() + 0.06;
  transport.renderedTick = 0;
  transport.lastEventTime = transport.anchorTime;
  transport.playing = true;
  visQueue.length = 0;
  playheads.clear();
  playheadsDirty = true;
  schedule();
  transport.timer = setInterval(schedule, TICK_MS);
  $('play').textContent = '■ Stop';
  document.body.classList.add('playing');
  setStatus('Playing');
}

function schedule() {
  if (!transport.playing) return;
  if (audioCtx) {
    // keep the performance.now -> AudioContext mapping fresh: smooth out small
    // jitter, but follow real jumps (audio glitch, device change) at once
    const off = audioCtx.currentTime - nowSec();
    const err = off - transport.audioOffset;
    transport.audioOffset += Math.abs(err) > 0.02 ? err : err * 0.1;
  }
  const toTick = timeToTick(nowSec() + LOOKAHEAD);
  if (toTick > transport.renderedTick) {
    const events = engine.render(toTick);
    transport.renderedTick = toTick;
    for (const e of events) {
      const t = tickToTime(e.tick);
      transport.lastEventTime = Math.max(transport.lastEventTime, t);
      if (e.kind === EVENT_MIDI) {
        sendMidi(midiBytes(e), t);
        if ((e.a & 0xF0) === 0x90 && e.c > 0 && (e.a & 0x0F) === state.drums.channel - 1)
          visQueue.push({ t, type: 'drum', note: e.b });
      } else if (e.kind === EVENT_ENTER) {
        visQueue.push({ t, type: 'enter', id: e.a, q: e.b, r: e.c, note: e.d, left: e.e, ch: e.f });
      } else if (e.kind === EVENT_END) {
        visQueue.push({ t, type: 'end', id: e.a });
      }
    }
  }
  if (engine.activePlayheads() === 0 && engine.pending() === 0 && !engine.drumsAudible()
      && nowSec() > transport.lastEventTime + 0.05) {
    stop({ finished: true });
  }
}

function midiBytes(e) {
  return [e.a, e.b, e.c];
}

function stop({ finished = false } = {}) {
  if (!transport.playing) return;
  clearInterval(transport.timer);
  transport.playing = false;
  const t = nowSec();
  for (const e of engine.stop(transport.renderedTick)) if (e.kind === EVENT_MIDI) sendMidi(midiBytes(e), t);
  // Events up to LOOKAHEAD ahead are already scheduled downstream; silence
  // now and again just after that window.
  allNotesOff(t);
  allNotesOff(t + LOOKAHEAD + 0.02);
  visQueue.length = 0;
  playheads.clear();
  playheadsDirty = true;
  // back to the saved sounds, after the last scheduled notes
  if (rack) setTimeout(() => { if (!transport.playing) { rack.applySettings(state.synthSettings); synthUI?.refresh(); } }, (LOOKAHEAD + 0.05) * 1000);
  $('play').textContent = '▶ Play';
  document.body.classList.remove('playing');
  setStatus(finished ? 'Finished (all playheads ended)' : 'Stopped');
}

function setTempo(bpm) {
  if (transport.playing) {
    // re-anchor at the last rendered tick so already-scheduled events stay valid
    const t = tickToTime(transport.renderedTick);
    transport.anchorTick = transport.renderedTick;
    transport.anchorTime = t;
  }
  state.bpm = bpm;
  $('bpm').value = bpm;
  rack?.setTempo(bpm);
  saveLocal();
}

// ---------------------------------------------------------------------------
// Drum matrix

const drumGrid = $('drumGrid');
let drumPaint = null;     // { value } while dragging across cells
let drumNowStep = -1;

function renderDrums() {
  const d = state.drums;
  drumGrid.style.gridTemplateColumns = `110px 26px 64px repeat(${d.steps}, minmax(0, 1fr))`;
  drumGrid.replaceChildren();
  d.tracks.forEach((tr, ti) => {
    const name = document.createElement('button');
    name.className = 'dname';
    name.textContent = tr.name;
    name.title = `Note ${tr.note} — click to hear`;
    name.addEventListener('click', () => auditionDrum(tr));

    const mute = document.createElement('button');
    mute.className = 'dmute' + (tr.mute ? ' on' : '');
    mute.textContent = 'M';
    mute.title = 'Mute';
    mute.addEventListener('click', () => { tr.mute = !tr.mute; commit({ redrawPanel: false }); });

    const level = document.createElement('input');
    Object.assign(level, { type: 'range', min: 0, max: 127, value: tr.level, title: 'Level' });
    level.className = 'dlevel';
    level.addEventListener('input', () => { tr.level = +level.value; });
    level.addEventListener('change', () => commit({ redrawPanel: false }));

    drumGrid.append(name, mute, level);
    for (let s = 0; s < d.steps; s++) {
      const cell = document.createElement('div');
      cell.className = 'dcell';
      cell.dataset.track = ti;
      cell.dataset.step = s;
      if (s % 4 === 0 && s > 0) cell.classList.add('dsep');
      if (Math.floor(s / 4) % 2 === 0) cell.classList.add('beat');
      paintDrumCell(cell, tr.steps[s]);
      drumGrid.appendChild(cell);
    }
  });
  drumNowStep = -1;
  renderDrumLeds();
}

function paintDrumCell(cell, v) {
  cell.classList.toggle('on', v > 0 && v < 127);
  cell.classList.toggle('accent', v >= 127);
  const tr = state.drums.tracks[+cell.dataset.track];
  cell.style.opacity = tr.mute && v > 0 ? 0.35 : '';
}

function setDrumStep(cell, value) {
  const tr = state.drums.tracks[+cell.dataset.track];
  tr.steps[+cell.dataset.step] = value;
  paintDrumCell(cell, value);
  if (engine) engine.syncDrums(state.drums); // hear it right away while playing
}

function bindDrums() {
  drumGrid.addEventListener('pointerdown', e => {
    const cell = e.target.closest('.dcell');
    if (!cell || e.button !== 0) return;
    e.preventDefault();
    const cur = state.drums.tracks[+cell.dataset.track].steps[+cell.dataset.step];
    let value;
    if (e.shiftKey) value = cur >= 127 ? 100 : 127;
    else value = cur > 0 ? 0 : 100;
    drumPaint = { value };
    setDrumStep(cell, value);
  });
  drumGrid.addEventListener('pointerover', e => {
    if (!drumPaint) return;
    const cell = e.target.closest('.dcell');
    if (cell) setDrumStep(cell, drumPaint.value);
  });
  window.addEventListener('pointerup', () => {
    if (!drumPaint) return;
    drumPaint = null;
    commit({ redrawPanel: false });
  });

  $('dEnabled').addEventListener('change', () => { state.drums.enabled = $('dEnabled').checked; commit({ redrawPanel: false }); });
  $('dSteps').addEventListener('change', () => { state.drums.steps = +$('dSteps').value; commit({ redrawPanel: false }); });
  $('dSwing').addEventListener('input', () => {
    state.drums.swing = +$('dSwing').value;
    $('oSwing').textContent = state.drums.swing + '%';
    if (engine) engine.syncDrums(state.drums);
  });
  $('dSwing').addEventListener('change', () => commit({ redrawPanel: false }));
  $('dChannel').addEventListener('change', () => {
    state.drums.channel = clampInt($('dChannel').value, 1, 16, 10);
    commit({ redrawPanel: false });
  });
  $('dBeats').addEventListener('click', openBeatDialog);
  $('dMin').addEventListener('click', () => setDrumsMinimized(!$('drums').classList.contains('minimized')));
  let min = false;
  try { min = localStorage.getItem(DRUMS_MIN_KEY) === '1'; } catch { /* ignore */ }
  setDrumsMinimized(min);
  $('dClear').addEventListener('click', () => {
    for (const tr of state.drums.tracks) tr.steps.fill(0);
    commit({ redrawPanel: false });
  });
  syncDrumBar();
}

function syncDrumBar() {
  const d = state.drums;
  $('dEnabled').checked = d.enabled;
  $('dSteps').value = String(d.steps);
  $('dSwing').value = d.swing;
  $('oSwing').textContent = d.swing + '%';
  $('dChannel').value = d.channel;
}

let auditionOff = 0;
function auditionDrum(tr) {
  if (state.output === 'internal') ensureAudio();
  const ch = state.drums.channel - 1, t = nowSec();
  sendMidi([0x90 | ch, tr.note, 110], t);
  clearTimeout(auditionOff);
  auditionOff = setTimeout(() => sendMidi([0x80 | ch, tr.note, 0], nowSec()), 100);
}

// ---- Beats… popup -------------------------------------------------------------------
function beatPreview(beat) {
  // 16 x 7 dots, like a tiny drum matrix
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = document.createElementNS(NS, 'svg');
  svgEl.setAttribute('viewBox', '0 0 160 70');
  svgEl.classList.add('beatpreview');
  for (let ti = 0; ti < 7; ti++) {
    const steps = beatSteps(beat, ti);
    for (let s = 0; s < 16; s++) {
      const c = document.createElementNS(NS, 'rect');
      Object.entries({ x: s * 10 + 1, y: ti * 10 + 1, width: 8, height: 8, rx: 2.5 })
        .forEach(([k, v]) => c.setAttribute(k, v));
      c.setAttribute('class', steps[s] >= 127 ? 'acc' : steps[s] > 0 ? 'on' : (Math.floor(s / 4) % 2 ? 'off' : 'off beat'));
      svgEl.appendChild(c);
    }
  }
  return svgEl;
}

function openBeatDialog() {
  const grid = $('beatGrid');
  if (!grid.children.length) {
    for (const beat of BEATS) {
      const b = document.createElement('button');
      b.className = 'beatcard';
      const name = document.createElement('b');
      name.textContent = beat.name;
      const bpm = document.createElement('small');
      bpm.textContent = beat.bpm ? `${beat.bpm} BPM${beat.swing ? ` · swing ${beat.swing}%` : ''}` : 'clear all steps';
      b.append(name, bpm, beatPreview(beat));
      b.addEventListener('click', () => { applyBeat(beat); $('beatDialog').close(); });
      grid.appendChild(b);
    }
  }
  $('beatDialog').showModal();
}

function applyBeat(beat) {
  state.drums.tracks.forEach((tr, ti) => {
    const steps = beatSteps(beat, ti);
    // 16 steps, repeated for 32-step mode
    tr.steps = Array.from({ length: DRUM_STEP_SLOTS }, (_, i) => steps[i % 16]);
  });
  state.drums.swing = beat.swing;
  if (beat.bpm && $('beatTempo').checked) setTempo(beat.bpm);
  syncDrumBar();
  commit({ redrawPanel: false });
  setStatus(`Drums: ${beat.name}`);
}

// ---- minimized drum view: time + a light per track, no interaction -------------
const DRUMS_MIN_KEY = 'hexseq.drumsMin';
const drumHits = [];        // track index -> time of the last hit (performance.now seconds)
let drumLeds = [];          // mini view lights
let drumNames = [];         // name buttons in the full view

function drumHit(note, now) {
  state.drums.tracks.forEach((tr, i) => { if (tr.note === note) drumHits[i] = now; });
}

function setDrumsMinimized(min) {
  if (PLAY_MODE) min = true;
  $('drums').classList.toggle('minimized', min);
  $('dMin').textContent = min ? '▸' : '▾';
  $('dMin').title = min ? 'Expand the bottom pane' : 'Minimize the bottom pane';
  if (!PLAY_MODE) try { localStorage.setItem(DRUMS_MIN_KEY, min ? '1' : '0'); } catch { /* ignore */ }
}

function renderDrumLeds() {
  const box = $('dLeds');
  box.replaceChildren();
  drumLeds = state.drums.tracks.map(tr => {
    const d = document.createElement('span');
    d.className = 'dled' + (tr.mute ? ' muted' : '');
    const dot = document.createElement('i');
    d.append(dot, tr.name);
    box.appendChild(d);
    return d;
  });
  drumNames = [...drumGrid.querySelectorAll('.dname')];
}

const fmtClock = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
let lastTimeText = '';
function updateDrumActivity(now) {
  const flashing = i => now - (drumHits[i] ?? -9) < 0.11;
  const min = $('drums').classList.contains('minimized');
  if (min) {
    drumLeds.forEach((d, i) => d.classList.toggle('on', flashing(i)));
    let text = '–';
    if (transport.playing && engine) {
      const tick = Math.max(0, timeToTick(now));
      const bar = Math.floor(tick / (engine.ppq * 4)) + 1;
      const beat = Math.floor((tick % (engine.ppq * 4)) / engine.ppq) + 1;
      const six = Math.floor((tick % engine.ppq) / (engine.ppq / 4)) + 1;
      text = `${bar}.${beat}.${six}  ${fmtClock(Math.max(0, now - transport.anchorTime))}`;
    } else if (!state.drums.enabled) text = 'off';
    if (text !== lastTimeText) { $('dTime').textContent = text; lastTimeText = text; }
  } else {
    drumNames.forEach((b, i) => b.classList.toggle('hit', flashing(i)));
  }
}

// Highlights the step column that is sounding now.
function updateDrumPosition() {
  let step = -1;
  if (transport.playing && engine && state.drums.enabled) {
    const tick = timeToTick(nowSec());
    if (tick >= 0) step = Math.floor(tick / (engine.ppq / 4)) % state.drums.steps;
  }
  if (step === drumNowStep) return;
  drumNowStep = step;
  for (const c of drumGrid.querySelectorAll('.dcell.now')) c.classList.remove('now');
  if (step >= 0) for (const c of drumGrid.querySelectorAll(`.dcell[data-step="${step}"]`)) c.classList.add('now');
}

// ---------------------------------------------------------------------------
// Animation

function frame() {
  const now = nowSec();
  while (visQueue.length && visQueue[0].t <= now) {
    const v = visQueue.shift();
    if (v.type === 'drum') { drumHit(v.note, now); continue; }
    if (v.type === 'enter') { playheads.set(v.id, { q: v.q, r: v.r, note: v.note, left: v.left, ch: v.ch }); flashCell(v.q, v.r, v.ch + 1); }
    else playheads.delete(v.id);
    playheadsDirty = true;
  }
  if (playheadsDirty) { renderPlayheads(); playheadsDirty = false; }
  updateDrumPosition();
  updateDrumActivity(now);
  requestAnimationFrame(frame);
}

function setStatus(text) { $('status').textContent = text; }

// ---------------------------------------------------------------------------
// Boot

// ---------------------------------------------------------------------------
// Sharing by link

const BACKUP_KEY = 'hexseq.pattern.backup';

async function openShareDialog() {
  try {
    const link = await makeShareLink(serialize());
    $('shareLink').value = link;
    const kb = (link.length / 1024).toFixed(1);
    $('shareInfo').textContent = link.length > 8000
      ? `The link is long (${kb} KB of text). It works in browsers, but some chat apps cut long links; if so, use 💾 Save and send the file.`
      : `Link length: ${link.length} characters.`;
    $('shareCopy').textContent = 'Copy';
    $('shareDialog').showModal();
    $('shareLink').select();
  } catch (err) {
    setStatus(`Couldn't make a share link: ${err.message}`);
  }
}

async function copyShareLink() {
  const link = $('shareLink').value;
  try { await navigator.clipboard.writeText(link); }
  catch { $('shareLink').select(); document.execCommand?.('copy'); }
  $('shareCopy').textContent = 'Copied!';
}

function showToast(text, actionLabel, action) {
  $('toastText').textContent = text;
  $('toastAction').hidden = !actionLabel;
  $('toastAction').textContent = actionLabel || '';
  $('toastAction').onclick = () => { hideToast(); action?.(); };
  $('toast').hidden = false;
}
function hideToast() { $('toast').hidden = true; }

// Opens a shared pattern from the URL, if there is one. The pattern that was
// open before is kept as a backup that one click restores.
async function openSharedFromUrl() {
  let data;
  try {
    data = await readSharedPattern();
  } catch {
    clearShareFragment();
    showToast('This share link looks broken or incomplete, so nothing was loaded.');
    return false;
  }
  if (!data) return false;
  if (PLAY_MODE) {
    try { deserialize(data); } catch (err) { showToast(`Couldn't open the shared pattern: ${err.message}`); return false; }
    syncSettingsUI();
    syncDrumBar();
    commit();
    viewTouched = false;
    fitView({ save: false });
    updateViewBox();
    return true;
  }
  try { localStorage.setItem(BACKUP_KEY, JSON.stringify(serialize())); } catch { /* ignore */ }
  try {
    deserialize(data);
  } catch (err) {
    clearShareFragment();
    showToast(`Couldn't open the shared pattern: ${err.message}`);
    return false;
  }
  clearShareFragment();
  syncSettingsUI();
  syncDrumBar();
  commit();
  fitView();
  showToast('Opened a shared creation.', 'Restore my previous pattern', restoreBackup);
  return true;
}

function restoreBackup() {
  try {
    const raw = localStorage.getItem(BACKUP_KEY);
    if (!raw) return;
    if (transport.playing) stop();
    deserialize(JSON.parse(raw));
    syncSettingsUI();
    syncDrumBar();
    commit();
    updateViewBox();
    setStatus('Your previous pattern is back.');
  } catch (err) {
    setStatus(`Couldn't restore: ${err.message}`);
  }
}

function bindShare() {
  $('share').addEventListener('click', openShareDialog);
  $('shareCopy').addEventListener('click', copyShareLink);
  $('toastClose').addEventListener('click', hideToast);
  // a share link pasted into the address bar while the app is open
  window.addEventListener('hashchange', () => {
    if (transport.playing) stop();
    openSharedFromUrl();
  });
}

function setupPlayView() {
  fitView({ save: false });
  updateViewBox();
  // keep the current link (with the creation in it) when switching to the editor
  $('editAnyway').addEventListener('click', e => {
    e.preventDefault();
    location.href = location.pathname + '?edit' + location.hash;
  });
}

// Small debug hook for the browser console (and tests)
window.beequencer = window.hexseq = {
  get audioCtx() { return audioCtx; }, get rack() { return rack; }, transport, state,
};

async function boot() {
  if (!loadLocal()) loadDemo();
  lastSnapshot = snapshotCells();
  syncSettingsUI();
  bindPanel();
  bindDrums();
  bindTabs();
  bindShare();
  renderGrid();
  updateViewBox();
  renderDrums();
  renderPanel();
  requestAnimationFrame(frame);
  if (PLAY_MODE) setupPlayView();
  await openSharedFromUrl();
  try {
    engine = await loadEngine();
    engine.sync(state.cells.values(), state);
    $('play').disabled = false;
    setStatus(`Engine v${engine.version} ready (C++/WASM, ${engine.ppq} PPQ). Space = play/stop.`);
  } catch (err) {
    setStatus(`Engine failed to load: ${err.message}. Serve the folder over http (see README).`);
    console.error(err);
  }
  initMidi();
}

boot();
