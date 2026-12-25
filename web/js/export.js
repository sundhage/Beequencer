// Audio export: renders the pattern offline (faster than real time) through
// the same C++ engines as playback, as one stereo mix or one stem per synth and
// the drums, and encodes WAV files (stems go into a .zip).

import { makeSungText } from './words.js';
import { loadEngine, EVENT_MIDI } from './engine.js';
import { SynthRack, DELAY_DIVS } from './synth.js';

export const MAX_MINUTES = 30;       // longest export; also how far we look for an end
const START = 0.02;                  // a hair of silence before the first note (s)
const VOICE_START = 0.3;             // with the voice: room for the consonants before the first beat (VOICE_MAX_LEAD)

export const STEM_NAMES = { 0: 'Synth 1', 1: 'Synth 2', 2: 'Synth 3', 3: 'Voice', 9: 'Drums' };

// Runs the pattern in a separate sequencer engine, without sound: its MIDI
// events, and whether all playheads end (then endTick is the last event).
// Playback is deterministic per seed, so this is exactly what Play would do.
export async function simulate(cells, settings, { limitTick = Infinity, ccInit = [] } = {}) {
  const eng = await loadEngine();
  eng.sync(cells, settings);
  eng.setCCInit(ccInit);
  eng.start(settings.seed);
  const ppq = eng.ppq;
  const cap = Math.min(limitTick, Math.round(MAX_MINUTES * settings.bpm * ppq));
  const events = [];
  let to = 0, ended = false;
  while (to < cap) {
    to = Math.min(cap, to + ppq * 16);
    for (const e of eng.render(to)) if (e.kind === EVENT_MIDI) events.push(e);
    if (eng.activePlayheads() === 0 && eng.pending() === 0 && !eng.drumsAudible()) { ended = true; break; }
  }
  if (!ended) for (const e of eng.stop(cap)) if (e.kind === EVENT_MIDI) events.push(e);
  const lastTick = events.reduce((m, e) => Math.max(m, e.tick), 0);
  const channels = [...new Set(events.filter(e => (e.a & 0xF0) === 0x90 && e.c > 0).map(e => e.a & 15))].sort((a, b) => a - b);
  return { events, ended, endTick: ended ? lastTick : cap, ppq, channels };
}

export const ticksToSec = (ticks, bpm, ppq) => (ticks * 60) / (bpm * ppq);

// How long sounds may ring after the last note: releases, drum decays, reverb, delay.
function tailSeconds(s, bpm) {
  const rel = Math.max(0.1, ...s.synths.map(p => (p.release || 0) * 1.5 + 0.1), 2.2 * (s.kit?.crash?.decay ?? 1),
    (s.voice?.release ?? 0.25) * 1.5 + 0.7);  // the voice: its release after the last syllable's coda
  const rev = (s.fx.reverbReturn || 0) > 0 ? s.fx.reverbSize || 0 : 0;
  const fb = Math.min(0.95, s.fx.delayFeedback || 0);
  const delaySec = (60 / bpm) * (DELAY_DIVS[s.fx.delayDiv] ?? 0.75);
  const del = (s.fx.delayReturn || 0) > 0 && fb > 0.01 ? Math.min(15, delaySec * (Math.log(0.001) / Math.log(fb) + 1)) : 0;
  return Math.min(30, rel + rev + del);
}

// Renders events into a stereo buffer: { left, right, sampleRate, peak }.
// channels: MIDI channels to include (null = all). limiter: master limiter on.
// syllableAt(q, r): what a voice note-on from that cell sings.
async function renderOnce({ events, endSec, tail, bpm, ppq, settings, channels, limiter, sampleRate, syllableAt, start = START, onProgress }) {
  const START = start;
  const total = START + endSec + tail;
  const ctx = new OfflineAudioContext(2, Math.ceil(total * sampleRate), sampleRate);
  const rack = new SynthRack(ctx);
  await rack.ready;
  rack.applySettings(settings);
  rack.setTempo(bpm);
  rack.setLimiter(limiter);
  rack._send(['snap', 0]);
  for (const e of events) {
    if (channels && !channels.includes(e.a & 15)) continue;
    rack.handleMidi([e.a, e.b, e.c], START + ticksToSec(e.tick, bpm, ppq), e.d === 1 ? syllableAt?.(e.e, e.f) : undefined);
  }
  await rack.flushed();
  for (let t = 1; t < total; t += 1) {
    ctx.suspend(t).then(() => { onProgress?.(t / total); ctx.resume(); }).catch(() => {});
  }
  const buf = await ctx.startRendering();
  onProgress?.(1);
  const left = buf.getChannelData(0), right = buf.getChannelData(1);
  return { left, right, sampleRate, endSample: Math.ceil((START + endSec) * sampleRate) };
}

// Cuts the silence after the tail (but never before the end of the music).
function trimTail(r, threshold = 1e-4) {
  let last = r.endSample;
  for (let i = r.left.length - 1; i >= r.endSample; i--) {
    if (Math.abs(r.left[i]) > threshold || Math.abs(r.right[i]) > threshold) { last = i; break; }
  }
  return Math.min(r.left.length, last + Math.round(0.05 * r.sampleRate));
}

// opts: { cells, settings (synth settings), seq (bpm, seed, merge...), mode: 'mix'|'stems',
//         limitTick, ringOut, sampleRate, onProgress(fraction, label) }
// Returns [{ name, left, right, sampleRate, peak }] (names without extension).
export async function renderExport(opts) {
  const { cells, settings, seq, mode, limitTick, ringOut = true, sampleRate = 48000, onProgress } = opts;
  // CC start values as Play would use them (relative CC changes build on these)
  const probe = new SynthRack(new OfflineAudioContext(2, 128, sampleRate));
  probe.applySettings(settings);
  const sim = await simulate(cells, seq, { limitTick, ccInit: probe.ccStartValues() });
  const endSec = ticksToSec(sim.endTick, seq.bpm, sim.ppq);
  const tail = ringOut ? tailSeconds(settings, seq.bpm) : 0.05;
  const jobs = mode === 'stems'
    ? sim.channels.map(ch => ({ name: STEM_NAMES[ch] || `Channel ${ch + 1}`, channels: [ch], limiter: false }))
    : [{ name: 'Mix', channels: null, limiter: true }];
  // the voice sings consonants before the beat: leave room for the first ones
  const start = sim.channels.includes(3) ? VOICE_START : START;
  const byKey = new Map([...cells].map(c => [`${c.q},${c.r}`, c]));
  const sungText = makeSungText(k => byKey.get(k));   // words over several cells, as when playing
  const syl = new Map([...byKey].map(([k, c]) => [k, sungText(c) || '']));
  const syllableAt = (q, r) => syl.get(`${q},${r}`);
  const out = [];
  for (const [i, job] of jobs.entries()) {
    const r = await renderOnce({
      events: sim.events, endSec, tail, bpm: seq.bpm, ppq: sim.ppq, settings, channels: job.channels,
      limiter: job.limiter, sampleRate, syllableAt, start,
      onProgress: f => onProgress?.((i + f) / jobs.length, job.name),
    });
    out.push(r ? { ...job, ...r } : null);
  }
  // stems share one length (the longest tail), so they line up in a DAW
  const len = Math.max(...out.map(r => trimTail(r)));
  return out.map(r => {
    const left = r.left.subarray(0, len), right = r.right.subarray(0, len);
    let peak = 0;
    for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    return { name: r.name, left, right, sampleRate: r.sampleRate, peak };
  });
}

// ---------------------------------------------------------------------------
// WAV (PCM 16/24-bit or 32-bit float, stereo)

export function encodeWav({ left, right, sampleRate }, format = '24') {
  const float = format === '32f';
  const bytes = float ? 4 : format === '16' ? 2 : 3;
  const frames = left.length, dataLen = frames * 2 * bytes;
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, float ? 3 : 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2 * bytes, true);
  v.setUint16(32, 2 * bytes, true); v.setUint16(34, bytes * 8, true);
  str(36, 'data'); v.setUint32(40, dataLen, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (const x of [left[i], right[i]]) {
      if (float) { v.setFloat32(o, x, true); o += 4; continue; }
      const c = Math.max(-1, Math.min(1, x));
      if (bytes === 2) { v.setInt16(o, Math.round(c * 32767), true); o += 2; }
      else {
        const s = Math.round(c * 8388607);
        v.setUint8(o, s & 0xFF); v.setUint8(o + 1, (s >> 8) & 0xFF); v.setUint8(o + 2, (s >> 16) & 0xFF); o += 3;
      }
    }
  }
  return buf;
}

// ---------------------------------------------------------------------------
// ZIP (stored, no compression: WAV hardly compresses anyway)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(data) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

export function makeZip(files) { // [{ name, data: ArrayBuffer }]
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = enc.encode(f.name), data = new Uint8Array(f.data), crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
    parts.push(local.buffer, name, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true); cen.setUint16(12, dosTime, true); cen.setUint16(14, dosDate, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
    cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
    central.push(cen.buffer, name);
    offset += 30 + name.length + data.length;
  }
  const cenSize = central.reduce((n, p) => n + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

export const fmtDuration = sec => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
