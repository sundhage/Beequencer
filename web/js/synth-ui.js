// Controls for a SynthRack, in three panes (the sequencer's bottom-pane tabs):
//  - synth: the selected synth (Synth 1 | 2 | 3 tabs call select()): presets,
//    all sound parameters, CC mappings, live meters, a keyboard and a MIDI log
//  - drums: the drum kit: pads, kit level and sends, and every drum's sound
//  - voice: the singing voice (channel 4): presets, its sound, a keyboard that
//    sings a line of syllables
//  - fx:    the effects all synths and the drums share
// Saving is up to the caller: onChange(settings) gets the rack's full settings
// after every change.

import { DRUM_VOICES } from './drums.js';
import { DEFAULT_PARAMS, FX_DEFAULTS, presetParams, normalizeCCMap } from './synth.js';
import { FACTORY_PRESETS, loadUserPresets, saveUserPreset, deleteUserPreset } from './presets.js';
import { SYNTH_SECTIONS, FX_SECTIONS, KIT_ITEMS, DRUM_SPECS, DRUM_DEFAULTS, MAPPABLE, BUILTIN_CCS,
  VOICE_SECTIONS, VOICE_DEFAULTS, VOICE_PRESETS, voiceParamCC } from './synth-params.js';
import { syllableToPhonemes } from './g2p.js';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = n => NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 1);
export const SYNTH_COLORS = ['#ffcc33', '#4fd1c5', '#f687b3'];

const SYNTH_TEMPLATE = `
  <section class="card soundcard">
    <h3 data-r="soundTitle">Sound</h3>
    <div class="presetrow">
      <select data-r="preset" title="Preset"></select>
      <button data-r="savePreset" title="Save the current sound as your own preset">Save…</button>
      <button data-r="delPreset" title="Delete this preset (your own presets only)">Delete</button>
    </div>
    <div data-r="sections"></div>
  </section>

  <section class="card ccmap">
    <h3 data-r="ccTitle">CC mapping</h3>
    <p class="hint small">A mapped CC sets that parameter across its whole range, whether it comes from a cell or the Play card. Mapping CC 1, 7, 64 or 74 replaces its usual job.</p>
    <div data-r="ccRows" class="ccrows"></div>
    <button data-r="ccAdd">+ Add mapping</button>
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

  <section class="card logcard">
    <h3>MIDI log</h3>
    <div data-r="log" class="log"></div>
  </section>
`;

const DRUMS_TEMPLATE = `
  <section class="card kitcard">
    <h3>Kit (MIDI channel 10)</h3>
    <div data-r="pads" class="pads"></div>
    <div data-r="kit"></div>
    <button data-r="kitReset" title="All drum sounds back to the original kit (levels and sends stay)">Reset drum sounds</button>
  </section>
  <div data-r="voices" class="voicecards"></div>
`;

const VOICE_TEMPLATE = `
  <section class="card soundcard">
    <h3>Sound · Voice (MIDI channel 4)</h3>
    <div class="presetrow">
      <select data-r="vPreset" title="Preset"></select>
    </div>
    <div data-r="vSections"></div>
  </section>
  <section class="card play singcard">
    <h3>Sing</h3>
    <p class="hint small">Each key sings the next syllable of this line. Cells on channel 4 each sing their own syllable.</p>
    <input data-r="vLine" class="singline" type="text" spellcheck="false" value="hel lo bee quen cer">
    <div data-r="vPh" class="hint small sylph"></div>
    <div class="keys" data-r="vKeys"></div>
    <div class="ctl"><span>Velocity</span><input data-r="vVel" type="range" min="1" max="127" value="100"><output data-r="vOVel">100</output></div>
  </section>
  <section class="card">
    <h3>Live · Voice</h3>
    <div class="row bigs">
      <div><div class="hint">Syllable</div><div data-r="vLSyl" class="big">–</div></div>
      <div><div class="hint">Note</div><div data-r="vLNote" class="big">–</div></div>
      <div><div class="hint">Voices</div><div data-r="vLVoices" class="big">0</div></div>
    </div>
    <p class="hint small">Spelling: English as it sounds (<i>hel</i>, <i>lo</i>, <i>world</i>). A syllable inside a word can start with "-" (<i>ba</i> <i>-by</i>). Phonemes in brackets: <i>[HH AH L OW]</i>. Cells on channel 4 change the voice with CC 20–35 (robot↔human 20, male↔female 21…).</p>
  </section>
`;

// One control row; returns { row, set(value) }. defaultOf(key) gives the value a
// double-click on a slider goes back to.
function makeControl(spec, onInput, onCommit, defaultOf = k => DEFAULT_PARAMS[k]) {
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
  else Object.assign(inp, { min, max, step: step || 'any' });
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
    const d = defaultOf(key);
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

function card(title, cls = '') {
  const c = document.createElement('section');
  c.className = `card ${cls}`.trim();
  const h = document.createElement('h3');
  h.textContent = title;
  c.appendChild(h);
  return c;
}

// A small keyboard of `first`..`last` in box; press(note) / release() are called
function makeKeys(box, first, last, press, release) {
  const isBlack = n => [1, 3, 6, 8, 10].includes(n % 12);
  const whites = [];
  for (let n = first; n <= last; n++) if (!isBlack(n)) whites.push(n);
  const wWidth = 100 / whites.length;
  const keys = new Map();
  for (const n of whites) {
    const k = document.createElement('div');
    k.className = 'key'; k.dataset.note = n;
    box.appendChild(k); keys.set(n, k);
  }
  for (let n = first; n <= last; n++) {
    if (!isBlack(n)) continue;
    const k = document.createElement('div');
    k.className = 'key black'; k.dataset.note = n;
    k.style.left = `calc(${(whites.indexOf(n - 1) + 1) * wWidth}% - 2.1%)`;
    box.appendChild(k); keys.set(n, k);
  }
  let down = null;
  const up = () => { if (down == null) return; keys.get(down)?.classList.remove('down'); release(down); down = null; };
  const dn = n => { if (down === n) return; up(); down = n; keys.get(n)?.classList.add('down'); press(n); };
  box.addEventListener('pointerdown', e => { const n = +e.target.dataset.note; if (n) { box.setPointerCapture(e.pointerId); dn(n); } });
  box.addEventListener('pointermove', e => {
    if (down == null) return;
    const n = +document.elementFromPoint(e.clientX, e.clientY)?.dataset?.note;
    if (n) dn(n);
  });
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
}

// roots: { synth, drums, voice, fx } elements to fill
export function mountSynthUI(roots, rack, { onActivity, onChange } = {}) {
  roots.synth.innerHTML = SYNTH_TEMPLATE;
  if (roots.voice) { roots.voice.innerHTML = VOICE_TEMPLATE; roots.voice.style.setProperty('--synth', '#a6f07a'); }
  const V = name => roots.voice?.querySelector(`[data-r="${name}"]`);
  roots.drums.innerHTML = DRUMS_TEMPLATE;
  roots.fx.innerHTML = '';
  const R = name => roots.synth.querySelector(`[data-r="${name}"]`);
  const D = name => roots.drums.querySelector(`[data-r="${name}"]`);
  const ctx = rack.ctx;
  let sel = 0;
  const synth = () => rack.synths[sel];
  const changed = () => onChange?.(rack.getSettings());

  // ---- sound sections -----------------------------------------------------------
  const controls = new Map();
  const markEdited = () => {
    const n = rack.presetNames[sel] || '';
    if (n && !n.endsWith(' (edited)')) rack.presetNames[sel] = `${n} (edited)`;
    refreshPresetUI();
  };
  const onParam = (key, v) => { synth().setParam(key, v); };
  const onParamCommit = () => { markEdited(); changed(); };
  SYNTH_SECTIONS.forEach(sec => {
    const d = makeSection(sec.title);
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

  // ---- CC mapping -------------------------------------------------------------------
  let learning = -1; // index of the mapping row waiting for a CC
  const ccRows = R('ccRows');
  const setMap = list => { synth().ccMap = normalizeCCMap(list); };
  function renderCCMap() {
    const map = synth().ccMap;
    ccRows.replaceChildren();
    if (!map.length) {
      const p = document.createElement('p');
      p.className = 'hint small';
      p.textContent = 'No mappings yet.';
      ccRows.appendChild(p);
    }
    map.forEach((m, i) => {
      const row = document.createElement('div');
      row.className = 'ccrow';
      const cc = document.createElement('input');
      cc.type = 'number'; cc.min = 0; cc.max = 119; cc.value = m.cc;
      cc.title = BUILTIN_CCS[m.cc] ? `CC ${m.cc} normally: ${BUILTIN_CCS[m.cc]}` : `CC ${m.cc}`;
      cc.addEventListener('change', () => {
        const v = Math.max(0, Math.min(119, Math.round(+cc.value || 0)));
        const list = synth().ccMap.map(x => ({ ...x })); list[i].cc = v; setMap(list); renderCCMap(); changed();
      });
      const learn = document.createElement('button');
      learn.textContent = learning === i ? 'Move a CC…' : 'Learn';
      learn.className = learning === i ? 'learning' : '';
      learn.title = 'Map the next CC that reaches this synth (from a cell or the Play card)';
      learn.addEventListener('click', () => { learning = learning === i ? -1 : i; renderCCMap(); });
      const param = document.createElement('select');
      param.add(new Option('— parameter —', ''));
      for (const g of MAPPABLE) {
        const og = document.createElement('optgroup'); og.label = g.title;
        for (const [key, label] of g.items) og.appendChild(new Option(label, key));
        param.appendChild(og);
      }
      param.value = m.param;
      param.addEventListener('change', () => {
        const list = synth().ccMap.map(x => ({ ...x })); list[i].param = param.value; setMap(list); changed();
      });
      const del = document.createElement('button');
      del.className = 'x'; del.textContent = '×'; del.title = 'Remove this mapping';
      del.addEventListener('click', () => {
        const list = synth().ccMap.filter((_, j) => j !== i);
        if (learning === i) learning = -1;
        setMap(list); renderCCMap(); changed();
      });
      const lab = document.createElement('span');
      lab.className = 'cclabel'; lab.textContent = 'CC';
      row.append(lab, cc, learn, param, del);
      ccRows.appendChild(row);
    });
  }
  R('ccAdd').addEventListener('click', () => {
    const used = new Set(synth().ccMap.map(m => m.cc));
    let cc = 20; while (used.has(cc) && cc < 119) cc++;   // 20-31 are commonly free
    setMap([...synth().ccMap, { cc, param: '' }]);
    renderCCMap();
    changed();
  });

  // ---- effects pane -------------------------------------------------------------------
  const fxControls = new Map();
  for (const sec of FX_SECTIONS) {
    const c = card(sec.title, 'fxcard');
    for (const spec of sec.items) {
      const ctl = makeControl(spec, (k, v) => rack.setFx(k, v), changed, k => FX_DEFAULTS[k]);
      c.appendChild(ctl.row);
      fxControls.set(spec[0], ctl);
    }
    roots.fx.appendChild(c);
  }

  // ---- drums pane ---------------------------------------------------------------------
  const play = bytes => rack.handleMidi(bytes);
  const kitControls = new Map();
  const kitDefaults = { kitVolume: 0.8, kitReverb: 0.08, kitDelay: 0 };
  for (const spec of KIT_ITEMS) {
    const c = makeControl(spec, (k, v) => rack.setKit(k, v), changed, k => kitDefaults[k]);
    D('kit').appendChild(c.row);
    kitControls.set(spec[0], c);
  }
  const pads = new Map(), voiceTitles = new Map();
  const drumVel = () => +R('manVel').value;
  for (const v of DRUM_VOICES) {
    const b = document.createElement('button');
    b.className = 'pad';
    b.textContent = v.name;
    b.title = `Note ${v.note}`;
    b.addEventListener('pointerdown', () => play([0x99, v.note, drumVel()]));
    D('pads').appendChild(b);
    pads.set(v.id, [b]);
  }
  const voiceControls = new Map(); // `${id}.${key}` -> control
  for (const v of DRUM_VOICES) {
    const c = card('', 'voicecard');
    const h = c.querySelector('h3');
    const hit = document.createElement('button');
    hit.className = 'pad voicehit';
    hit.textContent = `▶ ${v.name}`;
    hit.title = `Play (note ${v.note}). Double-click a slider to reset it.`;
    hit.addEventListener('pointerdown', () => play([0x99, v.note, drumVel()]));
    h.replaceWith(hit);
    pads.get(v.id).push(hit);
    voiceTitles.set(v.id, hit);
    for (const spec of DRUM_SPECS[v.id]) {
      const ctl = makeControl(spec,
        (k, val) => rack.drums.setVoiceParam(v.id, k, val),
        () => { changed(); play([0x99, v.note, drumVel()]); },
        k => DRUM_DEFAULTS[v.id][k]);
      c.appendChild(ctl.row);
      voiceControls.set(`${v.id}.${spec[0]}`, ctl);
    }
    D('voices').appendChild(c);
  }
  D('kitReset').addEventListener('click', () => {
    rack.drums.setParams(null);
    refresh();
    changed();
  });

  // ---- voice pane -----------------------------------------------------------------------
  const singControls = new Map();
  let refreshVoicePreset = () => {};
  if (roots.voice) {
    const voice = rack.voice;
    const markVoiceEdited = () => {
      const n = rack.voicePreset || '';
      if (n && !n.endsWith(' (edited)')) rack.voicePreset = `${n} (edited)`;
      refreshVoicePreset();
    };
    for (const sec of VOICE_SECTIONS) {
      const d = makeSection(sec.title);
      for (const spec of sec.items) {
        const c = makeControl(spec, (k, v) => voice.setParam(k, v), () => { markVoiceEdited(); changed(); }, k => VOICE_DEFAULTS[k]);
        if (voiceParamCC(spec[0]) >= 0) c.row.title = `CC ${voiceParamCC(spec[0])} from a cell on channel 4`;
        else if (spec[0] === 'autoLead') c.row.title = 'Sends each note early by its syllable\'s consonants before the vowel, so the vowel is on the beat';
        else if (spec[0] === 'lead') c.row.title = 'Extra time the voice is sent early (+) or late (−), on top of the above';
        else if (spec[0] === 'legato') c.row.title = 'A note that starts as the previous one ends (gate 100%, or a hold) glides on from it: no new attack, the formants and pitch slide over';
        d.appendChild(c.row);
        singControls.set(spec[0], c);
      }
      V('vSections').appendChild(d);
    }
    const vp = V('vPreset');
    refreshVoicePreset = () => {
      const cur = rack.voicePreset || '';
      vp.replaceChildren();
      if (!VOICE_PRESETS.some(p => p.name === cur)) vp.add(new Option(cur || '(custom)', '__current'));
      for (const p of VOICE_PRESETS) vp.add(new Option(p.name, p.name));
      vp.value = VOICE_PRESETS.some(p => p.name === cur) ? cur : '__current';
    };
    let lineAt = 0;
    const lineSyllables = () => V('vLine').value.trim().split(/\s+/).filter(Boolean);
    const showLine = () => {
      const syl = lineSyllables();
      V('vPh').textContent = syl.length ? syl.map((x, i) => (i === lineAt % syl.length ? '▸' : '') + syllableToPhonemes(x).join(' ').toLowerCase()).join(' · ') : '';
    };
    V('vLine').addEventListener('input', () => { lineAt = 0; showLine(); });
    showLine();
    const sing = n => {
      const syl = lineSyllables();
      const text = syl.length ? syl[lineAt++ % syl.length] : '';
      showLine();
      rack.handleMidi([0x93, n, +V('vVel').value], undefined, text);
    };
    vp.addEventListener('change', () => {
      if (vp.value === '__current') return;
      const p = VOICE_PRESETS.find(x => x.name === vp.value);
      voice.applyParams({ ...VOICE_DEFAULTS, ...(p?.params || {}) });
      rack.voicePreset = vp.value;
      refresh();
      changed();
      sing(60);
      setTimeout(() => rack.handleMidi([0x83, 60, 0]), 450);
    });
    makeKeys(V('vKeys'), 48, 72, sing, n => rack.handleMidi([0x83, n, 0]));
    V('vVel').addEventListener('input', () => { V('vOVel').textContent = V('vVel').value; });
  }

  function refresh() {
    if (roots.voice) {
      for (const [k, c] of singControls) c.set(rack.voice.params[k]);
      refreshVoicePreset();
    }
    const p = synth().params;
    for (const [k, c] of controls) c.set(p[k]);
    const s = rack.getSettings();
    for (const [k, c] of fxControls) c.set(s.fx[k]);
    for (const [k, c] of kitControls) c.set(s[k]);
    for (const [path, c] of voiceControls) {
      const [id, key] = path.split('.');
      c.set(s.kit[id][key]);
    }
    refreshPresetUI();
    renderCCMap();
  }

  function select(i) {
    sel = Math.max(0, Math.min(rack.synths.length - 1, i | 0));
    learning = -1;
    roots.synth.style.setProperty('--synth', SYNTH_COLORS[sel]);
    R('soundTitle').textContent = `Sound · Synth ${sel + 1}`;
    R('ccTitle').textContent = `CC mapping · Synth ${sel + 1}`;
    R('liveTitle').textContent = `Live · Synth ${sel + 1}`;
    R('playTitle').textContent = `Play · Synth ${sel + 1} (ch ${sel + 1})`;
    refresh();
  }

  const onSel = status => status | sel;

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

  // ---- MIDI log, activity, CC learn ---------------------------------------------------
  const logLines = [];
  const logEl = R('log');
  const synthVisible = () => logEl.offsetParent !== null;
  const drumsVisible = () => D('pads').offsetParent !== null;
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
      // Learn: the next CC that reaches a synth (not the drums) goes to the waiting row
      if (learning >= 0 && (bytes[0] & 0xF0) === 0xB0 && ch !== rack.drumChannel && bytes[1] < 120) {
        const list = synth().ccMap.map(x => ({ ...x }));
        if (list[learning]) { list[learning].cc = bytes[1]; setMap(list); changed(); }
        learning = -1;
        renderCCMap();
      }
      logLines.unshift(`ch${ch + 1} ${describe(bytes)}`);
      if (logLines.length > 12) logLines.length = 12;
      onActivity?.(ch);
    }, delay);
  });

  // ---- live display (only while visible) ----------------------------------------------
  const el = {};
  for (const n of ['mMod', 'vMod', 'mBend', 'vBend', 'mBright', 'vBright', 'mVol', 'vVol', 'vVel', 'vNote', 'vVoices', 'vSus'])
    el[n] = R(n);
  const frame = () => {
    rack.pollDisplay();
    // parameters moved by mapped CCs: move the sliders too
    if (synth().paramsMoved && synthVisible()) {
      const p = synth().params;
      for (const [k, c] of controls) c.set(p[k]);
    }
    for (const s of rack.synths) if (s !== synth() || synthVisible()) s.paramsMoved = false;
    if (rack.drums.paramsMoved && drumsVisible()) {
      rack.drums.paramsMoved = false;
      for (const [path, c] of voiceControls) { const [id, k] = path.split('.'); c.set(rack.drums.params[id][k]); }
    }
    if (synthVisible()) {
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
      logEl.textContent = logLines.join('\n');
    }
    const vVisible = roots.voice && roots.voice.offsetParent !== null;
    if (vVisible) {
      const vs = rack.voice.state;
      if (rack.voice.paramsMoved) { rack.voice.paramsMoved = false; for (const [k, c] of singControls) c.set(rack.voice.params[k]); }
      V('vLSyl').textContent = vs.lastSyllable || (vs.lastNote == null ? '–' : 'ah');
      V('vLNote').textContent = vs.lastNote == null ? '–' : noteName(vs.lastNote);
      V('vLVoices').textContent = vs.voices;
    } else rack.voice.paramsMoved = false;
    if (drumsVisible()) {
      const now = ctx.currentTime;
      const hits = rack.state.drumHits;
      for (const [id, list] of pads) for (const p of list) p.classList.toggle('hit', now - (hits[id] ?? -9) < 0.09);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  select(0);
  return { refresh, select, presetName: i => rack.presetNames[i] || '', voicePresetName: () => rack.voicePreset || '' };
}
