// Hex geometry helpers — pointy-top hexes, axial coordinates (q, r).
// Directions match the C++ engine: 0 E, 1 NE, 2 NW, 3 W, 4 SW, 5 SE.

export const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
export const DIR_NAMES = ['E', 'NE', 'NW', 'W', 'SW', 'SE'];

// Cycle mode order of a cell's exits: its stored order (enabled exits only),
// then any other enabled exits in direction order. Mirrors the engine.
export function cycleSeq(c) {
  const seq = [];
  for (const d of c.order || []) if (c.exits[d] && !seq.includes(d)) seq.push(d);
  c.exits.forEach((on, d) => { if (on && !seq.includes(d)) seq.push(d); });
  return seq;
}
const SQRT3 = Math.sqrt(3);

export function hexToPixel(q, r, size) {
  return { x: size * SQRT3 * (q + r / 2), y: size * 1.5 * r };
}

export function inRadius(q, r, radius) {
  const s = -q - r;
  return Math.max(Math.abs(q), Math.abs(r), Math.abs(s)) <= radius;
}

export function allHexes(radius) {
  const out = [];
  for (let r = -radius; r <= radius; r++)
    for (let q = -radius; q <= radius; q++)
      if (inRadius(q, r, radius)) out.push([q, r]);
  return out;
}

export function neighbor(q, r, dir) {
  return [q + DIRS[dir][0], r + DIRS[dir][1]];
}

// Steps between two hexes.
export function hexDistance(q1, r1, q2, r2) {
  const dq = q2 - q1, dr = r2 - r1;
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}

// Direction index from (q1,r1) to adjacent (q2,r2), or -1 if not adjacent.
export function dirBetween(q1, r1, q2, r2) {
  const dq = q2 - q1, dr = r2 - r1;
  return DIRS.findIndex(([a, b]) => a === dq && b === dr);
}

export function cornerPoints(cx, cy, size) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + size * Math.cos(a)).toFixed(2)},${(cy + size * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}

// Unit vector pointing from a hex centre towards the neighbour in `dir`.
export function dirVector(dir) {
  const p = hexToPixel(DIRS[dir][0], DIRS[dir][1], 1);
  const len = Math.hypot(p.x, p.y);
  return { x: p.x / len, y: p.y / len };
}

// Pixel position (relative to the grid centre) -> nearest hex [q, r].
export function pixelToHex(x, y, size) {
  const q = ((SQRT3 / 3) * x - y / 3) / size;
  const r = ((2 / 3) * y) / size;
  return hexRound(q, r);
}

function hexRound(q, r) {
  const s = -q - r;
  let rq = Math.round(q), rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  return [rq + 0, rr + 0]; // +0 turns -0 into 0
}
