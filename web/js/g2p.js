// English syllables to phonemes for the singing voice (channel 4).
//
// Each vocal cell holds one syllable ("hel", "lo", "world"). It is turned into
// ARPAbet phonemes by, in order:
//   1. phonemes written out in brackets: "[HH AH L OW]"
//   2. singing sounds (ooh, la, mm, shh...)
//   3. the CMU Pronouncing Dictionary (~125,000 words, contractions too: i'm,
//      don't), loaded in the background (web/dict/cmudict.txt)
//   4. a small dictionary of common song words, for before it has loaded
//   5. English spelling rules (magic e, vowel teams, r-coloured vowels, c/g
//      softening, silent letters, s -> z after voiced sounds...)
// splitWord() divides a whole word's pronunciation over its syllables (used
// when importing lyrics, which say which syllables make a word).
// A syllable that starts with "-" is the inside of a word ("ba" "-by"): a
// final y then sings "ee" rather than "eye".
// The ids match enum Phoneme in synth/include/hexseq/voice.h.

export const PHONEMES = [
  'SIL',
  'AA', 'AE', 'AH', 'AO', 'AW', 'AY', 'EH', 'ER', 'EY', 'IH', 'IY', 'OW', 'OY', 'UH', 'UW', 'AX',
  'B', 'CH', 'D', 'DH', 'F', 'G', 'HH', 'JH', 'K', 'L', 'M', 'N', 'NG', 'P', 'R', 'S', 'SH',
  'T', 'TH', 'V', 'W', 'Y', 'Z', 'ZH',
];
const ID = Object.fromEntries(PHONEMES.map((p, i) => [p, i]));
export const MAX_SYLLABLE = 12;   // phonemes the voice takes per note (kMaxSyllable)
const VOWELS = new Set(['AA', 'AE', 'AH', 'AO', 'AW', 'AY', 'EH', 'ER', 'EY', 'IH', 'IY', 'OW', 'OY', 'UH', 'UW', 'AX']);
const VOICED = new Set([...VOWELS, 'B', 'D', 'DH', 'G', 'JH', 'L', 'M', 'N', 'NG', 'R', 'V', 'W', 'Y', 'Z', 'ZH']);

// Words whose spelling the rules get wrong, and singing sounds
const DICT = {
  a: 'AH', i: 'AY', o: 'OW', oh: 'OW', ooh: 'UW', oo: 'UW', ah: 'AA', aah: 'AA', aa: 'AA', uh: 'AH', eh: 'EH',
  mm: 'M', mmm: 'M', hmm: 'HH M', hm: 'HH M', shh: 'SH', sh: 'SH', ss: 'S', zz: 'Z', bzz: 'B Z', buzz: 'B AH Z',
  la: 'L AA', na: 'N AA', da: 'D AA', ba: 'B AA', pa: 'P AA', ma: 'M AA', ta: 'T AA', ya: 'Y AA', fa: 'F AA',
  doo: 'D UW', dum: 'D AH M', dee: 'D IY', lee: 'L IY', woo: 'W UW', hey: 'HH EY', hi: 'HH AY', yeah: 'Y EH',
  wow: 'W AW', whoa: 'W OW', ha: 'HH AA', ho: 'HH OW',
  the: 'DH AX', this: 'DH IH S', that: 'DH AE T', these: 'DH IY Z', those: 'DH OW Z', they: 'DH EY',
  them: 'DH EH M', then: 'DH EH N', than: 'DH AE N', there: 'DH EH R', their: 'DH EH R', theirs: 'DH EH R Z',
  though: 'DH OW', thus: 'DH AH S', with: 'W IH DH', without: 'W IH DH AW T',
  you: 'Y UW', your: 'Y AO R', yours: 'Y AO R Z', youre: 'Y AO R', we: 'W IY', me: 'M IY', he: 'HH IY',
  she: 'SH IY', be: 'B IY', my: 'M AY', by: 'B AY', bye: 'B AY', our: 'AW ER', of: 'AH V', off: 'AO F',
  to: 'T UW', too: 'T UW', two: 'T UW', do: 'D UW', who: 'HH UW', whom: 'HH UW M', whose: 'HH UW Z',
  what: 'W AH T', was: 'W AH Z', want: 'W AA N T', wants: 'W AA N T S', watch: 'W AA CH', water: 'W AO T ER',
  is: 'IH Z', his: 'HH IH Z', as: 'AE Z', has: 'HH AE Z', does: 'D AH Z', goes: 'G OW Z', says: 'S EH Z',
  said: 'S EH D', are: 'AA R', were: 'W ER', where: 'W EH R', here: 'HH IY R', hear: 'HH IY R',
  ear: 'IY R', near: 'N IY R', dear: 'D IY R', fear: 'F IY R', tear: 'T IY R', year: 'Y IY R', clear: 'K L IY R',
  heart: 'HH AA R T', hearts: 'HH AA R T S', bear: 'B EH R', wear: 'W EH R', pear: 'P EH R',
  one: 'W AH N', once: 'W AH N S', none: 'N AH N', done: 'D AH N', gone: 'G AO N', come: 'K AH M',
  comes: 'K AH M Z', some: 'S AH M', love: 'L AH V', loves: 'L AH V Z', above: 'AX B AH V', dove: 'D AH V',
  glove: 'G L AH V', move: 'M UW V', prove: 'P R UW V', lose: 'L UW Z', give: 'G IH V',
  live: 'L IH V', have: 'HH AE V', eye: 'AY', eyes: 'AY Z', four: 'F AO R', pour: 'P AO R', door: 'D AO R',
  floor: 'F L AO R', poor: 'P UH R', sure: 'SH UH R', could: 'K UH D', would: 'W UH D', should: 'SH UH D',
  good: 'G UH D', wood: 'W UH D', stood: 'S T UH D', book: 'B UH K', look: 'L UH K', took: 'T UH K',
  cook: 'K UH K', hook: 'HH UH K', foot: 'F UH T', put: 'P UH T', push: 'P UH SH', pull: 'P UH L',
  full: 'F UH L', bull: 'B UH L', through: 'TH R UW', thought: 'TH AO T', brought: 'B R AO T',
  bought: 'B AO T', caught: 'K AO T', taught: 'T AO T', enough: 'IH N AH F', tough: 'T AH F', rough: 'R AH F',
  laugh: 'L AE F', night: 'N AY T', light: 'L AY T', eight: 'EY T', weight: 'W EY T', height: 'HH AY T',
  friend: 'F R EH N D', friends: 'F R EH N D Z', head: 'HH EH D', dead: 'D EH D', bread: 'B R EH D',
  read: 'R IY D', ready: 'R EH D IY', heavy: 'HH EH V IY', heaven: 'HH EH V AX N', breath: 'B R EH TH',
  dream: 'D R IY M', world: 'W ER L D', word: 'W ER D', words: 'W ER D Z', work: 'W ER K', worth: 'W ER TH',
  girl: 'G ER L', get: 'G EH T', gift: 'G IH F T', begin: 'B IH G IH N', together: 'T AX G EH DH ER',
  forever: 'F ER EH V ER', never: 'N EH V ER', ever: 'EH V ER', every: 'EH V R IY', baby: 'B EY B IY',
  maybe: 'M EY B IY', lady: 'L EY D IY', only: 'OW N L IY', any: 'EH N IY', many: 'M EH N IY',
  again: 'AX G EH N', against: 'AX G EH N S T', alone: 'AX L OW N', away: 'AX W EY', around: 'AX R AW N D',
  about: 'AX B AW T', tonight: 'T AX N AY T', today: 'T AX D EY', tomorrow: 'T AX M AA R OW',
  people: 'P IY P AX L', music: 'M Y UW Z IH K', beautiful: 'B Y UW T IH F AX L', blue: 'B L UW', true: 'T R UW',
  new: 'N UW', knew: 'N UW', few: 'F Y UW', view: 'V Y UW', sky: 'S K AY', fly: 'F L AY', cry: 'K R AY',
  try: 'T R AY', why: 'W AY', high: 'HH AY', sigh: 'S AY', lie: 'L AY', die: 'D AY', pie: 'P AY', tie: 'T AY',
  shine: 'SH AY N', fire: 'F AY ER', higher: 'HH AY ER', hour: 'AW ER', flower: 'F L AW ER', power: 'P AW ER',
  bee: 'B IY', bees: 'B IY Z', honey: 'HH AH N IY', money: 'M AH N IY', hive: 'HH AY V', hum: 'HH AH M',
  sing: 'S IH NG', song: 'S AO NG', long: 'L AO NG', strong: 'S T R AO NG', wrong: 'R AO NG',
  hello: 'HH AH L OW', beequencer: 'B IY K W EH N S ER', sequence: 'S IY K W AX N S',
  oui: 'W IY', oops: 'UW P S', yes: 'Y EH S', us: 'AH S', bus: 'B AH S', plus: 'P L AH S',
  kiss: 'K IH S', miss: 'M IH S', ocean: 'OW SH AX N', woman: 'W UH M AX N', women: 'W IH M AX N',
  child: 'CH AY L D', wild: 'W AY L D', mind: 'M AY N D', kind: 'K AY N D', find: 'F AY N D',
  behind: 'B IH HH AY N D', blind: 'B L AY N D', wind: 'W IH N D', old: 'OW L D', cold: 'K OW L D',
  gold: 'G OW L D', hold: 'HH OW L D', told: 'T OW L D', soul: 'S OW L', control: 'K AX N T R OW L',
  most: 'M OW S T', both: 'B OW TH', post: 'P OW S T', ghost: 'G OW S T', ok: 'OW K EY', okay: 'OW K EY',
};

// ---------------------------------------------------------------------------

const isV = ch => !!ch && 'aeiou'.includes(ch);
const isVy = ch => !!ch && 'aeiouy'.includes(ch);

// Spelling rules: the syllable's letters -> phoneme names
function spell(word, inner) {
  const w = word;
  const out = [];
  const n = w.length;
  const at = (i, s) => w.startsWith(s, i);
  const endsAfter = (i, len) => i + len >= n;              // nothing left after this chunk
  // a single consonant then a silent final e: the vowel before says its name
  const magicE = i => {
    let j = i + 1;
    if (j < n && !isVy(w[j]) && w[j + 1] === 'e' && j + 2 === n && w[j] !== 'w' && w[j] !== 'x') return true;
    // "-ste"/"-the" style digraphs: bathe, paste
    if (j + 2 < n && (at(j, 'th') || at(j, 'st') || at(j, 'ng')) && w[j + 2] === 'e' && j + 3 === n) return at(j, 'th');
    return false;
  };
  let i = 0;
  const push = (...ps) => out.push(...ps);
  while (i < n) {
    const c = w[i], rest = w.slice(i);
    const prevV = i > 0 && isVy(w[i - 1]);
    // ---- vowel teams and r-coloured vowels (longest first)
    const tries = [
      ['eigh', ['EY']], ['augh', ['AO']], ['ough', ['AO']], ['igh', ['AY']],
      ['tion', ['SH', 'AX', 'N']], ['sion', ['ZH', 'AX', 'N']], ['ture', ['CH', 'ER']],
      ['eer', ['IY', 'R']], ['ear', endsAfter(i, 3) ? ['IY', 'R'] : ['ER']], ['air', ['EH', 'R']],
      ['are', endsAfter(i, 3) ? ['EH', 'R'] : null], ['ire', endsAfter(i, 3) ? ['AY', 'ER'] : null],
      ['ore', endsAfter(i, 3) ? ['AO', 'R'] : null], ['ure', endsAfter(i, 3) ? ['Y', 'UH', 'R'] : null],
      ['our', ['AW', 'ER']], ['oor', ['AO', 'R']], ['oar', ['AO', 'R']],
      ['eau', ['OW']], ['ee', ['IY']], ['ea', ['IY']], ['ei', ['EY']], ['ey', endsAfter(i, 2) ? ['IY'] : ['EY']],
      ['ay', ['EY']], ['ai', ['EY']], ['oa', ['OW']], ['oe', endsAfter(i, 2) ? ['OW'] : null],
      ['oo', ['UW']], ['ou', ['AW']],
      ['ow', /(^|[^aeiou])(l|r|kn|sh|sn|bl|fl|gl|gr|thr|cr|sl|st)$/.test(w.slice(0, i)) || (i === 0 && n <= 3 && w !== 'ow') ? ['OW'] : ['AW']],
      ['oy', ['OY']], ['oi', ['OY']], ['aw', ['AO']], ['au', ['AO']], ['ew', ['UW']], ['ue', ['UW']], ['ui', ['UW']],
      ['ie', endsAfter(i, 2) ? (i <= 2 ? ['AY'] : ['IY']) : ['IY']],
      ['ar', isV(w[i + 2] || '') ? null : ['AA', 'R']],
      ['er', isV(w[i + 2] || '') ? null : ['ER']], ['ir', isV(w[i + 2] || '') ? null : ['ER']],
      ['ur', isV(w[i + 2] || '') ? null : ['ER']], ['yr', ['ER']],
      ['or', isV(w[i + 2] || '') ? null : ['AO', 'R']],
      ['all', ['AO', 'L']], ['alk', ['AO', 'K']], ['old', ['OW', 'L', 'D']], ['olt', ['OW', 'L', 'T']],
      ['ind', endsAfter(i, 3) ? ['AY', 'N', 'D'] : null],
      ['wa', i === 0 || !isV(w[i - 1]) ? (/^wa(r|ter|s|sh|tch|nt|ll)/.test(rest) ? null : ['W', 'AA']) : null],
    ];
    let hit = false;
    for (const [pat, ph] of tries) if (ph && at(i, pat)) { push(...ph); i += pat.length; hit = true; break; }
    if (hit) continue;
    // ---- consonant clusters
    const cons = [
      ['tch', ['CH']], ['dge', ['JH']], ['sch', ['S', 'K']],
      ['ch', ['CH']], ['sh', ['SH']], ['th', ['TH']], ['ph', ['F']], ['wh', ['W']], ['ck', ['K']],
      ['ng', ['NG']], ['nk', ['NG', 'K']], ['qu', ['K', 'W']],
      ['kn', i === 0 ? ['N'] : null], ['wr', i === 0 ? ['R'] : null], ['gn', i === 0 || endsAfter(i, 2) ? ['N'] : null],
      ['mb', endsAfter(i, 2) ? ['M'] : null], ['gh', i === 0 ? ['G'] : []],
      ['le', endsAfter(i, 2) && i > 0 && !isVy(w[i - 1]) ? ['AX', 'L'] : null],
    ];
    for (const [pat, ph] of cons) if (ph && at(i, pat)) { push(...ph); i += pat.length; hit = true; break; }
    if (hit) continue;
    // ---- single letters
    const next = w[i + 1] || '';
    if (c === next && !isV(c)) { i++; continue; }   // doubled consonant: once
    switch (c) {
      case 'a': push(magicE(i) ? 'EY' : endsAfter(i, 1) ? 'AA' : 'AE'); break;
      case 'e':
        if (endsAfter(i, 1) && i > 0 && out.some(p => VOWELS.has(p))) break;   // silent final e
        push(magicE(i) ? 'IY' : endsAfter(i, 1) ? 'IY' : 'EH'); break;
      case 'i': push(magicE(i) ? 'AY' : endsAfter(i, 1) && i > 0 ? 'IY' : 'IH'); break;
      case 'o': push(magicE(i) ? 'OW' : endsAfter(i, 1) ? 'OW' : 'AA'); break;
      case 'u': push(magicE(i) ? 'UW' : endsAfter(i, 1) ? 'UW' : (/^[bpf]u(ll|sh|t$)/.test(w.slice(i - 1)) ? 'UH' : 'AH')); break;
      case 'y':
        if (i === 0 && isV(next)) push('Y');
        else if (endsAfter(i, 1)) push(inner || out.some(p => VOWELS.has(p)) ? 'IY' : 'AY');
        else if (magicE(i)) push('AY');
        else push(isV(next) ? 'Y' : 'IH');
        break;
      case 'c': push('eiy'.includes(next) && next ? 'S' : 'K'); break;
      case 'g': push('eiy'.includes(next) && next && !/^g(et|ive|ift|ir|ild|ig)/.test(rest) ? 'JH' : 'G'); break;
      case 'x': push(...(i === 0 ? ['Z'] : ['K', 'S'])); break;
      case 's': {
        // final s after a voiced sound is a z in speech (later sung as s, see syllableToPhonemes);
        // "s" between vowels is a z (rose)
        const last = out[out.length - 1];
        if (endsAfter(i, 1) && last && VOICED.has(last) && !VOWELS.has(last)) push('Z');
        else if (prevV && isV(next) && magicE(i - 1)) push('Z');
        else push('S');
        break;
      }
      case 'b': push('B'); break; case 'd': push('D'); break; case 'f': push('F'); break;
      case 'h': if (isVy(next)) push('HH'); break;
      case 'j': push('JH'); break; case 'k': push('K'); break; case 'l': push('L'); break;
      case 'm': push('M'); break; case 'n': push('N'); break; case 'p': push('P'); break;
      case 'q': push('K'); break; case 'r': push('R'); break; case 't': push('T'); break;
      case 'v': push('V'); break; case 'w': push('W'); break; case 'z': push('Z'); break;
      default: break;
    }
    i++;
  }
  return out;
}

// ---------------------------------------------------------------------------
// The CMU Pronouncing Dictionary: one line per word, one character per phoneme

let CMU = null;                 // Map word -> phoneme names
let dictVer = 0;
let loading = null;
export const dictionaryVersion = () => dictVer;      // changes when the dictionary arrives
export const hasDictionary = () => !!CMU;

export function setDictionaryText(text) {
  if (text.includes('\r')) text = text.replace(/\r/g, '');   // a Windows checkout may have CRLF line ends
  const nl = text.indexOf('\n');
  const header = text.slice(0, nl);
  const names = header.slice(header.indexOf(': ') + 2).split(',');
  const CODE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN';
  const map = new Map();
  let i = nl + 1;
  while (i < text.length) {
    const sp = text.indexOf(' ', i);
    let end = text.indexOf('\n', sp);
    if (sp < 0) break;
    if (end < 0) end = text.length;
    const codes = text.slice(sp + 1, end);
    const ph = new Array(codes.length);
    for (let k = 0; k < codes.length; k++) ph[k] = names[CODE.indexOf(codes[k])];
    map.set(text.slice(i, sp), ph);
    i = end + 1;
  }
  CMU = map;
  dictVer++;
}

// Loads the dictionary once (call it early; everything works without it meanwhile)
export function loadDictionary(url = new URL('../dict/cmudict.txt', import.meta.url)) {
  if (!loading) {
    loading = fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.text(); })
      .then(setDictionaryText)
      .catch(err => { loading = null; console.warn('pronouncing dictionary not loaded:', err.message); });
  }
  return loading;
}

const normWord = t => String(t ?? '').toLowerCase().replace(/[’‘`]/g, "'").replace(/[^a-z']/g, '').replace(/^'+|'+$/g, m => (m && t.startsWith("'") ? m : ''));
const cmuLookup = w => CMU?.get(w) || CMU?.get(w.replace(/'/g, '')) || null;

// sounds that are singing, not words: our own spellings first
const SINGING = new Set(['mm', 'mmm', 'hmm', 'hm', 'shh', 'sh', 'ss', 'zz', 'bzz', 'ooh', 'oo', 'aah', 'aa', 'ah', 'oh', 'uh', 'eh',
  'doo', 'dum', 'woo', 'whoa', 'la', 'na', 'da', 'ba', 'pa', 'ma', 'ta', 'ya', 'fa', 'ha', 'ho', 'hey', 'hi', 'dee', 'lee', 'wow', 'yeah', 'beequencer']);

// A whole word's phonemes over n syllables (or null): consonants between two
// vowels go to the next syllable, except the first of two or more (kept as a
// coda), and common clusters (pl, tr, st...) stay together.
const ONSETS = new Set(['P R', 'P L', 'T R', 'K R', 'K L', 'B R', 'B L', 'G R', 'G L', 'D R', 'F R', 'F L', 'TH R', 'S T', 'S P', 'S K', 'S L', 'S M', 'S N', 'S W', 'K W', 'T W', 'SH R']);
export function splitWord(word, n) {
  const ph = cmuLookup(normWord(word)) || (n > 1 ? spell(normWord(word).replace(/'/g, ''), false) : null);
  if (!ph || !n) return null;
  const nuclei = ph.map((p, i) => (VOWELS.has(p) ? i : -1)).filter(i => i >= 0);
  if (nuclei.length !== n) return null;
  const parts = [];
  let start = 0;
  for (let s = 0; s < n - 1; s++) {
    const a = nuclei[s], b = nuclei[s + 1];
    const cons = ph.slice(a + 1, b);
    let take = cons.length <= 1 ? cons.length : 1;          // consonants that start the next syllable
    if (cons.length >= 2 && ONSETS.has(cons.slice(-2).join(' '))) take = 2;
    const cut = b - take;
    parts.push(ph.slice(start, cut));
    start = cut;
  }
  parts.push(ph.slice(start));
  // a word-final s is sung unvoiced, as in syllableToPhonemes
  const last = parts[parts.length - 1], w = normWord(word);
  if (last[last.length - 1] === 'Z' && w.endsWith('s') && !KEEP_Z.has(w)) last[last.length - 1] = 'S';
  return parts;
}

// A word typed over several cells with hyphens ("ar-", "ma-", "gedd-", "on"):
// the whole word's pronunciation, cut into one part per cell. Each part gets
// as many vowels as its letters suggest (evenly if that doesn't add up); the
// consonants between two parts go where the spelling puts them ("gedd-" keeps
// its d, "ma-" + "gedd" gives the g to the next part), else by the usual onsets.
// Returns an array of phoneme arrays, or null (an unknown word, or too few vowels
// for the parts).
const stripHy = t => String(t ?? '').trim().replace(/^-+|-+$/g, '');
export function splitWordParts(texts) {
  const parts = texts.map(stripHy);
  const n = parts.length;
  const word = normWord(parts.join(''));
  if (!n || !word) return null;
  const ph = cmuLookup(word);                // a word the dictionary doesn't know: null (sung part by part)
  if (!ph) return null;
  const nuclei = ph.map((p, i) => (VOWELS.has(p) ? i : -1)).filter(i => i >= 0);
  if (nuclei.length < n) return null;
  // vowels per part from its letters (a silent e at the very end doesn't count)
  let counts = parts.map((t, i) => {
    const w = t.toLowerCase().replace(/[^a-z]/g, '');
    const g = (w.match(/[aeiouy]+/g) || []).length;
    return i === n - 1 && g > 1 && /[^aeiouy]e$/.test(w) ? g - 1 : g;
  });
  if (counts.some(c => c < 1) || counts.reduce((a, b) => a + b, 0) !== nuclei.length) {
    const base = Math.floor(nuclei.length / n), extra = nuclei.length % n;
    counts = parts.map((_, i) => base + (i < extra ? 1 : 0));
  }
  const out = [];
  let start = 0, k = 0;
  for (let s = 0; s < n - 1; s++) {
    k += counts[s];
    const a = nuclei[k - 1], b = nuclei[k];
    const cons = ph.slice(a + 1, b);
    const prevCons = /[^aeiouy]$/i.test(parts[s]), nextCons = /^[^aeiouy]/i.test(parts[s + 1]);
    let take;                                   // consonants that start the next part
    if (!nextCons) take = 0;
    else if (!prevCons) take = cons.length;
    else {
      take = cons.length <= 1 ? cons.length : (cons.length >= 2 && ONSETS.has(cons.slice(-2).join(' ')) ? 2 : 1);
      if (cons.length >= 2) take = Math.min(take, cons.length - 1);
    }
    const cut = b - take;
    out.push(ph.slice(start, cut));
    start = cut;
  }
  out.push(ph.slice(start));
  const last = out[n - 1];
  if (last[last.length - 1] === 'Z' && word.endsWith('s') && !KEEP_Z.has(word)) last[last.length - 1] = 'S';
  return out.map(p => p.slice(0, MAX_SYLLABLE));
}

// short words that keep their z
const KEEP_Z = new Set(['is', 'his', 'as', 'has', 'was', 'does', 'goes', 'says', 'these', 'those', 'whose', 'lose', 'rose', 'nose', 'close', 'choose']);

// "hel" -> ['HH','EH','L'] (phoneme names); [] for an empty syllable
export function syllableToPhonemes(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return [];
  const bracket = raw.match(/^\[([^\]]*)\]$/);
  if (bracket) return bracket[1].toUpperCase().split(/[\s,]+/).filter(p => p in ID && p !== 'SIL').slice(0, MAX_SYLLABLE);
  const inner = raw.startsWith('-');
  const word = raw.toLowerCase().replace(/[’']/g, '').replace(/[^a-z]/g, '');
  if (!word) return [];
  let ph;
  const cmu = inner ? null : cmuLookup(normWord(raw));
  if (!inner && SINGING.has(word) && DICT[word]) ph = DICT[word].split(' ');
  else if (cmu) ph = [...cmu];
  else if (!inner && DICT[word]) ph = DICT[word].split(' ');
  else ph = spell(word, inner);
  ph = ph.filter(Boolean);
  // a word-final s is sung unvoiced (stars, dreams, bees), so it follows the hard
  // consonants; write z for a buzz (buzz, zz)
  if (ph[ph.length - 1] === 'Z' && word.endsWith('s') && !KEEP_Z.has(word)) ph[ph.length - 1] = 'S';
  return ph.slice(0, MAX_SYLLABLE);
}

// The same as engine ids (Uint8Array) for the worklet
export function syllableIds(text) {
  return syllableToPhonemes(text).map(p => ID[p]);
}

// Cleans what a user typed into a cell's syllable field
export function cleanSyllable(text) {
  return String(text ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 24);
}

// ---------------------------------------------------------------------------
// Timing: how long the voice sings before and after a syllable's vowel, in
// seconds (the segment lengths in VoiceSynth::buildTimeline). The voice sends a
// note early by its onset, so the vowel, where the beat is heard, lands on time.

const KIND = {};
for (const p of ['AA', 'AE', 'AH', 'AO', 'EH', 'ER', 'IH', 'IY', 'UH', 'UW', 'AX']) KIND[p] = 'vowel';
for (const p of ['AW', 'AY', 'EY', 'OW', 'OY']) KIND[p] = 'diph';
for (const p of ['B', 'D', 'G', 'K', 'P', 'T']) KIND[p] = 'stop';
for (const p of ['CH', 'JH']) KIND[p] = 'affric';
for (const p of ['L', 'R', 'W', 'Y']) KIND[p] = 'glide';
for (const p of ['M', 'N', 'NG']) KIND[p] = 'nasal';
for (const p of ['DH', 'F', 'S', 'SH', 'TH', 'V', 'Z', 'ZH']) KIND[p] = 'fric';
KIND.HH = 'asp';
const DUR = { CH: 0.09, JH: 0.08, DH: 0.06, F: 0.1, HH: 0.07, L: 0.07, M: 0.08, N: 0.08, NG: 0.08, R: 0.07,
  S: 0.1, SH: 0.1, TH: 0.09, V: 0.06, W: 0.06, Y: 0.06, Z: 0.08, ZH: 0.08 };
const UNVOICED = new Set(['CH', 'F', 'HH', 'K', 'P', 'S', 'SH', 'T', 'TH']);

function consonantTime(p, onset, prev, len) {
  switch (KIND[p]) {
    case 'stop': return ((onset ? 0.025 : 0.045) + 0.015 + (onset && UNVOICED.has(p) && prev !== 'S' ? 0.035 : 0)) * len;
    case 'affric': return ((onset ? 0.025 : 0.045) + 0.015 + DUR[p] - 0.03) * len;
    case 'vowel': return 0.13 * len;
    case 'diph': return 0.23 * len;
    default: return (DUR[p] || 0) * len;
  }
}

// { onset, coda } in seconds for phoneme names (as syllableToPhonemes gives them);
// len: the voice's consonant length setting
export function syllableTiming(ph, len = 1) {
  if (!ph.length) return { onset: 0, coda: 0 };
  let nuc = ph.findIndex(p => VOWELS.has(p));
  if (nuc < 0) { nuc = ph.length - 1; for (let i = ph.length - 1; i >= 0; i--) if (VOICED.has(ph[i])) { nuc = i; break; } }
  let onset = 0, coda = KIND[ph[nuc]] === 'diph' ? 0.14 * len : 0;
  // the ear hears a syllable start where it gets voiced: glides and nasals
  // just before the vowel (the r of "str", the l of "pl") count half
  let sonorant = true;
  for (let i = nuc - 1; i >= 0; i--) {
    const k = KIND[ph[i]];
    sonorant = sonorant && (k === 'glide' || k === 'nasal');
    onset += consonantTime(ph[i], true, ph[i - 1], len) * (sonorant ? 0.5 : 1);
  }
  for (let i = nuc + 1; i < ph.length; i++) coda += consonantTime(ph[i], false, ph[i - 1], len);
  return { onset, coda };
}
