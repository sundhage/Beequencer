# Beequencer

**Try it:** https://sundhage.github.io/Beequencer/ (Chrome or Edge recommended)

A step sequencer where each step is a hexagonal cell. A cell holds an optional
note (or a rest), velocity, gate, duration, up to four parameter changes (MIDI CC
or pitch bend, set or ramped) and exits to any of its six neighbours. Playheads
start on start cells and walk the exits. A cell with no exits ends its playhead,
otherwise the pattern loops.

**Duration** is a note value by default (1/16, 1/8…: it follows the tempo).
Switch it to **ms** for a fixed time that ignores the tempo, or to **± ms** to
lengthen or shorten the previous step by that much (each playhead remembers its
last step length; forks inherit it; 5 ms to 60 s). The cell shows `250ms` or
`+40ms`.

## Pitch

- A **start cell** defines the **root note and scale** (for example A3 minor
  pentatonic). These are applied only when a playhead starts there; passing the
  start cell again later in a loop does not reset anything.
- Every playhead carries a key (root + scale) and its current position in it.
  Forked playheads inherit both.
- A **relative** cell (the default) moves ±N **scale steps from the previous
  note**. In a 5-note scale +5 is an octave, in a 7-note scale +7. Loops whose
  steps add up to 0 repeat exactly; others climb or fall. Notes fold back by
  octaves at the edges of the MIDI range.
- A **static note** cell plays an exact note. Later relative steps continue from
  it. If it isn't in the scale, a step of 0 repeats it, +1 goes to the scale
  note above and −1 to the scale note below.
- A **rest** plays nothing and doesn't move the position.
- A **hold** (`⌒` on the grid, key `H`) plays no new note and sends no note-off:
  the previous note keeps sounding through it, whatever that note's gate.
  Parameter changes (CC, pitch bend, ramps) on the hold cell still apply, so you
  can bend or sweep a long note. The hold's gate decides when the note ends;
  several holds in a row make one long note. A hold after a rest is silent.
  Stop, lifetime and merges end a held note properly.
- **Change key here** (explicit, on non-start cells) sets a new root (pitch
  class) and scale. The current pitch stays the reference, so the next steps
  continue from where the melody is, in the new key.
- A start cell can have a **lifetime** in steps (empty = unlimited). Each cell
  entered counts as one step, starting with the start cell itself. With 20, steps
  1–20 play; when step 21 would begin, every playhead that came from that start
  cell (forks included, they share the count) ends, and notes still sounding are
  cut. Other start cells are unaffected. The grid shows it as `↓20`.
- **Any cell can change the lifetime** of the playhead passing it: tick **set**
  next to Lifetime and enter the steps (empty = forever). The count starts at that
  cell, so `4` means that cell and three more. It can make the lifetime longer,
  shorter or endless. Cells without **set** leave it alone, and a start cell's
  lifetime only applies to playheads that start there (start cells default to
  forever). A cell inside a loop sets the lifetime again on every pass. A playhead
  whose lifetime a cell changes leaves its old family: it stops alone, and forks
  it makes from there follow it. The grid shows these cells as `↓4` or `↓∞`.
- **Emitters:** a start cell can **emit** new playheads at an interval: set
  **Emit every** (1/16 to 8 bars) in its Playhead section, and optionally how
  many **times** in all (empty = for ever; the playhead at Play counts as the
  first). Each new playhead starts on the interval's beat, as if the start cell
  were pressed again: same channel, key and lifetime. At most **Playheads**
  (Settings) of one emitter's playheads, forks included, are alive at once, so
  give them a lifetime or let paths end, and you get canons, swarms and
  overlapping rounds. An emitter added while playing starts on the next beat of
  its interval. Emitting start cells show ✦ in the grid.
- **Velocity** is absolute by default. Tick **relative** to change the velocity
  of the playhead's previous note instead (−64…+64, clamped to 1–127; double-click
  the slider for ±0). Rests and holds don't change it, forks inherit it, and a
  playhead's velocity before its first note is 100.
- **Parameter changes** can also be **relative**: the value is added to the
  channel's current value of that CC or pitch bend (clamped), and a relative ramp
  glides from the current value to current + change. The current value is the
  last one any cell sent on that channel; at Play every CC and the bend start at 0.
- While playing, a badge on each playhead shows the note it actually played, and
  for playheads with a lifetime, how many steps are left.
- Patterns saved before this change load as static notes, so they sound the
  same as before.

## Drum cells and colours

Cells live in two worlds, decided by the start cells that reach them (following
every exit):

- **Synth cells** are reached from start cells on channels 1–3. Synth playheads
  flow freely through each other's cells, so a melody on Synth 1 can walk the same
  path as one on Synth 2.
- **Drum cells** are reached from a start cell on **channel 10 · Drums**. Instead of
  pitch they pick **drums** (Kick, Snare, Clap, Closed hat, Open hat, Perc, Crash),
  all hit at once; none is a silent step. Keys **1–7** toggle them. Velocity
  (absolute or relative), duration, exits, cycle order, forks and lifetime work as
  for any cell, so loops of different lengths make polyrhythms.
- A drum cell's **parameter changes** pick a drum setting (such as Kick · Pitch or
  Open hat · Decay). Each is sent as a CC on channel 10 (kick 20–27, snare 28–35,
  clap 36–43, closed hat 44–51, open hat 52–59, perc 60–67, crash 68–75, in the
  order of the Drums tab's sliders), so an external drum machine can follow too.
  Relative changes start from the current Drums tab settings.
- A cell reached from both worlds is a **conflict**: it gets a red dashed outline
  and a note in the panel. Drum playheads hit its drums, synth playheads play its
  notes, but keep the worlds apart. Cells no start cell reaches are grey with a
  dashed outline.

Colours: a cell takes the colour of the channel that reaches it (Synth 1 yellow,
Synth 2 turquoise, Synth 3 pink, drums coral). A cell several synths share is
split into slices of their colours. Cells light up in the colour of each playhead
that passes. Cells may change the sounds while playing; when playback stops (by
Stop or because every playhead has ended) the synths and drums go back to their
saved sounds once the last notes have faded (the longest release or drum tail).
A Play before that resets them right away, so every Play starts from the saved
sounds.

## Help: lessons and demos

**❓ Help** in the header opens a popup with the lessons and the demos side by
side. The lessons are short and guided. Each starts from a small
pattern (with the standard sounds) and a card beside the grid says what to try:
the button or field to use is highlighted, hexes to draw on pulse, and the card
moves on by itself when the pattern shows the step is done. **Show me** does a step
for you, **Skip ›** jumps ahead, **×** leaves; the notice then offers to bring back
what was open before. Finished lessons get a ✓ in the list (kept in the browser).

The basics so far: 1. Cells and playheads, 2. Loops, 3. Static notes (every cell
names its note: the easy way to write a melody), 4. Relative steps (steps that
follow the note before them, in the start cell's scale: move a whole melody by
changing one note, octaves, loops that don't drift), 5. Rests and holds. Then:
6. Branching (cycle exits with repeat counts, random exits and the seed), 7. Forks
(lines at the same time, a delayed line, the playhead limit and merge), 8. Drums
(drum cells, selecting several cells, and a 3-against-4 polyrhythm). While a
lesson runs, the view keeps the cells clear of the lesson card. Lessons live in
`web/js/tutorial.js`: a lesson is a starting pattern plus steps with a text, an
optional highlight, a check on the pattern and a "Show me" action.

## Demos

The Demos list in **❓ Help** shows every pattern in `web/demos/`. To add one, save it
with 💾 Save and put the file in that folder; after the next push it's on the site
(GitHub Pages may take a few minutes to show the new list), and `node serve.mjs`
lists it right away. On a first visit, with nothing saved in the browser yet, the
first demo in the list opens.

- The name in the list is the file's `"title"` if it has one, otherwise the file
  name (`02-acid-loop.json` shows as "Acid loop"; a leading number only sets the
  order, which is by file name). An optional `"description"` shows under it. Add
  both by hand at the top of the JSON; they stay when the pattern is saved again.
- A static site can't list a folder, so the list is `web/demos/index.json`. The
  GitHub workflow writes it from the folder on every push
  (`node scripts/demos-index.mjs`); serve.mjs builds it on the fly. It is not
  kept in git. With another local server (such as VS Code's Live Server), run the
  script once to see your demos.
- Opening a demo replaces the pattern and synth sounds; the notice offers to
  bring back what was open before.

## Drums in older patterns

Earlier versions had a separate drum step sequencer under the grid. It is gone;
drums are made with drum cells now. Opening an older pattern turns its beat into
a loop of drum cells (one 1/16 cell per step, in two rows below the other cells,
starting from a channel-10 start cell). Muted tracks are left out; accents, track
levels and swing don't carry over.

The drums are sent as MIDI on channel 10 with GM notes (36 kick, 38 snare, 39
clap, 42/46 hats, 37 perc, 49 crash), so they can drive any drum machine. The
internal kit is synthesized (the closed hat chokes the open hat).

**▾ / ▸** minimizes the bottom pane to one row that shows the playback position
(bar.beat.sixteenth and minutes:seconds) and a light per drum that flashes on every
hit. Clicking the tab expands it again. The setting is remembered.

## Channels and synths

- Each **start cell** has a **synth / channel** (1–3, 4 for the singing voice, or 10 for drum cells). Everything started from it
  (forked playheads included) plays on that MIDI channel. The start cell shows it
  as `▶2 …`, and playheads are drawn in that synth's colour.
- The internal synth is a rack of **three synths** on channels 1–3, a **singing
  voice** on channel 4 and the drum kit on channel 10, each in its own tab
  (**Synth 1 · 2 · 3 · Voice · Drums**) with its own activity light. The synths
  start as a lead, a bass and a pad.
- **💾 Save** (in the header) includes all synth settings (all three synths and the kit
  sounds and levels, CC mappings, effects), and so does the browser autosave. Loading a pattern restores them.
- With a MIDI output, channels 1–3 go out as is.
- Old patterns: start cells get the old global channel (if it was 1–3).
- Synth settings are not part of undo.

## The singing voice (channel 4)

A start cell on **channel 4 · Voice** starts a playhead that sings. Every cell it
plays sings **its own syllable**, at the cell's pitch, for as long as the note
lasts: the consonants before the vowel come first, the vowel is held, and the
consonants after it are sung when the note ends. A **hold** cell keeps the vowel
going; a **rest** is silent. A cell without a syllable sings "ah".

**Legato:** at **100% gate** (a note-on just as the previous note ends) the
voice sings on instead of starting over: the last syllable's closing consonants
lead straight into the next one, the formants and level carry on and the pitch
slides over (quicker for a robot, smoother for a human). Lower gates give
separate notes. **Legato at 100% gate** in the Voice tab switches it off.

**Timing:** consonants before a vowel take time (the "str" of *street* is about
0.2 s), and the beat is heard where the syllable gets voiced. So with **Vowel on
the beat** (Voice tab, on by default) each voice note is sent early by its own
syllable's lead-in (in legato also the previous syllable's closing consonants),
up to 0.3 s. **Lead** adds or takes off a fixed amount on top (−50 to +150 ms).
With voice cells, Play starts 0.3 s later and the sequencer looks that much
further ahead; an export with the voice starts with 0.3 s of room for the first
consonants.

- **Typing a lyric:** select a voice cell, press **Enter** (or click the
  **Syllable** field), type, and press **Enter** again: the syllable is kept and
  the next cell along the path is selected, so `hel` ⏎ `lo` ⏎ `world` ⏎ fills a
  chain. **Shift+Enter** goes back. The grid shows each cell's syllable, with
  its pitch and length below.
- **Spelling:** English. Words are looked up in the **CMU Pronouncing
  Dictionary** (about 125,000 words, contractions too: `i'm`, `don't`,
  `you're`), which loads in the background a few seconds after the page
  (`web/dict/cmudict.txt`, BSD licence in `web/dict/LICENSE-cmudict.txt`).
  Syllables that aren't words (`hel`, `mor`) and words it doesn't know go
  through spelling rules (magic e, vowel teams, soft c and g, silent letters).
  A whole word in one cell (`morning`) is pronounced right, its later vowels
  sung briefly at the end of the note. Singing sounds (`ooh`, `la`, `mm`,
  `shh`) have their own spellings. The field shows the phonemes it will sing.
  For full control, write the phonemes in brackets: `[HH AH L OW]` (ARPAbet).
  A word-final s is sung unvoiced (stars, dreams), so it follows the hard
  consonants; write z for a buzz.
- **A word over several cells:** end a syllable with a hyphen and the next
  cell goes on with the same word: `ar-` `ma-` `gedd-` `on` is sung as
  "armageddon", not four words. The whole word is looked up and cut into one
  part per cell: each part gets the vowels its letters suggest, and the
  consonants between parts go where your spelling puts them (`gedd-` `on`
  keeps the d in the third cell, `ged-` `don` moves it to the fourth). A
  syllable starting with `-` (`ba` `-by`) joins the cell before it the same
  way. The word is followed through the cells' exits (holds in between are
  fine; with several exits, the first that goes on with the word counts). A
  word the dictionary doesn't know is sung part by part, the later parts read
  as the inside of a word. Imported cells join in too (`hea-` typed before an
  imported `ven` sings "heaven"). The Syllable field shows each cell's part, and the
  lyric line in show mode joins the parts into the word.
- **The sound** (Voice tab): a formant synthesizer in C++ (`synth/src/voice.cpp`),
  in the spirit of Klatt's: a glottal pulse through five formant resonators,
  filtered noise for s, sh and f, bursts for p, t and k, a nasal resonance for m,
  n and ng. Controls:
  - **Robot ↔ human**: from a buzzy, exact, snapping voice (Kraftwerk, Speak &
    Spell) to a sung one. Towards human:
    - the source is a glottal pulse whose closing softens on quiet notes and
      sharpens on loud ones (brighter when louder), with cycle-to-cycle jitter
      and shimmer, and breath noise that pulses with the vocal folds;
    - the pitch springs onto each note with a little overshoot (a scoop from
      below, or from the previous note in legato), drifts slowly, falls a hair
      as a note is let go, and the vibrato comes in late and wanders in rate and
      depth, separately for each choir voice (which also enter a moment apart);
    - formants move in S-curves, F1 rises with high notes (as sopranos tune
      it), a singer's formant rings near 3 kHz, and above it there's a breath
      of air (noise that pulses with the folds, as in a real voice's top end);
    - held notes swell a little and breathe in loudness.
  - **Male ↔ female**: formant scale, open quotient and breathiness.
  - breath, brightness, a **choir** of up to 4 detuned voices, vibrato,
    attack, release, glide, level, pan and the sends.
  - **Consonants**: separate levels for the **hard** sounds (p t k s sh f h ch,
    and the hiss of z v zh dh j) and the **soft**, voiced ones (b d g, and the
    hum of z v zh dh j), the strength of each
    kind's **transient** (the burst when p/t/k or b/d/g opens), **hiss tone**
    (the noise from dark to bright: darker sounds less like a hi-hat) and
    **length** (×0.5–2; the timing follows). Noise fades in and out over at
    least 12 ms, bursts are short decaying transients through the vowel's
    formants, voiced stops hum through their closure, and the noise of z, v and
    zh pulses with the vocal folds.
  - **Octave** (−2 to +2) moves everything the voice sings.
  - Presets: Singer, Soprano, Choir, Robot, Kraftwerk, Speak & Spell, Whisper.
  - **Sing** card: type a line, and each key on its keyboard sings the next
    syllable.
- **Parameter changes** in voice cells set the voice's controls (as CCs on
  channel 4: robot↔human 20, male↔female 21, breath 22, vibrato 23, vibrato rate
  24, choir 25, detune 26, attack 27, release 28, glide 29, hard consonants 30,
  brightness 31, level 32, pan 33, reverb 34, delay 35, soft consonants 36, hard
  transient 37, soft transient 38, hiss tone 39, consonant length 40), so a song can morph from
  a robot into a choir. CC 1 adds vibrato, CC 7 is volume.
- With an external MIDI output, channel 4 is plain notes (no syllables).
- Export: the voice is its own stem (**Voice**). In show mode it gets a green
  aurora curtain of its own.

## Import a melody (MIDI / karaoke)

**♫ Import** turns a stretch of a MIDI file (`.mid`) or karaoke file (`.kar`)
into cells. Beequencer is at its best with short loops, so you import a few
bars of a song rather than all of it.

- **Tracks:** every track (per MIDI channel) is listed with its notes, range
  and whether it carries the lyrics. Choose what each becomes: **Voice (4)**,
  **Synth 1–3** or **Drums (10)**, or nothing. By default the line the lyrics
  belong to sings (Voice), the lowest line plays on Synth 2 (the bass) and the
  drum track on the drums. A line plays one note at a time: the top note of a
  chord, or the lowest for Synth 2.
- **Octave:** **Auto** puts the sung line in the middle of the voice's range,
  around G3 for a male voice and G4 for a female one (by the Voice tab's
  male ↔ female). Karaoke melodies are often an octave above where they're sung.
  Or pick −2 to +2 octaves for any line.
- **Range:** an overview of the song shows the chosen bars; click it to move
  them, or set **From bar** and **Bars**. **Suggest chorus** picks the most
  repeated stretch of the melody (with its words), which is usually the chorus,
  and that is where the dialog starts. The words of the range are shown below.
- **Lyrics** come from lyric events (`hel-` `lo` style) or karaoke text events
  (`/Jin` `gle ` `bells` style), one syllable per note. A word sung over several
  notes gets the dictionary's pronunciation of the whole word, divided over its
  syllables (`mor` + `ning` sing [M AO R] [N IH NG], not two guesses); the
  cell shows the syllable and keeps the pronunciation until you retype it. Notes between syllables
  (a melisma) carry the previous syllable's vowel (`bee` `ee` `ee`).
- **Steps:** notes are quantized to the grid (1/16 or 1/8). Each note becomes a
  cell of its length; long notes continue in **hold** cells, gaps become
  **rests**, and a note that lasts until the next one plays legato (gate 100%).
- **Fold repeats into loops:** a phrase that repeats in a row (A A A B) becomes
  one loop: a two-column "tower" above the row whose last cell goes back to its
  first cell r−1 times, then on (a cycle cell with repeat counts). A drum or bass
  figure repeated through the whole range becomes a single small loop. Up to 32
  cells per phrase.
- **Loop:** the line bends back on itself (a hairpin: out along one row, back
  along the next), so its last cell leads to the start and the stretch loops.
  Without it, the line plays once and stops.
- **Use the song's tempo** sets the BPM from the file.

The new cells go below whatever is on the grid, one band per line, and the
import can be undone (Ctrl+Z).

## Exits

When a cell has several exits, its exit mode decides what happens:

| Mode   | Behaviour |
| ------ | --------- |
| random | picks one exit, weighted per exit, deterministic per seed |
| cycle  | takes the exits in turn, in an order you choose, each ×N times in a row |
| fork   | follows all exits; the new playheads wait for the cell's duration, like the original |

**Cycle order and repeats.** In cycle mode the Exits panel lists the cell's
exits top to bottom with a **×N** count each. The playhead takes the first exit
N times in a row, then the next one, and after the last it starts over. Reorder
with ▲/▼. Example: a loop that should play 4 times before the music moves on:
give the cell where the loop starts the loop exit first ×4 and the other exit
second ×1. The grid shows the order and counts next to the arrows (`1×4`, `2`).
New exits are added at the end; the default (direction order, ×1) is the old
behaviour. The count belongs to the cell and is shared by every playhead that
passes it; it restarts on Play.

**⚙ Settings** in the header holds Output, Seed (with 🎲 for a new seed on every
Play), Playheads and merge. Next to BPM, a level meter shows the internal synth's
output, left and right, with a peak marker (red at 0 dB).

Every playhead is monophonic. **Playheads** (per start cell) caps forking per start
cell: each start cell's family of playheads (forks included) may have that many
at once, so a fork-heavy sequence can't starve another one (the engine has a
pool of 64 in total). With **merge** on,
playheads on the same channel that enter the same cell on the same tick become
one. Playheads on different channels never merge: every note keeps the channel
of the start cell it came from, also when its path runs through another start
cell.

(The project folder, the engine file `hexseq.wasm`, the C++ namespace and the
pattern file format keep the working name `hexseq`, so existing patterns and
saved settings stay compatible.)

## Sharing

**🔗 Share** in the header gives a link to the current creation: cells, drums,
tempo, all three synth sounds and the effects. The pattern is compressed into the
part of the link after `#`, so nothing is uploaded and no server is needed; the
link is the creation. Typical links are a few thousand characters.

Opening a link loads the creation, but keeps whatever was open before as a backup:
**Restore my previous pattern** in the notice brings it back. Very large patterns
make long links that some chat apps cut off; for those, use 💾 Save and send the file.

On a phone the app opens in a **play view**: a big Play button, the honeycomb
with its moving playheads, and the drum lights. Nothing can be edited there and
nothing is saved on the phone; one finger pans, two fingers zoom. **Open editor**
at the bottom switches to the full editor anyway. Add `?play` to the address to
get the play view on a computer, or `?edit` to skip it on a phone. On an iPhone,
sound plays even with the silent switch on (iOS 17 and newer).

## Show mode (3D)

**🎬 Show** in the header plays the creation as a 3D light show; a shared link
opens straight into it (with a big ▶ Play, since browsers only start sound after
a click). **✎ Edit** or `Esc` goes back to the editor (on phones: to the 2D play
view); `Space` plays/stops, `F` is full screen. `?show` in the address opens it too.

- The honeycomb becomes neon hex pillars in the colours of their channels, on a
  faint hex floor; start cells stand taller.
- Playheads are glowing orbs that hop from cell to cell.
- Every note fires a rocket from its cell (higher notes fly higher, louder ones
  burst into more sparks) and the pillar jumps; the kick sends a ring over the
  floor and nudges the camera, snares and claps spray sparks, the crash showers.
- **The voice** stands out: its cells are taller, with a soft halo on the floor
  that breathes, and their syllables float above them. A sung syllable flares,
  a copy of it rises from the cell in a ring of sparks, and it joins the
  **lyric line** at the bottom of the screen (the newest syllable lit). A pause
  or a full line starts a new line, and it fades out when the voice rests. A
  hyphen joins a word's parts: `sae-` + `ven` (or `sae` + `-ven`) shows "saeven".
- Glow (bloom), rims and stars follow the output level and the bass.
- An aurora in the sky: soft curtains for each source (Synth 1, 2, 3 and the
  drums, in their colours, three layers each so they smear into each other),
  each driven by its own audio. Slow waves travel along them and the tops lean
  and sway; the waveform (held still like on an oscilloscope, smoothed in time
  and along the curtain) adds folds; the level sets how bright and tall it is; a
  silent source fades out. The sound engine
  has an extra mono output per source for this (`dsp_source` in the wasm).
- The camera always looks at the honeycomb, from low enough that the horizon and
  the aurora fill the background. It takes turns between a slow orbit, following
  one playhead, and a low view from just outside the grid; target, distance,
  height and turning speed all glide, so every move eases in and out.

It's `web/js/show.js`, loaded only when the show opens, on three.js (MIT),
bundled with the bloom add-ons in `web/vendor/three.js`.

## Export audio

**⤓ Export** renders the pattern to WAV, offline and much faster than real time,
through the same engines as Play (same seed, same sounds):

- **Mix**: one stereo file, through the master limiter.
- **Stems**: one file per synth and the drums (only those that play), all the same
  length so they line up in a DAW, in a .zip. Stems skip the master limiter but
  keep its gain, so they sit at the same level as the mix.
- **Length**: before exporting, the pattern is run through silently. If all its
  playheads end, **Until the end (m:ss)** is offered; if it loops, pick a **time**
  (m:ss) or a number of **bars** (4/4 at the current tempo). Playback is cut there
  (note-offs), and with **Let the sound ring out** the releases, reverb and delay
  tails follow until they fade below −80 dB.
- WAV 16-bit, 24-bit or 32-bit float, 44.1 or 48 kHz. Chrome and Edge ask where
  to save first; other browsers download the file. If peaks go over 0 dB in a
  16/24-bit file, the status line says by how much (32-bit float keeps them).

The code is in `web/js/export.js`.

## Install as an app

Beequencer can be installed and then runs in its own window with its own icon:
in Chrome or Edge use the **Install** button in the address bar (or the menu:
Edge **Apps → Install this site as an app**, Chrome **Cast, save and share →
Install page as app**); on an iPhone, Safari **Share → Add to Home Screen**; on a
Mac, Safari **File → Add to Dock**. It is still the live site, so updates arrive
by themselves. After one visit it also opens and plays offline: a small service
worker (`web/sw.js`) keeps a copy of every file, but always fetches the latest
version first when online, asking the server past the browser's cache (it isn't
used on localhost). When a new version has been installed in the background, a
**Reload** box appears. The manifest is
`web/manifest.webmanifest`, the icons are in `web/img/`.

## Run it

The compiled engine (`web/engine/hexseq.wasm`) is included, so you only need a
local web server (browsers won't load WASM or modules from `file://`):

```
node serve.mjs          # http://localhost:8000
# or: cd web && python -m http.server 8000
```

Open `http://localhost:8000` in **Chrome or Edge**. Web MIDI doesn't work in Safari;
the built-in synth still does.

### Output options

Picked under **⚙ Settings → Output**.

- **Internal synth** (default): the built-in synths and drum kit, set up in the
  Synth 1–3, Drums and FX tabs.
- **MIDI: …**: any Web MIDI output, such as a hardware synth or a DAW through a
  virtual port. On Windows that means [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html);
  on macOS, the IAC bus. Note that Windows MIDI ports are usually exclusive to
  one app at a time.

### Bottom pane

The bottom pane has the tabs **Synth 1 · Synth 2 · Synth 3 · Drums · FX**, each
synth and the drums in the colour of their cells. The right panel is only for the selected cell (**▸** at its top
shrinks it to a thin strip, **◂** brings it back; remembered).
Top to bottom: **Playhead** (start cell, channel, key, lifetime), **Pitch** (or
**Drums**), **Exits**, **Parameter changes**.

- **Synth 1–3**: one tab per synth (MIDI channels 1–3), each with its activity
  light and preset name. The cards sit side by side (scroll sideways): the sound
  with its presets, **CC mapping**, live meters, an on-screen keyboard and a MIDI
  log. You can tweak the sound while the pattern plays.
- **Drums**: the drum kit: pads, kit volume and sends, and a card per drum with
  its own **level, pitch, decay, tone and pan**, plus punch, click and drive on the
  kick, body and snappy on the snare, spread on the clap and click on the perc.
  ▶ on a card plays that drum; double-click a slider to reset it; **Reset drum
  sounds** brings back the original kit. The drum sounds are saved with the pattern.
- **FX**: reverb, delay and master volume, shared by all synths and the drums.

If Output points elsewhere, the synth tabs say so and offer to switch back.

**CC mapping.** Each synth can map any CC (0–119) to any of its sound
parameters: **+ Add mapping**, pick the parameter, then type the CC number or press
**Learn** and send a CC (move the Play card's mod wheel, or play a cell that sends
one). The CC then sets the parameter across its whole range (logarithmically for
frequencies and times; menus step through their choices), and the slider follows.
A cell's parameter change on that CC therefore automates the parameter. Mapping CC
1, 7, 64 or 74 replaces its usual job (mod wheel, volume, sustain, brightness).
Mappings belong to the synth, not the preset: changing preset keeps them. They are
saved with the pattern.

### The synths

Each of the three synths has:

- **Oscillators:** osc 1 and osc 2 with their own waveform, osc 2 pitch
  (±24 semitones), detune, a 1↔2 mix, overall level, a sub oscillator (square,
  one octave down) and noise.
- **Filter:** low-, high- or band-pass, cutoff, resonance, its own ADSR
  envelope (with amount), key tracking and velocity.
- **Amp envelope:** ADSR plus velocity sensitivity.
- **LFO:** shape and rate, always-on vibrato, mod-wheel vibrato, filter
  modulation and tremolo.
- **Voice:** glide (portamento), drive, pitch-bend range.
- **Output:** level, pan, reverb send, delay send.

Sliders for frequencies and times are logarithmic; double-click a slider to
reset it to its default.

**Presets:** each synth has a preset menu with 18 factory presets (leads,
plucks, keys, bell, organ, brass, basses, pads, a noise sweep). Changing a
parameter marks the preset as "(edited)". **Save…** stores the current sound as
your own preset (kept in the browser, available to all three synths);
**Delete** removes one of your own presets. The rack starts with Saw Lead, Acid
Bass and Soft Pad.

**Effects** (shared by all synths and the drums): a Freeverb-style reverb
(size = decay time, damping, return), a tempo-synced delay (1/16 to 1/2, dotted and triplet values,
feedback, tone, return, ping-pong) and a master volume with a limiter. The drum
kit has its own reverb and delay sends.

Everything (all three synths with their preset names, drum sends and effects)
is saved with the pattern. Patterns from before these features load with
neutral values (no sends, no new modulation), so they sound as they did.

**Sound engine:** the synths, the drum kit and the effects are C++
(`synth/src/dsp.cpp`), compiled to `web/engine/dsp.wasm` and run in an
AudioWorklet, the browser's audio thread. Notes and parameter changes reach it
with their exact time and land on the right sample. The parameters, presets, CC
mappings and saved patterns are the same as before. The JS side (`synth.js`,
`drums.js`) keeps the settings for the UI and sends changes to the engine. The
oscillators are band-limited (PolyBLEP), the filter is a state-variable filter
(resonance works as before: a peak in dB for low/high-pass, Q for band-pass), the
reverb is Freeverb, and the master has a limiter. The same C++ could later run
in a plugin or on hardware.

**MIDI the synths respond to:** velocity (loudness and filter brightness),
**CC1 mod wheel** (vibrato), **pitch bend** (range adjustable), CC74
brightness, CC7 volume, CC64 sustain and CC120/123. Channels 1–3 play Synth
1–3, channel 4 the singing voice, channel 10 the drum kit.

## Editing

- **The grid is practically endless.** The area you see and can pan around is
  the pattern's hex-shaped outline plus 4 empty cells around it; building near
  the edge grows it, deleting cells shrinks it. Moving or pasting cells beyond
  the area works too, and the area follows.
- **Pan** with right- or middle-drag (or two-finger sideways scroll), **zoom**
  with the mouse wheel (or pinch). Panning stops at the area's edges; zooming
  out stops when the whole area fits. **Fit** (or `F`) zooms to the pattern; with cells selected, to
  those cells and everything linked to them by exits (their start cells, loops and
  branches; several networks together if they are selected), at most 200 %.
- The view (pan and zoom) is saved with the pattern.
- A playhead outside the view is shown as an arrow at the edge, in its synth's
  colour.
- Limits: coordinates up to ±30000 and at most 4096 cells.

- Click an empty hex to create a cell. A cell with no neighbours becomes a start
  cell. If something is selected, clicking empty space only deselects; to grow a
  chain, drag from a cell to an empty neighbour (see Drawing exits).
- **Shift+click** a neighbour to toggle an exit from the selected cell.
- **Selecting several cells:** drag on empty space to draw a selection box
  (hold Ctrl or Shift to add to the selection). Ctrl+click adds or removes a
  single cell. `Ctrl+A` selects all.
- **Editing several cells:** with several cells selected, a change in the panel
  (pitch, velocity, duration, gate, exit mode, start, key, lifetime, drums…)
  applies to all of them, as one undo step. The panel shows the outlined cell.
  Its parameter changes are copied to the other selected cells of the same kind
  (synth or drum cells); the panel says when their lists differ. Exits, weights
  and the cycle order stay per cell.
- **Drawing exits:** drag from a cell to a neighbour to add an exit; if the exit
  is already there, it's removed. A green arrow previews adding, a red one
  removing. Dragging to an empty neighbour creates a new cell there with an
  exit to it (and selects it, so you can keep drawing).
- **Moving:** **Alt+drag** a cell, drag a cell further than one step, or drag a
  multi-cell selection. **Ctrl+drag** copies instead. A red ghost means the drop
  would overlap other cells or leave the grid, and nothing changes.
- **Copy/paste:** `Ctrl+C` / `Ctrl+X`, then `Ctrl+V` and click where the group
  should go. `Esc` cancels. Copied cells are also put on the system clipboard as
  JSON, so you can paste them into another tab.
- Exits are stored as directions, so a moved or copied group keeps its internal
  connections. Exits from other cells into the old position stay, dimmed.
- The selection is shown as one violet outline (moving dashes) around the
  selected cells, a light violet tint inside, and a pulsing ring on the primary
  cell; violet is used for nothing else, so it shows on start cells, forks and
  every channel colour.
- With several cells selected, the panel edits the primary (pulsing) cell;
  pitch and length keys, `.`/`,`, `R` and `Del` act on all selected cells.
- Previews while editing play only for start cells and static notes. A relative
  cell's pitch depends on the path leading to it.
- `Ctrl+Z` / `Ctrl+Y` (or `Ctrl+Shift+Z`) undo/redo all cell edits.
- Keyboard editing:
  - `←` `→` `↑` `↓` select the next cell that way (`↑`/`↓` zigzag NE/NW and
    SE/SW so you stay in a column).
  - `Ctrl` + arrow (with one cell selected): a copy of the cell in the empty hex
    that way, with an exit to it, and selected, so repeating draws a chain. The
    copy of a fork cell cycles; the copy is never a start cell. Towards a cell
    that is already there, it adds the exit to it, or removes it if it exists
    (the selection stays, so you can add several).
  - `Shift+↑`/`↓` pitch (scale steps or the static note; with `Alt`: ±5 steps or
    an octave), `Shift+←`/`→` length (one note value; ms cells ±10 ms).
  - `,` relative ↔ static pitch, `.` (or `R`) rest, `H` hold, `Shift+E` cycle ↔
    fork (one selected cell only), `S` start cell, `Del` delete, `Space`
    play/stop, `Esc` deselect.
- A cell made by dragging from another always cycles, even if that one forks.
- Double-click a parameter slider to reset it.
- Patterns autosave to the browser; **💾 Save / 📂 Load** in the header (next to 🔗 Share) for JSON files.
  **Save** (or `Ctrl+S`) asks for a name: in Chrome and Edge with the system's
  Save as dialog (pick any folder), elsewhere with a name box and a download.
  The name also becomes the pattern's title, which the Demo list shows; a
  loaded file without a title gets its file name.
- Note names use 60 = C4.

## Layout

```
engine/include/hexseq/engine.h   engine API (plain C++17, no deps, no allocation; sparse hash-table grid)
engine/src/engine.cpp            engine implementation
engine/src/wasm_api.cpp          flat C API exported to WebAssembly
tests/engine_tests.cpp           native tests
synth/include/hexseq/dsp.h       sound engine API: 3 synths, drum kit, reverb, delay, limiter (no deps, no allocation)
synth/include/hexseq/dspmath.h   small math library (the wasm build has no libm)
synth/src/dsp.cpp                sound engine implementation
synth/include/hexseq/voice.h     the singing voice (formant synthesis), synth/src/voice.cpp
web/js/g2p.js                    English syllables -> phonemes for the voice
web/js/midi-import.js            MIDI/karaoke files -> cells (lyrics, repeats folded into loops)
synth/src/dsp_wasm.cpp           flat C API exported to WebAssembly (web/js/dsp-worklet.js hosts it)
tests/dsp_tests.cpp              native tests for the sound engine
web/                             the app (index.html), JS, CSS, images, wasm
serve.mjs                        zero-dependency static server
```

### Engine model

Time is in ticks (960 PPQ). The host calls `render(toTick)` with a lookahead
window and gets back time-ordered events: MIDI messages, plus *enter* and *end*
events for drawing playheads. The browser maps ticks to `performance.now()` time
and schedules about 120 ms ahead. A JUCE wrapper would map ticks to sample
offsets inside `processBlock` instead.

The UI re-sends the whole grid on every edit, also during playback. Cycle
counters survive that, and a playhead heading for a deleted cell ends.

For a plugin later, editing should happen on a copy that is swapped into the
audio thread as a snapshot. The engine already uses fixed buffers only.

## Build

Native tests (CMake, any compiler):

```
cmake -S . -B build
cmake --build build --config Release
ctest --test-dir build -C Release
```

WebAssembly (`web/engine/hexseq.wasm` for the sequencer, `web/engine/dsp.wasm`
for the sound). This uses plain clang with `wasm-ld`; Emscripten isn't needed
because neither engine uses libc:

- Windows: `winget install LLVM.LLVM`, then `build-wasm.bat`
- macOS: `brew install llvm lld`, then
  `CXX=$(brew --prefix llvm)/bin/clang++ ./build-wasm.sh` (Apple's clang has no `wasm-ld`)

## License

MIT, see [LICENSE](LICENSE).

The site is published by GitHub Actions (`.github/workflows/pages.yml`): every
push to `main` runs the engine tests, rebuilds `web/engine/hexseq.wasm` with
clang and deploys `web/` to GitHub Pages.
