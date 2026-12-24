// Import a melody from a MIDI or karaoke (.kar) file into cells.
//
//   parseMidi(buffer)     the file: tracks, notes, tempo, time signature, lyrics
//   analyzeMidi(midi)     lines to choose from (a track's notes per MIDI channel),
//                         syllables, bars, which line is the melody, roles
//   suggestRange(...)     the most repeated stretch of bars (usually the chorus)
//   buildTokens(...)      a line's notes in a range as cell-sized steps: notes,
//                         holds (a long note), rests, drum hits; syllables on notes
//   foldRepeats(tokens)   repeated phrases become loops (A A A B: A three times, then B)
//   layoutLines(...)      cells on the hex grid: each line a row, loops as "towers"
//                         whose last cell goes back r-1 times, then on; Loop: the row
//                         bends back (a hairpin) so the last cell leads to the start
//
// Pure functions, no DOM: the dialog in sequencer.js uses them.

import { syllableToPhonemes, splitWord } from './g2p.js';

export const PPQ = 960;                      // the engine's ticks per quarter note
const PIECES = [3840, 1920, 1440, 960, 720, 480, 240, 120];   // cell lengths a step is split into
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
export const MAX_LOOP = 32;                  // the longest phrase folded into a loop (cells)

// ---------------------------------------------------------------------------
// The file

const GM_FAMILIES = ['Piano', 'Chromatic perc.', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass',
  'Reed', 'Pipe', 'Synth lead', 'Synth pad', 'Synth FX', 'Ethnic', 'Percussive', 'Sound FX'];

export function parseMidi(buffer) {
  const d = new DataView(buffer);
  let p = 0;
  const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p + i)); return s; };
  const u32 = () => { const v = d.getUint32(p); p += 4; return v; };
  const u16 = () => { const v = d.getUint16(p); p += 2; return v; };
  // RIFF-wrapped MIDI (.rmi): skip to the MThd chunk
  if (str(4) === 'RIFF') { const at = new Uint8Array(buffer).findIndex((b, i, a) => b === 0x4D && a[i + 1] === 0x54 && a[i + 2] === 0x68 && a[i + 3] === 0x64); if (at > 0) p = at; }
  if (str(4) !== 'MThd') throw new Error('not a MIDI file');
  p += 4;
  const hlen = u32();
  const format = u16(), ntrks = u16(), division = u16();
  p += hlen - 6;
  const ppq = division & 0x8000 ? 480 : division || 480;
  const tracks = [], tempos = [], timeSigs = [], texts = [];
  let title = '';
  const dec = new TextDecoder('utf-8', { fatal: false });
  const latin = new TextDecoder('latin1');
  const text = (bytes) => { const s = dec.decode(bytes); return s.includes('\uFFFD') ? latin.decode(bytes) : s; };
  for (let t = 0; t < ntrks && p + 8 <= d.byteLength; t++) {
    const id = str(4); p += 4;
    const len = u32();
    const end = Math.min(d.byteLength, p + len);
    if (id !== 'MTrk') { p = end; t--; continue; }
    const track = { index: tracks.length, name: '', notes: [], programs: {} };
    const open = new Map();      // channel*128+note -> [note-ons]
    let tick = 0, running = 0;
    const vlq = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7F); } while (b & 0x80 && p < end); return v; };
    while (p < end) {
      tick += vlq();
      let status = d.getUint8(p);
      if (status & 0x80) p++; else status = running;
      if (status === 0xFF) {
        const type = d.getUint8(p++);
        const n = vlq();
        const bytes = new Uint8Array(buffer, p, Math.min(n, end - p));
        p += n;
        if (type === 0x03 && !track.name) track.name = text(bytes).trim();
        else if (type === 0x51 && n >= 3) tempos.push({ tick, us: (bytes[0] << 16) | (bytes[1] << 8) | bytes[2] });
        else if (type === 0x58 && n >= 2) timeSigs.push({ tick, num: bytes[0], den: 2 ** bytes[1] });
        else if (type === 0x01 || type === 0x05) {
          const s = text(bytes);
          if (type === 0x01 && s.startsWith('@T') && !title) title = s.slice(2).trim();
          texts.push({ tick, type, text: s, track: track.index });
        } else if (type === 0x2F) break;
      } else if (status === 0xF0 || status === 0xF7) {
        p += vlq();
      } else {
        running = status;
        const kind = status & 0xF0, ch = status & 0x0F;
        const a = d.getUint8(p++);
        const b = kind === 0xC0 || kind === 0xD0 ? 0 : d.getUint8(p++);
        if (kind === 0x90 && b > 0) {
          const k = ch * 128 + a;
          if (!open.has(k)) open.set(k, []);
          open.get(k).push({ tick, note: a, vel: b, ch });
        } else if (kind === 0x80 || (kind === 0x90 && b === 0)) {
          const on = open.get(ch * 128 + a)?.shift();
          if (on) track.notes.push({ tick: on.tick, end: tick, note: a, vel: on.vel, ch });
        } else if (kind === 0xC0 && track.programs[ch] === undefined) track.programs[ch] = a;
      }
    }
    for (const list of open.values()) for (const on of list) track.notes.push({ tick: on.tick, end: on.tick + ppq / 2, note: on.note, vel: on.vel, ch: on.ch });
    track.notes.sort((x, y) => x.tick - y.tick || x.note - y.note);
    tracks.push(track);
    p = end;
  }
  tempos.sort((a, b) => a.tick - b.tick);
  timeSigs.sort((a, b) => a.tick - b.tick);
  // no karaoke title: the first track's name when it holds no notes (a song's name in format 1)
  if (!title && tracks[0] && !tracks[0].notes.length && tracks[0].name) title = tracks[0].name;
  return { format, ppq, tracks, tempos, timeSigs, texts, title };
}

// ---------------------------------------------------------------------------
// Lyrics: syllables with their time, from lyric events (or karaoke text events)

function readLyrics(midi) {
  const lyr = midi.texts.filter(t => t.type === 0x05);
  let list;
  if (lyr.length >= 8) list = lyr;
  else {
    // karaoke: the track with the most text events (not the @-headers)
    const counts = new Map();
    for (const t of midi.texts) if (t.type === 0x01 && !t.text.startsWith('@') && !t.text.startsWith('%')) counts.set(t.track, (counts.get(t.track) || 0) + 1);
    let best = -1, bestN = 0;
    for (const [tr, n] of counts) if (n > bestN) { best = tr; bestN = n; }
    if (bestN < 8) return [];
    list = midi.texts.filter(t => t.type === 0x01 && t.track === best && !t.text.startsWith('@') && !t.text.startsWith('%'));
  }
  list = [...list].sort((a, b) => a.tick - b.tick);
  // hyphen style ("hel-" "lo") or karaoke style (a space starts a new word: "Jin" "gle " "bells")
  const hyphens = list.filter(t => /-\s*$/.test(t.text)).length;
  const spaces = list.filter(t => /^[\s/\\]/.test(t.text)).length;
  const style = hyphens > list.length * 0.08 ? 'hyphen' : spaces > list.length * 0.15 ? 'kar' : 'words';
  const out = [];
  let prevContinues = false, prevEndsSpace = true;
  for (const t of list) {
    const raw = t.text.replace(/\r|\n/g, ' ');
    const clean = raw.replace(/[/\\]/g, ' ').replace(/[.,!?;:"“”()[\]{}¡¿…]/g, '').trim().replace(/-+$/, '').replace(/^-+/, '');
    const startsNew = style === 'hyphen' ? !prevContinues : style === 'kar' ? (/^[\s/\\]/.test(raw) || prevEndsSpace) : true;
    prevContinues = /-\s*$/.test(raw);
    prevEndsSpace = /\s$/.test(raw);
    if (!clean) continue;
    // several words in one event: one syllable per word, spread out later by the notes
    for (const [i, w] of clean.split(/\s+/).entries()) out.push({ tick: t.tick, text: w, inner: i === 0 ? !startsNew : false });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lines to choose from: each track's notes per MIDI channel

export function analyzeMidi(midi) {
  const k = PPQ / midi.ppq;
  const lines = [];
  for (const tr of midi.tracks) {
    const byCh = new Map();
    for (const n of tr.notes) { if (!byCh.has(n.ch)) byCh.set(n.ch, []); byCh.get(n.ch).push(n); }
    for (const [ch, notes] of byCh) {
      if (notes.length < 2) continue;
      const prog = tr.programs[ch];
      const isDrums = ch === 9;
      const avg = notes.reduce((s, n) => s + n.note, 0) / notes.length;
      lines.push({
        id: `${tr.index}:${ch}`, track: tr.index, ch, isDrums,
        name: tr.name || (isDrums ? 'Drums' : prog !== undefined ? GM_FAMILIES[prog >> 3] : `Track ${tr.index + 1}`),
        instrument: isDrums ? 'Drums' : prog !== undefined ? GM_FAMILIES[prog >> 3] : '',
        notes: notes.map(n => ({ tick: Math.round(n.tick * k), end: Math.round(n.end * k), note: n.note, vel: n.vel })),
        avgPitch: avg, lo: Math.min(...notes.map(n => n.note)), hi: Math.max(...notes.map(n => n.note)),
      });
    }
  }
  const lyrics = readLyrics(midi).map(s => ({ ...s, tick: Math.round(s.tick * k) }));
  // the melody: the line whose note onsets meet the most syllables
  const tol = PPQ / 8;
  for (const l of lines) {
    if (l.isDrums || !lyrics.length) { l.lyricHits = 0; continue; }
    const on = l.notes.map(n => n.tick);
    let hits = 0, j = 0;
    for (const s of lyrics) {
      while (j < on.length && on[j] < s.tick - tol) j++;
      if (j < on.length && Math.abs(on[j] - s.tick) <= tol) hits++;
    }
    l.lyricHits = hits;
  }
  const melody = lines.filter(l => !l.isDrums).sort((a, b) => b.lyricHits - a.lyricHits)[0];
  const melodyId = melody && lyrics.length && melody.lyricHits >= lyrics.length * 0.3 ? melody.id : null;
  // bars
  const ts = midi.timeSigs[0] || { num: 4, den: 4 };
  const barTicks = Math.round(PPQ * 4 * ts.num / ts.den);
  const lastTick = Math.max(0, ...lines.flatMap(l => l.notes.map(n => n.end)));
  const totalBars = Math.max(1, Math.ceil(lastTick / barTicks));
  const tempoAt = (tick) => {
    let us = 500000;
    for (const t of midi.tempos) if (t.tick * k <= tick) us = t.us; else break;
    return Math.round(60000000 / us * 10) / 10;
  };
  // default roles: melody -> voice (or synth 1 without lyrics), drums -> drums, the lowest -> synth 2 (bass)
  const roles = {};
  const pitched = lines.filter(l => !l.isDrums);
  if (melodyId) roles[melodyId] = 'voice';
  else if (pitched.length) roles[[...pitched].sort((a, b) => b.avgPitch - a.avgPitch || b.notes.length - a.notes.length)[0].id] = 'synth1';
  const bass = pitched.filter(l => !roles[l.id] && (/bass/i.test(l.name) || /Bass/.test(l.instrument) || l.avgPitch < 50))
    .sort((a, b) => a.avgPitch - b.avgPitch)[0];
  if (bass) roles[bass.id] = 'synth2';
  const drums = lines.filter(l => l.isDrums).sort((a, b) => b.notes.length - a.notes.length)[0];
  if (drums) roles[drums.id] = 'drums';
  return { lines, lyrics, melodyId, barTicks, totalBars, tempoAt, title: midi.title || '', roles, timeSig: ts };
}

// ---------------------------------------------------------------------------
// Roles: what a line becomes

export const ROLES = {
  voice: { label: 'Voice (4)', channel: 4, pick: 'high' },
  synth1: { label: 'Synth 1', channel: 1, pick: 'high' },
  synth2: { label: 'Synth 2', channel: 2, pick: 'low' },
  synth3: { label: 'Synth 3', channel: 3, pick: 'high' },
  drums: { label: 'Drums (10)', channel: 10, pick: 'drums' },
};

// GM drum notes -> the kit's drums
const GM_DRUMS = {
  35: 'kick', 36: 'kick', 37: 'perc', 38: 'snare', 40: 'snare', 39: 'clap', 42: 'chh', 44: 'chh', 46: 'ohh',
  49: 'crash', 52: 'crash', 55: 'crash', 57: 'crash', 51: 'chh', 59: 'chh', 53: 'chh',
  41: 'perc', 43: 'perc', 45: 'perc', 47: 'perc', 48: 'perc', 50: 'perc', 54: 'perc', 56: 'perc',
  60: 'perc', 61: 'perc', 62: 'perc', 63: 'perc', 64: 'perc', 69: 'chh', 70: 'chh', 75: 'perc', 76: 'perc', 77: 'perc',
};

// ---------------------------------------------------------------------------
// The most repeated stretch of `bars` bars of a line (the chorus, usually)

function barSignature(notes, lyricsAt, b, barTicks, grid) {
  const from = b * barTicks, to = from + barTicks;
  const parts = [];
  for (const n of notes) {
    if (n.tick < from) continue;
    if (n.tick >= to) break;
    parts.push(`${Math.round((n.tick - from) / grid)}:${n.note}${lyricsAt ? ':' + (lyricsAt.get(Math.round(n.tick / grid)) || '') : ''}`);
  }
  return parts.join(',');
}

export function suggestRange(an, lineId, bars = 8, grid = 240) {
  const line = an.lines.find(l => l.id === lineId) || an.lines[0];
  if (!line) return 0;
  const lyricsAt = new Map(an.lyrics.map(s => [Math.round(s.tick / grid), s.text.toLowerCase()]));
  const sig = [];
  for (let b = 0; b < an.totalBars; b++) sig.push(barSignature(line.notes, lineId === an.melodyId ? lyricsAt : null, b, an.barTicks, grid));
  const L = Math.min(bars, an.totalBars);
  // a window must start with notes and have some; equal bars (two empty ones too)
  // count, and the window that recurs most exactly wins
  let best = 0, bestScore = -1;
  for (let b = 0; b + L <= an.totalBars; b++) {
    const filled = sig.slice(b, b + L).filter(Boolean).length;
    if (filled < Math.max(1, L * 0.4) || !sig[b]) continue;
    let match = 0;
    for (let c = 0; c + L <= an.totalBars; c++) {
      if (Math.abs(c - b) < L) continue;
      let same = 0;
      for (let i = 0; i < L; i++) if (sig[b + i] === sig[c + i]) same++;
      if (same >= L - 1 && sig[c]) match += same;
    }
    const words = an.lyrics.filter(s => s.tick >= b * an.barTicks && s.tick < (b + L) * an.barTicks).length;
    const score = match * 1000 + Math.min(words, 99) * 5 + filled;
    if (score > bestScore) { bestScore = score; best = b; }
  }
  // nothing that long recurs: start where a shorter phrase does
  if (bestScore < 1000 && L > 2) {
    const shorter = suggestRange(an, lineId, Math.ceil(L / 2), grid);
    return Math.max(0, Math.min(an.totalBars - L, shorter));
  }
  return best;
}

// ---------------------------------------------------------------------------
// A line's notes in [from, to) as steps the size of cells

function pieces(len) {
  const out = [];
  let left = len;
  for (const p of PIECES) while (left >= p) { out.push(p); left -= p; }
  if (left > 0) out.push(left);
  return out;
}

// the vowel a melisma note (a note without its own syllable) sings on: the
// previous syllable's vowel, written so the voice says it ("love" -> "uh")
const VOWEL_SPELLING = { AA: 'ah', AE: 'aa', AH: 'uh', AO: 'aw', AW: 'ah', AY: 'ah', EH: 'eh', ER: 'er', EY: 'eh',
  IH: 'ih', IY: 'ee', OW: 'oh', OY: 'aw', UH: 'uh', UW: 'oo', AX: 'uh' };
export function melismaVowel(syl) {
  const ph = syllableToPhonemes(syl || '');
  for (const p of ph) if (VOWEL_SPELLING[p]) return VOWEL_SPELLING[p];
  return '';
}

// The octave shift that puts a sung line in the middle of the voice's range:
// a male voice is most at home around G3, a female one around G4 (gender 0..1).
// Karaoke melodies are often an octave above where they're sung.
export function autoOctave(line, { from, to, gender = 0 } = {}) {
  const ns = line.notes.filter(n => n.tick >= from && n.tick < to).map(n => n.note).sort((a, b) => a - b);
  if (!ns.length) return 0;
  const median = ns[Math.floor(ns.length / 2)];
  const center = 55 + 12 * Math.max(0, Math.min(1, gender));
  return Math.max(-3, Math.min(3, Math.round((center - median) / 12)));
}

// tokens: { kind: 'note'|'hold'|'rest'|'drum', len, note, vel, gate, syl, drums }
export function buildTokens(line, role, { from, to, grid = 240, lyrics = [], octave = 0 } = {}) {
  const q = t => Math.round(t / grid) * grid;
  const r = ROLES[role] || ROLES.synth1;
  const tokens = [];
  const rest = (len) => { for (const p of pieces(len)) tokens.push(r.pick === 'drums' ? { kind: 'drum', len: p, drums: [] } : { kind: 'rest', len: p }); };
  // notes in range, quantized, grouped by onset
  const groups = new Map();
  for (const n of line.notes) {
    const on = q(n.tick);
    if (on < from || on >= to) continue;
    if (!groups.has(on)) groups.set(on, []);
    groups.get(on).push({ ...n, on, off: Math.min(to, Math.max(on + grid, q(n.end))) });
  }
  const onsets = [...groups.keys()].sort((a, b) => a - b);
  let pos = from;
  if (r.pick === 'drums') {
    onsets.forEach((on, i) => {
      if (on > pos) rest(on - pos);
      const next = i + 1 < onsets.length ? onsets[i + 1] : to;
      const ids = [...new Set(groups.get(on).map(n => GM_DRUMS[n.note]).filter(Boolean))];
      const vel = Math.max(...groups.get(on).map(n => n.vel));
      const ps = pieces(next - on);
      tokens.push({ kind: 'drum', len: ps[0], drums: ids, vel });
      for (const p of ps.slice(1)) tokens.push({ kind: 'drum', len: p, drums: [] });
      pos = next;
    });
    if (pos < to) rest(to - pos);
    return tokens;
  }
  // one note per onset (the top note, or the lowest for a bass), cut at the next
  const mono = onsets.map(on => {
    const g = groups.get(on);
    return r.pick === 'low' ? g.reduce((a, b) => (b.note < a.note ? b : a)) : g.reduce((a, b) => (b.note > a.note ? b : a));
  });
  // a word sung over several notes: its whole pronunciation, divided over its
  // syllables (the dictionary knows "mor-ning" better than "mor" and "ning")
  const phOf = new Map();
  if (role === 'voice') {
    for (let i = 0; i < lyrics.length; i++) {
      if (lyrics[i].inner) continue;
      let j = i + 1;
      while (j < lyrics.length && lyrics[j].inner) j++;
      if (j - i > 1 && lyrics[i].tick < to && lyrics[j - 1].tick >= from - PPQ) {
        const parts = splitWord(lyrics.slice(i, j).map(s => s.text).join(''), j - i);
        if (parts) for (let k = 0; k < parts.length; k++) phOf.set(lyrics[i + k], parts[k].join(' '));
      }
      i = j - 1;
    }
  }
  // syllables onto notes (the nearest onset within a quarter of a beat)
  const sylAt = new Map(), phAt = new Map();
  if (role === 'voice' && lyrics.length) {
    const tol = Math.max(grid / 2, PPQ / 8);
    const used = new Set();
    for (const s of lyrics) {
      if (s.tick < from - tol || s.tick >= to) continue;
      let bestI = -1, bestD = Infinity;
      mono.forEach((n, i) => { const d = Math.abs(n.tick - s.tick); if (!used.has(i) && d <= tol && d < bestD) { bestD = d; bestI = i; } });
      if (bestI >= 0) {
        used.add(bestI);
        sylAt.set(bestI, s.inner && /y$/i.test(s.text) ? `-${s.text}` : s.text);
        if (phOf.has(s)) phAt.set(bestI, phOf.get(s));
      }
    }
  }
  let lastSyl = '', lastPh = '';
  mono.forEach((n, i) => {
    if (n.on > pos) rest(n.on - pos);
    const next = i + 1 < mono.length ? mono[i + 1].on : to;
    const end = Math.min(n.off, next);
    const legato = end >= next - grid / 2;
    const noteLen = legato ? next - n.on : end - n.on;
    let syl = '', ph = '';
    if (role === 'voice') {
      if (sylAt.has(i)) { syl = sylAt.get(i); ph = phAt.get(i) || ''; lastSyl = syl; lastPh = ph; }
      else if (lyrics.length && lastSyl) syl = melismaVowel(lastPh ? `[${lastPh}]` : lastSyl);   // a melisma: carry the vowel
    }
    const ps = pieces(noteLen);
    ps.forEach((p, k) => {
      const last = k === ps.length - 1;
      tokens.push(k === 0
        ? { kind: 'note', len: p, note: Math.max(0, Math.min(127, n.note + 12 * octave)), vel: n.vel, gate: last ? (legato ? 100 : 85) : 100, syl, ph }
        : { kind: 'hold', len: p, gate: last ? (legato ? 100 : 85) : 100 });
    });
    pos = n.on + noteLen;
  });
  if (pos < to) rest(to - pos);
  return tokens;
}

// ---------------------------------------------------------------------------
// Repeated phrases become loops: [{ plain: token } | { block: [tokens], reps }]

const tokenKey = t => [t.kind, t.len, t.note ?? '', t.vel ?? '', t.gate ?? '', t.syl ?? '', t.ph ?? '', (t.drums || []).join('+')].join('|');

export function foldRepeats(tokens, enabled = true) {
  if (!enabled) return tokens.map(t => ({ plain: t }));
  const keys = tokens.map(tokenKey);
  const solve = (lo, hi) => {
    // the repeat that saves the most cells (ties: the shorter phrase)
    let best = null;
    for (let i = lo; i < hi; i++) {
      for (let k = 2; k <= MAX_LOOP && i + 2 * k <= hi; k++) {
        let reps = 1;
        outer: while (i + (reps + 1) * k <= hi) {
          for (let j = 0; j < k; j++) if (keys[i + j] !== keys[i + reps * k + j]) break outer;
          reps++;
        }
        if (reps < 2) continue;
        const save = k * (reps - 1);
        if (!best || save > best.save || (save === best.save && k < best.k)) best = { i, k, reps, save };
      }
    }
    if (!best || best.save < 2) return tokens.slice(lo, hi).map(t => ({ plain: t }));
    return [
      ...solve(lo, best.i),
      { block: tokens.slice(best.i, best.i + best.k), reps: best.reps },
      ...solve(best.i + best.k * best.reps, hi),
    ];
  };
  return solve(0, tokens.length);
}

export const segmentCells = segs => segs.reduce((n, s) => n + (s.block ? s.block.length : 1), 0);
export const segmentColumns = s => (s.block ? 2 : 1);

// ---------------------------------------------------------------------------
// Layout on the hex grid

const M1 = ([q, r]) => [-q - r, r];        // mirror east <-> west (keeps rows)
const M2 = ([q, r]) => [q + r, -r];        // mirror north <-> south (keeps columns on screen)

// A loop of k cells: first at (0,0), last at (1,0) beside it, the rest up a
// two-column tower. east = false: last at (-1,0); north = false: down.
function towerOffsets(k, east, north) {
  const pts = [];
  if (k % 2 === 0) {
    const h = (k - 2) / 2;
    for (let i = 0; i <= h; i++) pts.push([0, -i]);
    for (let j = 0; j <= h; j++) pts.push([1, -h + j]);
  } else {
    const h = (k - 3) / 2;
    for (let i = 0; i <= h; i++) pts.push([0, -i]);
    pts.push([1, -h - 1]);
    for (let j = 0; j <= h; j++) pts.push([1, -h + j]);
  }
  return pts.map(p => { let x = p; if (!east) x = M1(x); if (!north) x = M2(x); return x; });
}
const towerHeight = k => (k % 2 === 0 ? (k - 2) / 2 : (k - 1) / 2);

const dirOf = (a, b) => DIRS.findIndex(([dq, dr]) => a.q + dq === b.q && a.r + dr === b.r);

// One line's cells (path order). segs: from foldRepeats. Returns
// { nodes: [{ q, r, tok, links: [{ dir, reps }] }], up, down, looped }
// relative to (0,0) = the start cell; up/down: rows used above/below.
export function layoutLine(segs, { loop = false } = {}) {
  segs = [...segs];
  const nodes = [];
  const link = (a, b, reps = 1) => { const dir = dirOf(a, b); if (dir < 0) throw new Error('layout: cells not adjacent'); a.links.push({ dir, reps }); };
  let prev = null;
  const put = (q, r, tok) => { const n = { q, r, tok, links: [] }; nodes.push(n); return n; };
  // place segments along a row from column q going east (dx 1) or west (-1)
  const row = (list, q, r, east, north, onFirst) => {
    let col = q;
    for (const s of list) {
      if (s.plain) {
        const n = put(col, r, s.plain);
        if (prev) link(prev, n); else onFirst?.(n);
        prev = n;
        col += east ? 1 : -1;
      } else {
        const offs = towerOffsets(s.block.length, east, north);
        const cells = s.block.map((tok, i) => put(col + offs[i][0], r + offs[i][1], tok));
        if (prev) link(prev, cells[0]);
        for (let i = 1; i < cells.length; i++) link(cells[i - 1], cells[i]);
        const last = cells[cells.length - 1];
        // the last cell: back to the first reps-1 times, then on (Infinity: always back)
        link(last, cells[0], s.reps === Infinity ? 1 : s.reps - 1);
        last.loopBack = true;
        prev = last;
        col += east ? 2 : -2;
      }
    }
    return col;
  };
  const cols = segs.reduce((n, s) => n + segmentColumns(s), 0);
  let looped = false;
  if (loop && segs.length === 1 && segs[0].block) {
    // one phrase over and over: its own loop is the whole line
    row([{ block: segs[0].block, reps: Infinity }], 0, 0, true, true);
    looped = true;
  } else if (loop && segmentCells(segs) >= 2) {
    // a hairpin: out along row 0, back along row 1, the last cell beside the start.
    // Both rows need about as many columns (within one); if no split point gives
    // that, a loop is split in two (4 rounds: 2 + 2) or plays a round as plain cells
    const findSplit = list => {
      const total = list.reduce((n, s) => n + segmentColumns(s), 0);
      let best = -1, bestDiff = Infinity, acc = 0;
      for (let i = 1; i < list.length; i++) {
        acc += segmentColumns(list[i - 1]);
        const diff = Math.abs(acc - (total - acc));
        if (diff <= 1 && diff < bestDiff) { bestDiff = diff; best = i; }
      }
      return best;
    };
    let list = segs, split = findSplit(list);
    for (let pass = 0; split < 0 && pass < 2; pass++) {
      for (let i = 0; i < segs.length && split < 0; i++) {
        const b = segs[i];
        if (!b.block) continue;
        let alt = null;
        if (pass === 0 && b.reps >= 4) alt = [{ block: b.block, reps: Math.floor(b.reps / 2) }, { block: b.block, reps: Math.ceil(b.reps / 2) }];
        else if (pass === 1) alt = [...(b.reps - 1 >= 2 ? [{ block: b.block, reps: b.reps - 1 }] : b.block.map(t => ({ plain: t }))), ...b.block.map(t => ({ plain: t }))];
        if (!alt) continue;
        const cand = [...segs.slice(0, i), ...alt, ...segs.slice(i + 1)];
        const sp = findSplit(cand);
        if (sp > 0) { list = cand; split = sp; }
      }
    }
    segs = list;
    const cols = segs.reduce((n, s) => n + segmentColumns(s), 0);
    if (split > 0) {
      const out = segs.slice(0, split), back = segs.slice(split);
      const A = out.reduce((n, s) => n + segmentColumns(s), 0), B = cols - A;
      row(out, 0, 0, true, true);
      // back row starts below the out row's end: column A-1 (B >= A) or A-2 (B = A-1)
      const startCol = B >= A ? A - 1 : A - 2;
      row(back, startCol, 1, false, false);
      link(prev, nodes[0]);                 // ...and back to the start
      looped = true;
    }
  }
  if (!looped) {
    // a loop at the very end needs a way out: its last round plays as plain cells
    // (a last cell with only its way back would go round for ever)
    const list = [...segs];
    const last = list[list.length - 1];
    if (last?.block) {
      list.pop();
      if (last.reps - 1 >= 2) list.push({ block: last.block, reps: last.reps - 1 });
      else list.push(...last.block.map(t => ({ plain: t })));
      list.push(...last.block.map(t => ({ plain: t })));
    }
    row(list, 0, 0, true, true);
  }
  // the rows used above row 0 and below it
  let up = 0, down = 0;
  for (const n of nodes) { up = Math.max(up, -n.r); down = Math.max(down, n.r); }
  return { nodes, up, down, looped };
}

// Cells for several lines, stacked below `below` (the lowest row in use, or
// null for an empty grid), left edges near screen column `left`.
// lines: [{ segs, role }] -> [{ role, nodes (absolute q, r), looped }]
export function layoutLines(lines, { loop = false, below = null, left = 0 } = {}) {
  let rowTop = below === null ? 0 : below + 2;   // first free row
  const out = [];
  for (const l of lines) {
    const lay = layoutLine(l.segs, { loop });
    const r0 = rowTop + lay.up;
    const q0 = Math.round(left - r0 / 2);
    for (const n of lay.nodes) { n.q += q0; n.r += r0; }
    out.push({ ...l, nodes: lay.nodes, looped: lay.looped });
    rowTop = r0 + lay.down + 2;
  }
  return out;
}

export { towerHeight };
