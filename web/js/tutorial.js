// Learn mode: short guided lessons. Each lesson starts from a small pattern and
// walks through steps; a step names a task, highlights what to use, and moves
// on by itself once the pattern shows the task is done ("Show me" does it).
//
// The sequencer passes in an api (see sequencer.js, "Learn mode"):
//   state, key(q, r), newCell(q, r), loadCells(cells, opts), mutate(fn),
//   setGhosts([[q, r]]), ensurePanel(), isPlaying(), selectCell(q, r)
// and calls tutor.notify('play' | 'stop' | 'change').

const DIRS = { E: 0, NE: 1, NW: 2, W: 3, SW: 4, SE: 5 };
const PROGRESS_KEY = 'hexseq.learn.v1';

// ---- lessons -------------------------------------------------------------------------
// cell(q, r, props, ...exits): props as in sequencer.js newCell(); exits as 'E', 'SE'…

function lessons(api) {
  const cell = (q, r, props = {}, ...exits) => {
    const c = Object.assign(api.newCell(q, r), { gate: 80, vel: 100, dur: 960 }, props);
    c.exits = [false, false, false, false, false, false];
    for (const d of exits) c.exits[DIRS[d]] = true;
    return c;
  };
  const start = (q, r, props = {}, ...exits) =>
    cell(q, r, { start: true, channel: 1, root: 57, scale: 'minpenta', pitch: 'rel', step: 0, ...props }, ...exits);
  const has = (ctx, q, r) => !!ctx.cell(q, r);
  const exit = (ctx, q, r, d) => !!ctx.cell(q, r)?.exits[DIRS[d]];
  // the four cells of a small loop: (0,0) -> E -> SE -> W -> NW back
  const loop4 = steps => [
    start(0, 0, { step: steps[0] }, 'E'),
    cell(1, 0, { pitch: 'rel', step: steps[1] }, 'SE'),
    cell(1, 1, { pitch: 'rel', step: steps[2] }, 'W'),
    cell(0, 1, { pitch: 'rel', step: steps[3] }, 'NW'),
  ];

  return [
    {
      id: 'cells',
      title: 'Cells and playheads',
      blurb: 'A start cell, a playhead, and exits that move it on.',
      cells: () => [start(0, 0)],
      steps: [
        {
          text: 'This hexagon is a <b>start cell</b>: the ▶ marks where a <b>playhead</b> begins. Press <b>▶ Play</b> (or Space).',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'One note, then silence: the cell has no <b>exit</b>, so the playhead stops there. <b>Drag</b> from the start cell to the hex on its right (or select the start cell and click that hex): a new cell, with an exit to it.',
          ghosts: [[1, 0]],
          check: ctx => has(ctx, 1, 0) && exit(ctx, 0, 0, 'E'),
          showMe: m => m.add(cell(1, 0, { pitch: 'rel', step: 1 })).exit(0, 0, 'E'),
        },
        {
          text: 'The arrow is the exit: after its note, the playhead moves along it to the next cell. Press <b>Play</b> again and listen.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Keep drawing: drag from the newest cell to the next hex, then once more, so the line has four cells.',
          ghosts: [[2, 0], [3, 0]],
          check: ctx => ctx.reachable() >= 4,
          showMe: m => {
            m.add(cell(2, 0, { pitch: 'rel', step: 1 })).exit(1, 0, 'E');
            m.add(cell(3, 0, { pitch: 'rel', step: -2 })).exit(2, 0, 'E');
          },
        },
        {
          text: '<b>Click</b> a cell to select it: the panel on the right shows what it plays. Select the second cell.',
          panel: true,
          enter: () => api.selectNone(),
          check: ctx => ctx.selected === api.key(1, 0),
          showMe: () => api.selectCell(1, 0),
        },
        {
          text: 'Press <b>Play</b> once more: the playhead walks the line and stops at the last cell, which has no exit.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
      ],
      outro: 'That is the whole idea: cells play notes, exits move playheads from cell to cell.',
    },
    {
      id: 'loops',
      title: 'Loops',
      blurb: 'Lead the path back to where it started, and set how long cells last.',
      cells: () => [
        start(0, 0, {}, 'E'),
        cell(1, 0, { pitch: 'rel', step: 2 }, 'SW'),
        cell(0, 1, { pitch: 'rel', step: -2 }),
      ],
      steps: [
        {
          text: 'Three cells, then the melody ends. Press <b>Play</b> to hear it.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Make it a <b>loop</b>: drag from the bottom cell back to the start cell.',
          ghosts: [[0, 0]],
          check: ctx => exit(ctx, 0, 1, 'NW'),
          showMe: m => m.exit(0, 1, 'NW'),
        },
        {
          text: 'Press <b>Play</b>: now it goes round and round. Press <b>Stop</b> (or Space) when you have heard enough.',
          target: '#play',
          check: ctx => ctx.plays > 0 && ctx.stops > 0 && !ctx.playing,
        },
        {
          text: 'Every cell has a <b>duration</b>. Select a cell and set <b>Duration</b> to <b>1/8</b> in the panel.',
          target: '#fDur',
          panel: true,
          check: ctx => [...ctx.cells()].some(c => c.dur === 480),
          showMe: m => { api.selectCell(1, 0); m.set(1, 0, { dur: 480 }); },
        },
        {
          text: 'Play it again: the short cell gives the loop a rhythm. To remove an exit, drag along it again (the same way you made it).',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
      ],
      outro: 'A loop keeps playing until you stop it. Durations make the rhythm.',
    },
    {
      id: 'notes',
      title: 'Static notes',
      blurb: 'The easy way to write a melody: every cell plays the note it names.',
      // all relative 0 for now (the same note four times); the cells already hold
      // the notes they'll play once they are switched to static
      cells: () => [
        start(0, 0, {}, 'E'),
        cell(1, 0, { pitch: 'rel', step: 0, note: 60 }, 'SE'),
        cell(1, 1, { pitch: 'rel', step: 0, note: 64 }, 'W'),
        cell(0, 1, { pitch: 'rel', step: 0, note: 62 }, 'NW'),
      ],
      steps: [
        {
          text: 'This loop plays one note four times. Press <b>Play</b>, then <b>Stop</b>.',
          target: '#play',
          check: ctx => ctx.plays > 0 && !ctx.playing,
        },
        {
          text: 'A cell can name its own note. Select the second cell (right of the start) and set <b>Pitch</b> to <b>static note</b>: it shows <b>C4</b>.',
          target: '#pitchOnly',
          panel: true,
          check: ctx => ctx.cell(1, 0)?.pitch === 'abs' && !ctx.cell(1, 0)?.rest && !ctx.cell(1, 0)?.hold,
          showMe: m => { api.selectCell(1, 0); m.set(1, 0, { pitch: 'abs', rest: false, hold: false }); },
        },
        {
          text: 'Do the same with the other two cells: each becomes a static note too (E4 and D4).',
          target: '#pitchOnly',
          panel: true,
          check: ctx => ctx.cell(1, 1)?.pitch === 'abs' && ctx.cell(0, 1)?.pitch === 'abs',
          showMe: m => { m.set(1, 1, { pitch: 'abs', rest: false, hold: false }).set(0, 1, { pitch: 'abs', rest: false, hold: false }); api.selectCell(0, 1); },
        },
        {
          text: 'Play it: a little melody, A3 C4 E4 D4. What a cell shows is what you hear.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Change a note: select one of the static cells and press <b>↑</b> or <b>↓</b> (a semitone each), or type a MIDI note number. The note name is shown next to it.',
          target: '#absRow',
          panel: true,
          check: ctx => [[1, 0, 60], [1, 1, 64], [0, 1, 62]].some(([q, r, n]) => ctx.cell(q, r)?.pitch === 'abs' && ctx.cell(q, r)?.note !== n),
          showMe: m => { api.selectCell(1, 1); m.set(1, 1, { note: 67 }); },
        },
      ],
      outro: 'Static notes are the simple way: write the melody note by note. Next, relative steps, which follow the note before them.',
    },
    {
      id: 'steps',
      title: 'Relative steps',
      blurb: 'Steps that follow the note before them, in a scale: move a whole melody at once.',
      // start cell: static A3; the others step +1, +1, -2 in A minor pentatonic
      cells: () => [
        start(0, 0, { pitch: 'abs', note: 57 }, 'E'),
        cell(1, 0, { pitch: 'rel', step: 1 }, 'SE'),
        cell(1, 1, { pitch: 'rel', step: 1 }, 'W'),
        cell(0, 1, { pitch: 'rel', step: -2 }, 'NW'),
      ],
      steps: [
        {
          text: 'Here only the start cell has a static note, A3. The others hold <b>relative steps</b>: <b>+1</b> means "one note of the scale up from the note before", <b>−2</b> "two down". Press <b>Play</b>.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Select the <b>start cell</b> and change its note, for example with <b>↑</b> a few times. Play it: the whole melody moves along, because every step starts from the note before it.',
          target: '#absRow',
          panel: true,
          check: ctx => { const s = ctx.cell(0, 0); return !!s && s.note !== 57 && ctx.plays > 0; },
          showMe: m => { api.selectCell(0, 0); m.set(0, 0, { note: 62 }); },
        },
        {
          text: 'Steps follow the start cell\'s <b>scale</b>, here A minor pentatonic (A C D E G): five steps make an octave. Select the second cell and give it <b>+5</b> (type it, or press <b>+</b> in the panel).',
          target: '#relRow',
          panel: true,
          check: ctx => ctx.cell(1, 0)?.step === 5 && ctx.cell(1, 0)?.pitch === 'rel',
          showMe: m => { api.selectCell(1, 0); m.set(1, 0, { step: 5, pitch: 'rel', rest: false, hold: false }); },
        },
        {
          text: 'Play it and listen: an octave leap. The start cell sets the note each lap begins on; the steps after it add up to +4, but the static start brings it back every time.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Now make the start cell <b>relative</b> too (Pitch → relative, step 0). Play: the melody climbs higher every lap, because now nothing brings it back.',
          target: '#pitchOnly',
          panel: true,
          check: ctx => ctx.cell(0, 0)?.pitch === 'rel' && ctx.plays > 0,
          showMe: m => { api.selectCell(0, 0); m.set(0, 0, { pitch: 'rel', step: 0, rest: false, hold: false }); },
        },
        {
          text: 'To loop with relative steps only, they must add up to 0. Set the last cell to <b>−6</b> (+5 +1 −6 = 0) and press <b>Play</b>: it stays put.',
          target: '#relRow',
          panel: true,
          check: ctx => ctx.loopSum() === 0 && ctx.cell(0, 1)?.step === -6 && ctx.plays > 0,
          showMe: m => { api.selectCell(0, 1); m.set(0, 1, { step: -6, pitch: 'rel', rest: false, hold: false }); },
        },
      ],
      outro: 'Static notes say which note; relative steps say how far to move. Use static notes to anchor a melody, steps to shape it, and the start cell\'s key and scale to choose its notes.',
    },
    {
      id: 'rests',
      title: 'Rests and holds',
      blurb: 'Silent steps and notes that carry on.',
      cells: () => loop4([0, 1, 1, -2]),
      steps: [
        {
          text: 'A short melody loop. Select the third cell (below right) and set <b>Pitch</b> to <b>rest</b>: the playhead waits there without playing.',
          target: '#pitchOnly',
          panel: true,
          check: ctx => !!ctx.cell(1, 1)?.rest,
          showMe: m => { api.selectCell(1, 1); m.set(1, 1, { rest: true, hold: false }); },
        },
        {
          text: 'Press <b>Play</b>: hear the gap?',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Now select the second cell and choose <b>hold</b>: instead of a new note, the note before it keeps sounding through this cell.',
          target: '#pitchOnly',
          panel: true,
          check: ctx => !!ctx.cell(1, 0)?.hold,
          showMe: m => { api.selectCell(1, 0); m.set(1, 0, { hold: true, rest: false }); },
        },
        {
          text: 'Play it: the first note now lasts two cells, then the gap, then the last note. Rests and holds are how you shape a rhythm.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
      ],
      outro: 'Those are the basics: cells, exits, loops, steps, rests and holds.',
    },
    {
      id: 'branching',
      title: 'Branching',
      blurb: 'A cell with several exits: take them in turn, a set number of times, or at random.',
      // start cell with two exits, each into a little loop back to it:
      // right/up: A3 C4 D4, left/down: A3 G3 E3
      cells: () => [
        start(0, 0, { pitch: 'abs', note: 57, dur: 480 }, 'E', 'W'),
        cell(1, 0, { pitch: 'rel', step: 1, dur: 480 }, 'SW'),
        cell(0, 1, { pitch: 'rel', step: 1, dur: 480 }, 'NW'),
        cell(-1, 0, { pitch: 'rel', step: -1, dur: 480 }, 'NE'),
        cell(0, -1, { pitch: 'rel', step: -1, dur: 480 }, 'SE'),
      ],
      steps: [
        {
          text: 'The start cell has <b>two exits</b>, each into a little loop that comes back to it. In <b>cycle</b> mode (the default) it takes them in turn: one loop, then the other. Press <b>Play</b>, listen to a few laps, then <b>Stop</b>.',
          target: '#play',
          check: ctx => ctx.plays > 0 && ctx.stops > 0 && !ctx.playing,
        },
        {
          text: 'Select the start cell. Under <b>Exits</b>, the cycle list shows the order. Set the <b>→ E</b> exit to <b>×3</b>: three times in a row before it moves on.',
          target: '#cycleBox',
          panel: true,
          check: ctx => (ctx.cell(0, 0)?.repeats?.[DIRS.E] | 0) === 3,
          showMe: m => { api.selectCell(0, 0); m.set(0, 0, { repeats: [3, 1, 1, 1, 1, 1] }); },
        },
        {
          text: 'Play it: three laps of the upper loop, then one of the lower one, over and over. That is how a verse can come back after a chorus. (▲▼ in the list change the order.)',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Now set <b>Exit mode</b> to <b>random</b>: each lap picks an exit by chance. Press <b>Play</b> and let it run for a while.',
          target: '.modes',
          panel: true,
          check: ctx => ctx.cell(0, 0)?.mode === 'random' && ctx.plays > 0,
          showMe: m => { api.selectCell(0, 0); m.set(0, 0, { mode: 'random' }); },
        },
        {
          text: 'Random, but repeatable: the <b>Seed</b> in the header decides the choices, so the same seed plays the same way every time. Tick <b>🎲</b> to get a new seed on every Play. (With random exits, the panel also has a weight per exit to make one more likely.)',
          target: '#seed',
        },
      ],
      outro: 'Cycle exits make structure (this ×3, then that), random exits make variation. Any cell can branch, not only the start.',
    },
    {
      id: 'forks',
      title: 'Forks',
      blurb: 'One playhead becomes several: lines that play at the same time.',
      // start cell with two exits into two lines: upper D4 E4 D4, lower E3 G3 A3
      cells: () => [
        start(0, 0, { pitch: 'abs', note: 57 }, 'E', 'SE'),
        cell(1, 0, { pitch: 'rel', step: 2 }, 'E'),
        cell(2, 0, { pitch: 'rel', step: 1 }, 'E'),
        cell(3, 0, { pitch: 'rel', step: -1 }),
        cell(0, 1, { pitch: 'rel', step: -2 }, 'E'),
        cell(1, 1, { pitch: 'rel', step: 1 }, 'E'),
        cell(2, 1, { pitch: 'rel', step: 1 }),
      ],
      steps: [
        {
          text: 'Two lines leave the start cell, but in cycle mode a playhead takes only one exit. Press <b>Play</b>: one line, then silence.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Select the start cell and set <b>Exit mode</b> to <b>fork</b>. Fork cells get a white dashed border.',
          target: '.modes',
          panel: true,
          check: ctx => ctx.cell(0, 0)?.mode === 'fork',
          showMe: m => { api.selectCell(0, 0); m.set(0, 0, { mode: 'fork' }); },
        },
        {
          text: 'Press <b>Play</b>: the playhead splits in two and both lines play at once, in harmony. A fork waits for its own cell to end, then sends a playhead down every exit.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Forked lines don\'t have to start together. Select the first cell of the lower line and make it a <b>rest</b> (or press <b>R</b>): that line now comes in a step later. Press <b>Play</b>.',
          target: '#pitchOnly',
          panel: true,
          check: ctx => !!ctx.cell(0, 1)?.rest && ctx.plays > 0,
          showMe: m => { api.selectCell(0, 1); m.set(0, 1, { rest: true, hold: false }); },
        },
        {
          text: 'Forks add playheads, and paths that loop back into a fork keep adding more. <b>Playheads</b> in the header caps how many one start cell can have at a time; <b>merge</b> joins playheads that land on the same cell at the same moment.',
          target: '#maxPh',
        },
      ],
      outro: 'Forks turn one line into chords, canons and counter-melodies. Each playhead keeps its own pitch from the fork on.',
    },
    {
      id: 'drums',
      title: 'Drums',
      blurb: 'Drum cells, a beat, and a loop of a different length for polyrhythm.',
      // a 4-step drum loop (only the kick on step 1) and, to the right, a
      // 3-cell hi-hat loop that no start cell reaches yet
      cells: () => {
        const d = { dur: 480 };
        return [
          start(0, 0, { ...d, channel: 10, drums: ['kick'] }, 'E'),
          cell(1, 0, { ...d, drums: [] }, 'SE'),
          cell(1, 1, { ...d, drums: [] }, 'W'),
          cell(0, 1, { ...d, drums: [] }, 'NW'),
          cell(3, 0, { dur: 240, drums: ['chh'], vel: 80 }, 'E'),   // 1/16
          cell(4, 0, { dur: 240, drums: ['chh'], vel: 60 }, 'SW'),
          cell(3, 1, { dur: 240, drums: ['chh'], vel: 60 }, 'NW'),
        ];
      },
      steps: [
        {
          text: 'A start cell on channel <b>10 · Drums</b> turns every cell it reaches into a <b>drum cell</b> (orange). This loop has four eighth notes, and only the first hits the kick. Press <b>Play</b>.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Drum cells pick drums instead of notes. Select the third cell (below right) and press <b>1</b> and <b>3</b>: kick and clap.',
          target: '#drumPick',
          panel: true,
          check: ctx => { const c = ctx.cell(1, 1); return !!c && c.drums.includes('kick') && c.drums.includes('clap'); },
          showMe: m => { api.selectCell(1, 1); m.set(1, 1, { drums: ['kick', 'clap'] }); },
        },
        {
          text: 'Several cells at once: <b>Ctrl+click</b> the second and fourth cells so both are selected, then press <b>5</b>: an open hat on both.',
          target: '#drumPick',
          panel: true,
          check: ctx => [[1, 0], [0, 1]].every(([q, r]) => ctx.cell(q, r)?.drums.includes('ohh')),
          showMe: m => { m.set(1, 0, { drums: ['ohh'] }).set(0, 1, { drums: ['ohh'] }); api.selectCell(0, 1); },
        },
        {
          text: 'Press <b>Play</b>: a house beat. Kick on every beat, clap on two and four, open hats in between.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'The three grey cells on the right are a hi-hat loop of sixteenth notes that no start cell reaches (so they still look like note cells). Select the first of them, tick <b>start cell</b> (or press <b>S</b>) and set its channel to <b>10 · Drums</b>.',
          target: '#chanRow',
          panel: true,
          ghosts: [[3, 0]],
          check: ctx => { const c = ctx.cell(3, 0); return !!c && c.start && c.channel === 10; },
          showMe: m => { api.selectCell(3, 0); m.set(3, 0, { start: true, channel: 10 }); },
        },
        {
          text: 'Press <b>Play</b>: sixteenth hats grouped in threes against the beat. The accent shifts every time round, and the two loops line up again only after three passes of the beat loop: a <b>polyrhythm</b> no step grid would give you.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
      ],
      outro: 'Drum cells work like any cell: exits, cycles, forks, lifetime. Loops of different lengths make grooves that keep shifting. The Drums tab below tunes each drum.',
    },
  ];
}

// ---- the guide ---------------------------------------------------------------------------

export function createTutor(api) {
  const LESSONS = lessons(api);
  let lesson = null, stepIndex = 0, ctxBase = null, advanceTimer = 0, pollTimer = 0;

  const card = document.createElement('div');
  card.className = 'tutor';
  card.hidden = true;
  card.innerHTML = `
    <div class="tutorhead"><span class="tutortitle"></span><span class="tutorcount"></span><button class="x" title="Leave the lesson">×</button></div>
    <div class="tutortext"></div>
    <div class="tutorfoot"><button class="tutorshow">Show me</button><span class="spacer"></span><button class="tutorskip">Skip ›</button></div>`;
  api.mount(card);
  const $c = sel => card.querySelector(sel);

  const done = () => { try { return JSON.parse(localStorage.getItem(PROGRESS_KEY)) || {}; } catch { return {}; } };
  const markDone = id => { try { localStorage.setItem(PROGRESS_KEY, JSON.stringify({ ...done(), [id]: true })); } catch { /* ignore */ } };

  function clearTargets() {
    document.querySelectorAll('.tut-target').forEach(el => el.classList.remove('tut-target'));
    api.setGhosts([]);
  }

  function context() {
    const st = api.state;
    const cellAt = (q, r) => st.cells.get(api.key(q, r));
    return {
      ...ctxBase,
      playing: api.isPlaying(),
      selected: st.selected,
      cell: cellAt,
      cells: () => st.cells.values(),
      // cells reached from the start cells along exits
      reachable: () => {
        const seen = new Set(), todo = [...st.cells.values()].filter(c => c.start);
        while (todo.length) {
          const c = todo.pop(), k = api.key(c.q, c.r);
          if (seen.has(k)) continue;
          seen.add(k);
          c.exits.forEach((on, d) => { if (!on) return; const n = st.cells.get(api.key(...api.neighbor(c.q, c.r, d))); if (n) todo.push(n); });
        }
        return seen.size;
      },
      loopSum: () => [...st.cells.values()].reduce((s, c) => s + (c.pitch === 'rel' && !c.rest && !c.hold ? c.step : 0), 0),
    };
  }

  function showStep() {
    clearTimeout(advanceTimer);
    clearTargets();
    const step = lesson.steps[stepIndex];
    ctxBase = { plays: 0, stops: 0 };
    card.classList.remove('passed', 'finished');
    $c('.tutortitle').textContent = `🎓 ${lesson.title}`;
    $c('.tutorcount').textContent = `${stepIndex + 1} / ${lesson.steps.length}`;
    $c('.tutortext').innerHTML = step.text;
    $c('.tutorshow').hidden = !step.showMe;
    $c('.tutorskip').hidden = false;
    $c('.tutorskip').textContent = step.check ? 'Skip ›' : 'Next ›';
    card.classList.toggle('info', !step.check);
    if (step.enter) step.enter();
    if (step.panel) api.ensurePanel();
    if (step.target) document.querySelector(step.target)?.classList.add('tut-target');
    if (step.ghosts) api.setGhosts(step.ghosts);
    check();
  }

  function check() {
    if (!lesson || card.classList.contains('passed') || card.classList.contains('finished')) return;
    const step = lesson.steps[stepIndex];
    if (!step.check || !step.check(context())) return;
    card.classList.add('passed');
    clearTargets();
    advanceTimer = setTimeout(next, 900);
  }

  function next() {
    clearTimeout(advanceTimer);
    if (stepIndex + 1 < lesson.steps.length) { stepIndex++; showStep(); return; }
    finish();
  }

  function finish() {
    clearTargets();
    markDone(lesson.id);
    const i = LESSONS.indexOf(lesson);
    const following = LESSONS[i + 1];
    card.classList.remove('passed');
    card.classList.add('finished');
    $c('.tutorcount').textContent = '✓ done';
    $c('.tutortext').innerHTML = `${lesson.outro}${following ? `<br><br>Next: <b>${following.title}</b>. ${following.blurb}` : '<br><br>That was the last lesson. Open a demo (Demo… in the panel) to see what the pieces add up to.'}`;
    $c('.tutorshow').hidden = true;
    $c('.tutorskip').textContent = following ? `Next lesson ›` : 'Close';
  }

  function start(id) {
    const l = LESSONS.find(x => x.id === id) || LESSONS[0];
    if (!lesson) api.backup();          // keep what was open, once per Learn session
    api.setInset(true);                 // keep cells clear of this card
    lesson = l;
    stepIndex = 0;
    api.loadCells(l.cells());
    card.hidden = false;
    showStep();
    clearInterval(pollTimer);
    pollTimer = setInterval(check, 300);  // e.g. selection changes
  }

  function leave() {
    clearTimeout(advanceTimer);
    clearInterval(pollTimer);
    clearTargets();
    lesson = null;
    card.hidden = true;
    api.setInset(false);
    api.offerRestore();
  }

  $c('.x').addEventListener('click', leave);
  $c('.tutorskip').addEventListener('click', () => {
    if (!card.classList.contains('finished')) { next(); return; }
    const following = LESSONS[LESSONS.indexOf(lesson) + 1];
    if (following) start(following.id); else leave();
  });
  $c('.tutorshow').addEventListener('click', () => {
    const step = lesson?.steps[stepIndex];
    if (!step?.showMe) return;
    const m = {
      add(c) { api.mutate(st => st.cells.set(api.key(c.q, c.r), c)); return m; },
      exit(q, r, d) { api.mutate(st => { const c = st.cells.get(api.key(q, r)); if (c) c.exits[DIRS[d]] = true; }); return m; },
      set(q, r, props) { api.mutate(st => { const c = st.cells.get(api.key(q, r)); if (c) Object.assign(c, props); }); return m; },
    };
    step.showMe(m);
    check();
  });

  return {
    lessons: () => LESSONS.map(l => ({ id: l.id, title: l.title, blurb: l.blurb, done: !!done()[l.id] })),
    start,
    leave,
    active: () => !!lesson,
    debug: () => ({ lesson: lesson?.id, stepIndex, ctxBase, cls: card.className }),
    notify(what) {
      if (!lesson || !ctxBase) return;
      if (what === 'play') ctxBase.plays++;
      if (what === 'stop') ctxBase.stops++;
      check();
    },
  };
}
