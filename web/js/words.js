// Words over several cells: a syllable ending in a hyphen ("ar-") goes on in
// the next cell, as does one starting with a hyphen ("-on"). The chain is
// followed through the cells' exits (holds are passed through; where a cell
// has several exits, the first that goes on with the word is taken), the whole
// word is looked up once and each cell sings its own part of it (a word the
// dictionary doesn't know is sung part by part), so
// "ar-" "ma-" "gedd-" "on" sounds like "armageddon", not four words.
//
// makeSungText(getCell) returns sungText(cell): what that cell's voice note-on
// sings ("[AA R]" for a part, the plain syllable otherwise).

import { DIRS } from './hexgrid.js';
import { splitWordParts } from './g2p.js';

const MAX_PARTS = 12;
const endsJoin = c => /-$/.test(String(c?.syl ?? '').trim());
const startsJoin = c => /^-/.test(String(c?.syl ?? '').trim());
const sings = c => c && !c.rest && !c.hold && String(c.syl ?? '').trim() !== '';

export function makeSungText(getCell) {
  const at = (q, r) => getCell(`${q},${r}`);
  // the singing cells right after c: through its exits, passing holds
  function nextCells(c, seen = new Set()) {
    const out = [];
    c.exits?.forEach((on, d) => {
      if (!on) return;
      const n = at(c.q + DIRS[d][0], c.r + DIRS[d][1]);
      const k = n && `${n.q},${n.r}`;
      if (!n || seen.has(k)) return;
      seen.add(k);
      if (n.hold) out.push(...nextCells(n, seen));
      else out.push(n);
    });
    return out;
  }
  // ...and right before it: cells whose exit points here, passing holds
  function prevCells(c, seen = new Set()) {
    const out = [];
    for (let d = 0; d < 6; d++) {
      const p = at(c.q + DIRS[d][0], c.r + DIRS[d][1]);
      const k = p && `${p.q},${p.r}`;
      if (!p || seen.has(k) || !p.exits?.[(d + 3) % 6]) continue;
      seen.add(k);
      if (p.hold) out.push(...prevCells(p, seen));
      else out.push(p);
    }
    return out;
  }
  const joins = (a, b) => sings(a) && sings(b) && (endsJoin(a) || startsJoin(b));

  return function sungText(c) {
    if (!c) return undefined;
    const own = () => (c.ph ? `[${c.ph}]` : c.syl);   // its own: as an import gave it, or as typed
    if (!sings(c) || (!endsJoin(c) && !startsJoin(c) && !prevCells(c).some(p => joins(p, c)))) return own();
    const chain = [c], seen = new Set([`${c.q},${c.r}`]);
    for (let cur = c; chain.length < MAX_PARTS;) {      // back to the word's start
      const p = prevCells(cur).find(x => joins(x, cur) && !seen.has(`${x.q},${x.r}`));
      if (!p) break;
      chain.unshift(p); seen.add(`${p.q},${p.r}`); cur = p;
    }
    for (let cur = c; chain.length < MAX_PARTS;) {      // on to its end
      const n = nextCells(cur).find(x => joins(cur, x) && !seen.has(`${x.q},${x.r}`));
      if (!n) break;
      chain.push(n); seen.add(`${n.q},${n.r}`); cur = n;
    }
    // a single cell, or a word an import already split (every part has its pronunciation)
    if (chain.length < 2 || chain.every(x => x.ph)) return own();
    const i = chain.indexOf(c);
    const mine = splitWordParts(chain.map(x => x.syl))?.[i];
    if (mine?.length) return `[${mine.join(' ')}]`;
    // not in the dictionary: each part on its own (an imported one as the import
    // said), the later ones read as the inside of a word (no word-initial rules)
    if (c.ph) return own();
    const text = String(c.syl).trim().replace(/^-+|-+$/g, '');
    return i > 0 ? `-${text}` : text;
  };
}
