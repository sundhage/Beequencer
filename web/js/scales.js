// Scale table — same order as kScales in engine/include/hexseq/engine.h.
export const SCALES = [
  { id: 'major',      name: 'Major',            short: 'maj',    steps: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'minor',      name: 'Natural minor',    short: 'min',    steps: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'harmminor',  name: 'Harmonic minor',   short: 'h.min',  steps: [0, 2, 3, 5, 7, 8, 11] },
  { id: 'melminor',   name: 'Melodic minor',    short: 'm.min',  steps: [0, 2, 3, 5, 7, 9, 11] },
  { id: 'dorian',     name: 'Dorian',           short: 'dor',    steps: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'phrygian',   name: 'Phrygian',         short: 'phr',    steps: [0, 1, 3, 5, 7, 8, 10] },
  { id: 'lydian',     name: 'Lydian',           short: 'lyd',    steps: [0, 2, 4, 6, 7, 9, 11] },
  { id: 'mixolydian', name: 'Mixolydian',       short: 'mix',    steps: [0, 2, 4, 5, 7, 9, 10] },
  { id: 'locrian',    name: 'Locrian',          short: 'loc',    steps: [0, 1, 3, 5, 6, 8, 10] },
  { id: 'majpenta',   name: 'Major pentatonic', short: 'pent',   steps: [0, 2, 4, 7, 9] },
  { id: 'minpenta',   name: 'Minor pentatonic', short: 'm.pent', steps: [0, 3, 5, 7, 10] },
  { id: 'blues',      name: 'Blues',            short: 'blues',  steps: [0, 3, 5, 6, 7, 10] },
  { id: 'wholetone',  name: 'Whole tone',       short: 'whole',  steps: [0, 2, 4, 6, 8, 10] },
  { id: 'chromatic',  name: 'Chromatic',        short: 'chr',    steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
];

export const scaleIndex = id => Math.max(0, SCALES.findIndex(s => s.id === id));
export const scaleById = id => SCALES[scaleIndex(id)];

// MIDI note of an absolute scale degree relative to root (mirrors the engine).
export function noteFromDegree(root, scaleId, degree) {
  const steps = scaleById(scaleId).steps;
  const len = steps.length;
  const oct = Math.floor(degree / len);
  return root + 12 * oct + steps[degree - oct * len];
}
