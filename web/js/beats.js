// Basic drum beats for the Beats… popup. Tracks follow the default kit order:
// Kick, Snare, Clap, Closed hat, Open hat, Perc, Crash. One character per 1/16
// step: X = accent (127), x = normal (100), o = soft (70), . = off.

export const BEATS = [
  { name: 'House', bpm: 124, swing: 0, rows: [
    'x...x...x...x...', '................', '....x.......x...',
    '.x.x.x.x.x.x.x.x', '..x...x...x...x.', '.......x..x.....', '................'] },
  { name: 'Techno', bpm: 130, swing: 0, rows: [
    'X...x...x...x...', '................', '....o.......o...',
    '..x...x...x...x.', '................', '...x..x...x..x..', '................'] },
  { name: 'Trance', bpm: 138, swing: 0, rows: [
    'x...x...x...x...', '................', '....x.......x...',
    'oooooooooooooooo', '..x...x...x...x.', '................', 'x...............'] },
  { name: 'Disco', bpm: 118, swing: 0, rows: [
    'x...x...x...x...', '....x.......x...', '................',
    'x...x...x...x...', '..x...x...x...x.', '......o.......o.', '................'] },
  { name: 'UK Garage', bpm: 132, swing: 35, rows: [
    'x......x..x.....', '................', '....x.......x...',
    '..x...x...x...x.', '..............x.', '.o...o...o...o..', '................'] },
  { name: 'Breakbeat', bpm: 130, swing: 10, rows: [
    'x.....x...x.....', '....x.......x..o', '................',
    'x.x.x.x.x.x.x.x.', '...............x', '................', '................'] },
  { name: 'Electro', bpm: 125, swing: 0, rows: [
    'x.....x.x.......', '................', '....x.......x...',
    'x.x.x.x.x.x.x.x.', '................', '...x......x.....', '................'] },
  { name: 'Drum & Bass', bpm: 174, swing: 0, rows: [
    'x.........x.....', '....x.......x...', '................',
    'x.x.x.x.x.x.x.x.', '.......o........', '..........o..o..', '................'] },
  { name: 'Hip-hop', bpm: 90, swing: 30, rows: [
    'x......x.x......', '....x.......x...', '................',
    'x.x.x.x.x.x.x.x.', '..............o.', '................', '................'] },
  { name: 'Trap', bpm: 140, swing: 0, rows: [
    'x.......x.x.....', '........x.......', '........x.......',
    'xoxoxoxoxoxoxxxx', '................', '..............o.', '................'] },
  { name: 'Reggaeton', bpm: 95, swing: 0, rows: [
    'x...x...x...x...', '...x..x....x..x.', '................',
    'o.o.o.o.o.o.o.o.', '................', '................', '................'] },
  { name: 'Funk', bpm: 100, swing: 15, rows: [
    'x..x..x...x..x..', '....x..o.o..x..o', '................',
    'XoxoXoxoXoxoXoxo', '..............x.', '................', '................'] },
  { name: 'Rock', bpm: 110, swing: 0, rows: [
    'x.......x.x.....', '....x.......x...', '................',
    'x.x.x.x.x.x.x.x.', '................', '................', 'x...............'] },
  { name: 'Empty', bpm: null, swing: 0, rows: [] },
];

const VEL = { X: 127, x: 100, o: 70 };

// Steps (16 values) for track index `ti` of a beat.
export function beatSteps(beat, ti) {
  const row = beat.rows[ti] || '';
  return Array.from({ length: 16 }, (_, i) => VEL[row[i]] || 0);
}
