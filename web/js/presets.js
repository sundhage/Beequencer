// Factory presets for the test synth. Each preset only lists what differs from
// DEFAULT_PARAMS (synth.js); applying a preset starts from the defaults.

export const FACTORY_PRESETS = [
  { name: 'Init', params: {} },

  // ---- leads ----
  { name: 'Saw Lead', params: {
    wave: 'sawtooth', wave2: 'sawtooth', detune: 9, cutoff: 2200, resonance: 4, envAmount: 2.5, fDecay: 0.3,
    attack: 0.004, decay: 0.3, sustain: 0.6, release: 0.3, glide: 0.03, vibratoDepth: 50,
    reverbSend: 0.2, delaySend: 0.15 } },
  { name: 'Supersaw', params: {
    wave: 'sawtooth', wave2: 'sawtooth', detune: 26, subLevel: 0.3, cutoff: 5200, resonance: 1, envAmount: 1.3,
    attack: 0.01, decay: 0.4, sustain: 0.8, release: 0.5, level: 0.8, reverbSend: 0.3, delaySend: 0.2 } },
  { name: 'Square Lead', params: {
    wave: 'square', wave2: 'square', osc2Semi: 12, oscMix: 0.35, detune: 5, cutoff: 2600, resonance: 3,
    envAmount: 2, glide: 0.06, sustain: 0.7, reverbSend: 0.15, delaySend: 0.25, level: 0.66} },
  { name: 'Chip Lead', params: {
    wave: 'square', wave2: 'square', osc2Semi: 12, oscMix: 0.2, detune: 0, cutoff: 12000, resonance: 0.1,
    envAmount: 1, attack: 0.001, decay: 0.1, sustain: 0.7, release: 0.05, vibratoDepth: 80,
    velToFilter: 0, delaySend: 0.2, level: 0.8} },

  // ---- plucks & keys ----
  { name: 'Pluck', params: {
    wave: 'sawtooth', wave2: 'square', detune: 6, cutoff: 900, resonance: 6, envAmount: 6,
    fAttack: 0.002, fDecay: 0.18, fSustain: 0, attack: 0.002, decay: 0.25, sustain: 0, release: 0.25,
    reverbSend: 0.25, delaySend: 0.3, level: 1.35} },
  { name: 'Arp Keys', params: {
    wave: 'triangle', wave2: 'square', osc2Semi: 12, oscMix: 0.25, cutoff: 2500, resonance: 3, envAmount: 3,
    fDecay: 0.3, fSustain: 0.1, attack: 0.002, decay: 0.4, sustain: 0.2, release: 0.3,
    reverbSend: 0.25, delaySend: 0.35, level: 1.4} },
  { name: 'Bell', params: {
    wave: 'sine', wave2: 'triangle', osc2Semi: 19, oscMix: 0.45, detune: 2, cutoff: 8000, resonance: 0.5,
    envAmount: 1, attack: 0.002, decay: 1.2, sustain: 0, release: 1.2, velToFilter: 0.3,
    reverbSend: 0.4, delaySend: 0.2 } },
  { name: 'Organ', params: {
    wave: 'sine', wave2: 'sine', osc2Semi: 12, oscMix: 0.5, detune: 1, subLevel: 0.4, cutoff: 6000,
    resonance: 0.5, envAmount: 1, velToFilter: 0, velToAmp: 0.2, attack: 0.005, decay: 0.1, sustain: 1,
    release: 0.08, lfoAmp: 0.15, vibratoRate: 6.5, reverbSend: 0.2, level: 0.5} },
  { name: 'Brass', params: {
    wave: 'sawtooth', wave2: 'sawtooth', detune: 8, cutoff: 900, resonance: 2, envAmount: 4,
    fAttack: 0.08, fDecay: 0.4, fSustain: 0.35, attack: 0.04, decay: 0.3, sustain: 0.8, release: 0.25,
    reverbSend: 0.25, level: 0.9} },

  // ---- basses ----
  { name: 'Acid Bass', params: {
    wave: 'sawtooth', wave2: 'square', osc2Semi: -12, oscMix: 0.3, detune: 3, cutoff: 400, resonance: 16,
    envAmount: 7, fDecay: 0.2, fSustain: 0.1, attack: 0.003, decay: 0.2, sustain: 0.5, release: 0.1,
    glide: 0.07, drive: 0.35, velToFilter: 0.9, level: 0.34} },
  { name: 'Sub Bass', params: {
    wave: 'sine', wave2: 'triangle', osc2Semi: 12, oscMix: 0.2, detune: 0, subLevel: 0.5, cutoff: 1200,
    resonance: 0.5, envAmount: 1, attack: 0.005, decay: 0.3, sustain: 0.9, release: 0.12, velToFilter: 0.2 } },
  { name: 'Reese Bass', params: {
    wave: 'sawtooth', wave2: 'sawtooth', detune: 22, subLevel: 0.4, cutoff: 650, resonance: 3, envAmount: 1.5,
    lfoFilter: 300, vibratoRate: 0.3, attack: 0.01, sustain: 0.9, release: 0.2, drive: 0.2, level: 0.32} },
  { name: 'Wobble Bass', params: {
    wave: 'sawtooth', wave2: 'square', osc2Semi: -12, subLevel: 0.5, cutoff: 350, resonance: 10, envAmount: 1,
    lfoShape: 'sine', vibratoRate: 3, lfoFilter: 2400, drive: 0.4, attack: 0.005, sustain: 1, release: 0.1, level: 0.27} },

  // ---- pads ----
  { name: 'Soft Pad', params: {
    wave: 'triangle', wave2: 'sawtooth', detune: 14, oscMix: 0.4, cutoff: 1800, resonance: 1.5, envAmount: 1.5,
    fAttack: 0.8, fDecay: 1.5, fSustain: 0.4, attack: 0.6, decay: 0.8, sustain: 0.8, release: 1.5,
    lfoPitch: 6, vibratoRate: 4.5, vibratoDepth: 25, reverbSend: 0.5, delaySend: 0.1, level: 1.5} },
  { name: 'Warm Strings', params: {
    wave: 'sawtooth', wave2: 'sawtooth', detune: 12, cutoff: 2600, resonance: 1, envAmount: 1.2,
    attack: 0.35, decay: 0.5, sustain: 0.85, release: 0.9, lfoPitch: 10, vibratoRate: 5.5,
    reverbSend: 0.45, level: 0.95} },
  { name: 'Dark Pad', params: {
    wave: 'sawtooth', wave2: 'triangle', osc2Semi: -12, cutoff: 850, resonance: 4, envAmount: 1.2,
    lfoFilter: 500, vibratoRate: 0.2, attack: 1.2, decay: 1, sustain: 0.9, release: 2.5,
    reverbSend: 0.6, delaySend: 0.2, level: 1.5} },

  // ---- fx ----
  { name: 'Noise Sweep', params: {
    oscLevel: 0.15, noiseLevel: 1, filterType: 'bandpass', cutoff: 1200, resonance: 2, envAmount: 4, level: 1.5,
    fAttack: 1, fDecay: 1.5, fSustain: 0.2, lfoFilter: 1200, vibratoRate: 0.5, attack: 0.5, decay: 1,
    sustain: 0.7, release: 1.5, reverbSend: 0.6, delaySend: 0.3 } },
];

// The rack's three synths start as a lead, a bass and a pad.
export const RACK_PRESETS = ['Saw Lead', 'Acid Bass', 'Soft Pad'];

// ---- user presets (stored in the browser) ------------------------------------
const USER_KEY = 'hexseq.presets.v1';

export function loadUserPresets() {
  try {
    const list = JSON.parse(localStorage.getItem(USER_KEY));
    return Array.isArray(list) ? list.filter(p => p && typeof p.name === 'string' && p.params) : [];
  } catch { return []; }
}

export function saveUserPreset(name, params) {
  const list = loadUserPresets().filter(p => p.name !== name);
  list.push({ name, params: { ...params } });
  list.sort((a, b) => a.name.localeCompare(b.name));
  try { localStorage.setItem(USER_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
  return list;
}

export function deleteUserPreset(name) {
  const list = loadUserPresets().filter(p => p.name !== name);
  try { localStorage.setItem(USER_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
  return list;
}

export function findPreset(name) {
  return FACTORY_PRESETS.find(p => p.name === name) || loadUserPresets().find(p => p.name === name) || null;
}
