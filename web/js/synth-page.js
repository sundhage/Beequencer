// Standalone test synth page: MIDI inputs (Web MIDI + the sequencer tab)
// feeding a SynthRack (Synth 1-3 on channels 1-3, drums on 10), with the
// shared controls from synth-ui.js.
import { SynthRack, normalizeRackSettings, MIDI_CHANNEL_NAME } from './synth.js';
import { mountSynthUI } from './synth-ui.js';

const $ = id => document.getElementById(id);
const SETTINGS_KEY = 'hexseq.rack.v1';

let ctx = null, rack = null, ui = null;
const enabledInputs = new Set();
let midiAccess = null;
let ledTimer = 0;

function flashLed() {
  $('ledAny').classList.add('on');
  clearTimeout(ledTimer);
  ledTimer = setTimeout(() => $('ledAny').classList.remove('on'), 80);
}

function saveSettings(settings) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* storage unavailable */ }
}
function loadSettings() {
  try { return normalizeRackSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY))); } catch { return null; }
}

const bc = new BroadcastChannel(MIDI_CHANNEL_NAME);
bc.onmessage = ({ data }) => {
  if (!$('inTab').checked || !rack) return;
  if (data.type === 'settings') {
    // The sequencer shares its synth settings so both pages sound the same
    rack.applySettings(data.settings);
    if (data.bpm) rack.setTempo(data.bpm);
    ui.refresh();
    saveSettings(rack.getSettings());
    return;
  }
  // A suspended context (after a break / sleep) is resumed first; the time is
  // worked out once it runs, so the first notes don't bunch up.
  if (ctx.state !== 'running') {
    ctx.resume().then(() => playAt(data)).catch(() => {});
    return;
  }
  playAt(data);
};

// data.t is an absolute epoch time in ms; convert to AudioContext time
function playAt(data) {
  const nowAbs = performance.timeOrigin + performance.now();
  rack.handleMidi(data.data, ctx.currentTime + (data.t - nowAbs) / 1000);
}

async function initMidi() {
  if (!navigator.requestMIDIAccess) {
    $('midiNote').textContent = 'Web MIDI is not available in this browser (use Chrome or Edge). The sequencer tab input still works.';
    return;
  }
  try {
    midiAccess = await navigator.requestMIDIAccess();
  } catch {
    $('midiNote').textContent = 'MIDI access was denied. The sequencer tab input still works.';
    return;
  }
  const refresh = () => {
    const box = $('midiInputs');
    box.replaceChildren();
    for (const input of midiAccess.inputs.values()) {
      if (!enabledInputs.has(input.id) && !input._seen) { enabledInputs.add(input.id); input._seen = true; }
      const lab = document.createElement('label');
      lab.className = 'check';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = enabledInputs.has(input.id);
      cb.addEventListener('change', () => { cb.checked ? enabledInputs.add(input.id) : enabledInputs.delete(input.id); });
      lab.append(cb, ` MIDI: ${input.name}`);
      const div = document.createElement('div'); div.appendChild(lab);
      box.appendChild(div);
      input.onmidimessage = e => { if (enabledInputs.has(input.id)) rack.handleMidi(e.data); };
    }
    $('midiNote').textContent = midiAccess.inputs.size ? '' : 'No hardware/virtual MIDI inputs found.';
  };
  midiAccess.onstatechange = refresh;
  refresh();
}

$('startAudio').addEventListener('click', async () => {
  ctx = new AudioContext({ latencyHint: 'interactive' });
  await ctx.resume();
  rack = new SynthRack(ctx);
  rack.applySettings(loadSettings());
  ui = mountSynthUI($('synthUI'), rack, { onActivity: flashLed, onChange: saveSettings });
  $('overlay').remove();
  initMidi();
});
