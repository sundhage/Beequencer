// Controls for a SynthRack: Synth 1 | 2 | 3 selector, presets, all sound
// parameters of the selected synth (in collapsible sections), live meters and a
// keyboard, the drum kit, global effects and a MIDI log. Used by the standalone
// synth page and by the sequencer's Synth tab. Saving is up to the caller:
// onChange(settings) gets the rack's full settings after every change.

import { DRUM_VOICES } from './drums.js';
import { RACK_SIZE, WAVES, FILTER_TYPES, LFO_SHAPES, DELAY_DIVS, DEFAULT_PARAMS, presetParams } from './synth.js';
import { FACTORY_PRESETS, loadUserPresets, saveUserPreset, deleteUserPreset } from './presets.js';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = n => NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 1);
export const SYNTH_COLORS = ['#ffcc33', '#4fd1c5', '#f687b3'];

// ---- formatting helpers ------------------------------------------------------
const ms = v => (v >= 1 ? `${v.toFixed(2)}s` : `${Math.round(v * 1000)}ms`);
const hz = v => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);
const pct = v => `${Math.round(v * 100)}%`;
const num = d => v => (+v).toFixed(d);
const cents = v => `${Math.round(v)}c`;
const semis = v => (v > 0 ? `+${v}` : `${v}`) + 'st';
const panFmt = v => (Math.abs(v) < 0.02 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`);

// [key, label, min, max, step, format, scale] or [key, label, 'select', options]
const SECTIONS = [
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

const FX_ITEMS = [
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

const KIT_ITEMS = [
  ['kitVolume', 'Kit volume', 0, 1.5, 0.01, pct],
  ['kitReverb', 'Reverb send', 0, 1, 0.01, pct],
  ['kitDelay', 'Delay send', 0, 1, 0.01, pct],
];

const TEMPLATE = `
  <div class="rackpick" data-r="pick"></div>

  <section class="card">
    <h3 data-r="soundTitle">Sound</h3>
    <div class="presetrow">
      <select data-r="preset" title="Preset"></select>
      <button data-r="savePreset" title="Save the current sound as your own preset">Save…</button>
      <button data-r="delPreset" title="Delete this preset (your own presets only)">Delete</button>
    </div>
    <div data-r="sections"></div>
  </section>

  <section class="card">
    <h3 data-r="liveTitle">Live</h3>
    <div class="ctl"><span>Mod wheel</span><div class="meter"><div data-r="mMod"></div></div><output data-r="vMod">0</output></div>
    <div class="ctl"><span>Pitch bend</span><div class="meter center"><div data-r="mBend"></div></div><output data-r="vBend">0</output></div>
    <div class="ctl"><span>Brightness (74)</span><div class="meter"><div data-r="mBright"></div></div><output data-r="vBright">64</output></div>
    <div class="ctl"><span>Volume (7)</span><div class="meter"><div data-r="mVol"></div></div><output data-r="vVol">100</output></div>
    <div class="row bigs">
      <div><div class="hint">Velocity</div><div data-r="vVel" class="big">–</div></div>
      <div><div class="hint">Note</div><div data-r="vNote" class="big">–</div></div>
      <div><div class="hint">Voices</div><div data-r="vVoices" class="big">0</div></div>
      <div><div class="hint">Sustain</div><div data-r="vSus" class="big">off</div></div>
    </div>
  </section>

  <section class="card play">
    <h3 data-r="playTitle">Play</h3>
    <div class="keys" data-r="keys"></div>
    <div class="ctl"><span>Mod wheel</span><input data-r="manMod" type="range" min="0" max="127" value="0"><output data-r="oManMod">0</output></div>
    <div class="ctl"><span>Pitch bend</span><input data-r="manBend" type="range" min="-8192" max="8191" value="0"><output data-r="oManBend">0</output></div>
    <div class="ctl"><span>Velocity</span><input data-r="manVel" type="range" min="1" max="127" value="100"><output data-r="oManVel">100</output></div>
  </section>

  <section class="card">
    <h3>Effects (all synths + drums)</h3>
    <div data-r="fx"></div>
  </section>

  <section class="card">
    <h3>Drums (MIDI channel 10)</h3>
    <div data-r="pads" class="pads"></div>
    <div data-r="kit"></div>
  </section>

  <section class="card logcard">
    <h3>MIDI log</h3>
    <div data-r="log" class="log"></div>
  </section>
`;

// One control row; returns { set(value) } to show a value.
function makeControl(spec, onInput, onCommit) {
  const [key, label, a, b, step, fmt, scale] = spec;
  const row = document.createElement('div');
  row.className = 'ctl';
  const lab = document.createElement('span');
  lab.textContent = label;
  row.appendChild(lab);

  if (a === 'select') {
    const sel = document.createElement('select');
    for (const o of b) sel.add(new Option(o, o));
    sel.addEventListener('change', () => { onInput(key, sel.value); onCommit(); });
    row.append(sel, document.createElement('span'));
    return { row, set: v => { sel.value = v; } };
  }
  if (a === 'check') {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    const holder = document.createElement('span');
    holder.appendChild(cb);
    cb.addEventListener('change', () => { onInput(key, cb.checked); onCommit(); });
    row.append(holder, document.createElement('span'));
    return { row, set: v => { cb.checked = !!v; } };
  }

  const min = a, max = b;
  const log = scale === 'log';
  const inp = document.createElement('input');
  inp.type = 'range';
  const out = document.createElement('output');
  if (log) Object.assign(inp, { min: 0, max: 1000, step: 1 });
  else Object.assign(inp, { min, max, step });
  const toValue = x => (log ? min * Math.pow(max / min, x / 1000) : x);
  const toSlider = v => (log ? (1000 * Math.log(Math.max(min, v) / min)) / Math.log(max / min) : v);
  inp.addEventListener('input', () => {
    let v = toValue(+inp.value);
    if (log) v = +v.toPrecision(3);
    out.textContent = fmt(v);
    onInput(key, v);
  });
  inp.addEventListener('change', onCommit);
  inp.addEventListener('dblclick', () => { // double-click: back to the default
    const d = DEFAULT_PARAMS[key];
    if (d === undefined) return;
    inp.value = toSlider(d); out.textContent = fmt(d); onInput(key, d); onCommit();
  });
  row.append(inp, out);
  return { row, set: v => { inp.value = toSlider(v); out.textContent = fmt(v); } };
}

function makeSection(title, open = true) {
  const d = document.createElement('details');
  d.className = 'psec';
  d.open = open;
  const s = document.createElement('summary');
  s.textContent = title;
  d.appendChild(s);
  return d;
}

export function mountSynthUI(root, rack, { onActivity, onChange } = {}) {
  root.innerHTML = TEMPLATE;
  const R = name => root.querySelector(`[data-r="${name}"]`);
  const ctx = rack.ctx;
  let sel = 0;
  const synth = () => rack.synths[sel];
  const changed = () => onChange?.(rack.getSettings());

  // ---- synth selector -----------------------------------------------------------
  const pickButtons = [], leds = [];
  for (let i = 0; i < RACK_SIZE; i++) {
    const b = document.createElement('button');
    b.className = 'rackbtn';
    b.style.setProperty('--synth', SYNTH_COLORS[i]);
    const led = document.createElement('span');
    led.className = 'led';
    const name = document.createElement('span');
    name.textContent = `Synth ${i + 1}`;
    const sub = document.createElement('small');
    sub.dataset.presetLabel = i;
    b.append(led, name, sub);
    b.addEventListener('click', () => select(i));
    R('pick').appendChild(b);
    pickButtons.push(b);
    leds.push(led);
  }

  // ---- sound sections -----------------------------------------------------------
  const controls = new Map();
  const markEdited = () => {
    const n = rack.presetNames[sel] || '';
    if (n && !n.endsWith(' (edited)')) rack.presetNames[sel] = `${n} (edited)`;
    refreshPresetUI();
  };
  const onParam = (key, v) => { synth().setParam(key, v); };
  const onParamCommit = () => { markEdited(); changed(); };
  SECTIONS.forEach((sec, i) => {
    const d = makeSection(sec.title, i < 3 || sec.title === 'Amp envelope' || sec.title === 'Output');
    for (const spec of sec.items) {
      const c = makeControl(spec, onParam, onParamCommit);
      d.appendChild(c.row);
      controls.set(spec[0], c);
    }
    R('sections').appendChild(d);
  });

  // ---- presets --------------------------------------------------------------------
  const presetSel = R('preset');
  function refreshPresetUI() {
    const current = rack.presetNames[sel] || '';
    const user = loadUserPresets();
    presetSel.replaceChildren();
    const known = FACTORY_PRESETS.some(p => p.name === current) || user.some(p => p.name === current);
    if (!known) presetSel.add(new Option(current || '(custom)', '__current'));
    const gf = document.createElement('optgroup'); gf.label = 'Factory';
    for (const p of FACTORY_PRESETS) gf.appendChild(new Option(p.name, `f:${p.name}`));
    presetSel.appendChild(gf);
    if (user.length) {
      const gu = document.createElement('optgroup'); gu.label = 'My presets';
      for (const p of user) gu.appendChild(new Option(p.name, `u:${p.name}`));
      presetSel.appendChild(gu);
    }
    presetSel.value = !known ? '__current'
      : FACTORY_PRESETS.some(p => p.name === current) ? `f:${current}` : `u:${current}`;
    R('delPreset').disabled = !user.some(p => p.name === current);
    for (let i = 0; i < RACK_SIZE; i++) {
      const lab = root.querySelector(`[data-preset-label="${i}"]`);
      if (lab) lab.textContent = rack.presetNames[i] || `ch ${i + 1}`;
    }
  }
  presetSel.addEventListener('change', () => {
    const v = presetSel.value;
    if (v === '__current') return;
    const name = v.slice(2);
    const params = v.startsWith('f:')
      ? presetParams(name)
      : { ...DEFAULT_PARAMS, ...(loadUserPresets().find(p => p.name === name)?.params || {}) };
    synth().applyParams(params);
    rack.presetNames[sel] = name;
    refresh();
    changed();
    // short audition
    rack.handleMidi([0x90 | sel, 60, 100]);
    setTimeout(() => rack.handleMidi([0x80 | sel, 60, 0]), 350);
  });
  R('savePreset').addEventListener('click', () => {
    const base = (rack.presetNames[sel] || '').replace(/ \(edited\)$/, '');
    const name = (prompt('Save preset as:', base) || '').trim();
    if (!name) return;
    if (FACTORY_PRESETS.some(p => p.name === name)) { alert('That name is used by a factory preset. Pick another name.'); return; }
    saveUserPreset(name, synth().soundParams());
    rack.presetNames[sel] = name;
    refreshPresetUI();
    changed();
  });
  R('delPreset').addEventListener('click', () => {
    const name = rack.presetNames[sel];
    if (!loadUserPresets().some(p => p.name === name)) return;
    if (!confirm(`Delete your preset "${name}"? The current sound stays as it is.`)) return;
    deleteUserPreset(name);
    rack.presetNames[sel] = `${name} (edited)`;
    refreshPresetUI();
    changed();
  });

  // ---- global effects & drum kit ----------------------------------------------------
  const fxControls = new Map();
  for (const sec of FX_ITEMS) {
    const d = makeSection(sec.title);
    for (const spec of sec.items) {
      const c = makeControl(spec, (k, v) => rack.setFx(k, v), changed);
      d.appendChild(c.row);
      fxControls.set(spec[0], c);
    }
    R('fx').appendChild(d);
  }
  const kitControls = new Map();
  for (const spec of KIT_ITEMS) {
    const c = makeControl(spec, (k, v) => rack.setKit(k, v), changed);
    R('kit').appendChild(c.row);
    kitControls.set(spec[0], c);
  }

  function refresh() {
    const p = synth().params;
    for (const [k, c] of controls) c.set(p[k]);
    const s = rack.getSettings();
    for (const [k, c] of fxControls) c.set(s.fx[k]);
    for (const [k, c] of kitControls) c.set(s[k]);
    refreshPresetUI();
  }

  function select(i) {
    sel = i;
    pickButtons.forEach((b, j) => b.classList.toggle('active', j === i));
    root.style.setProperty('--synth', SYNTH_COLORS[i]);
    R('soundTitle').textContent = `Sound · Synth ${i + 1}`;
    R('liveTitle').textContent = `Live · Synth ${i + 1}`;
    R('playTitle').textContent = `Play · Synth ${i + 1} (ch ${i + 1})`;
    refresh();
  }

  const play = bytes => rack.handleMidi(bytes);
  const onSel = status => status | sel;

  // ---- drum pads ----------------------------------------------------------------------
  const pads = new Map();
  for (const v of DRUM_VOICES) {
    const b = document.createElement('button');
    b.className = 'pad';
    b.textContent = v.name;
    b.title = `Note ${v.note}`;
    b.addEventListener('pointerdown', () => play([0x99, v.note, +R('manVel').value]));
    R('pads').appendChild(b);
    pads.set(v.id, b);
  }

  // ---- keyboard & controllers ---------------------------------------------------------
  const keysBox = R('keys');
  const first = 48, last = 72;
  const isBlack = n => [1, 3, 6, 8, 10].includes(n % 12);
  const whites = [];
  for (let n = first; n <= last; n++) if (!isBlack(n)) whites.push(n);
  const wWidth = 100 / whites.length;
  const keys = new Map();
  for (const n of whites) {
    const k = document.createElement('div');
    k.className = 'key'; k.dataset.note = n;
    keysBox.appendChild(k); keys.set(n, k);
  }
  for (let n = first; n <= last; n++) {
    if (!isBlack(n)) continue;
    const k = document.createElement('div');
    k.className = 'key black'; k.dataset.note = n;
    k.style.left = `calc(${(whites.indexOf(n - 1) + 1) * wWidth}% - 2.1%)`;
    keysBox.appendChild(k); keys.set(n, k);
  }
  let down = null;
  const release = () => {
    if (!down) return;
    keys.get(down.note)?.classList.remove('down');
    play([0x80 | down.ch, down.note, 0]);
    down = null;
  };
  const press = n => {
    if (down?.note === n) return;
    release();
    down = { note: n, ch: sel };
    keys.get(n)?.classList.add('down');
    play([onSel(0x90), n, +R('manVel').value]);
  };
  keysBox.addEventListener('pointerdown', e => {
    const n = +e.target.dataset.note;
    if (n) { keysBox.setPointerCapture(e.pointerId); press(n); }
  });
  keysBox.addEventListener('pointermove', e => {
    if (!down) return;
    const n = +document.elementFromPoint(e.clientX, e.clientY)?.dataset?.note;
    if (n) press(n);
  });
  keysBox.addEventListener('pointerup', release);
  keysBox.addEventListener('pointercancel', release);

  R('manMod').addEventListener('input', () => {
    R('oManMod').textContent = R('manMod').value;
    play([onSel(0xB0), 1, +R('manMod').value]);
  });
  const sendBend = v => {
    const u = v + 8192;
    R('oManBend').textContent = v;
    play([onSel(0xE0), u & 0x7F, (u >> 7) & 0x7F]);
  };
  R('manBend').addEventListener('input', () => sendBend(+R('manBend').value));
  R('manBend').addEventListener('change', () => { R('manBend').value = 0; sendBend(0); });
  R('manVel').addEventListener('input', () => { R('oManVel').textContent = R('manVel').value; });

  // ---- MIDI log + activity lights ---------------------------------------------------
  const logLines = [];
  const logEl = R('log');
  const visible = () => logEl.offsetParent !== null;
  const ledTimers = [];
  const describe = bytes => {
    const [s, d1 = 0, d2 = 0] = bytes;
    switch (s & 0xF0) {
      case 0x90: return d2 ? `NoteOn  ${noteName(d1).padEnd(4)} vel ${d2}` : `NoteOff ${noteName(d1)}`;
      case 0x80: return `NoteOff ${noteName(d1)}`;
      case 0xB0: return `CC ${d1} = ${d2}`;
      case 0xE0: return `Bend ${((d2 << 7) | d1) - 8192}`;
      default: return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ');
    }
  };
  rack.addListener((bytes, t) => {
    const delay = Math.max(0, t - ctx.currentTime) * 1000;
    setTimeout(() => {
      const ch = bytes[0] & 0x0F;
      logLines.unshift(`ch${ch + 1} ${describe(bytes)}`);
      if (logLines.length > 12) logLines.length = 12;
      if (leds[ch]) {
        leds[ch].classList.add('on');
        clearTimeout(ledTimers[ch]);
        ledTimers[ch] = setTimeout(() => leds[ch].classList.remove('on'), 90);
      }
      onActivity?.(ch);
    }, delay);
  });

  // ---- live display (only while visible) ----------------------------------------------
  const el = {};
  for (const n of ['mMod', 'vMod', 'mBend', 'vBend', 'mBright', 'vBright', 'mVol', 'vVol', 'vVel', 'vNote', 'vVoices', 'vSus'])
    el[n] = R(n);
  const frame = () => {
    rack.pollDisplay();
    if (visible()) {
      const s = synth().state;
      el.mMod.style.cssText = `left:0;width:${(s.mod / 127) * 100}%`;
      el.vMod.textContent = s.mod;
      const b = s.bendRaw / 8192;
      el.mBend.style.cssText = b >= 0 ? `left:50%;width:${b * 50}%` : `left:${50 + b * 50}%;width:${-b * 50}%`;
      el.vBend.textContent = s.bendRaw;
      el.mBright.style.cssText = `left:0;width:${(s.brightness / 127) * 100}%`;
      el.vBright.textContent = s.brightness;
      el.mVol.style.cssText = `left:0;width:${(s.volume / 127) * 100}%`;
      el.vVol.textContent = s.volume;
      el.vVel.textContent = s.lastVelocity || '–';
      el.vNote.textContent = s.lastNote == null ? '–' : noteName(s.lastNote);
      el.vVoices.textContent = s.voices;
      el.vSus.textContent = s.sustain ? 'on' : 'off';
      const now = ctx.currentTime;
      const hits = rack.state.drumHits;
      for (const [id, p] of pads) p.classList.toggle('hit', now - (hits[id] ?? -9) < 0.09);
      logEl.textContent = logLines.join('\n');
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  select(0);
  return { refresh, select };
}
