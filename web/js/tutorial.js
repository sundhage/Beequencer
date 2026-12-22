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
      id: 'melody',
      title: 'Melody',
      blurb: 'Relative steps in a scale, and a loop that doesn\'t drift.',
      cells: () => loop4([0, 0, 0, 0]),
      steps: [
        {
          text: 'All four cells play the same note: each holds a <b>relative step</b> of 0, "stay on the note you were on". Press <b>Play</b>.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Select the second cell (right of the start) and press <b>+</b> twice in the panel, or <b>↑</b> twice: two steps up.',
          target: '#stepUp',
          panel: true,
          check: ctx => ctx.cell(1, 0)?.step === 2 && ctx.cell(1, 0)?.pitch === 'rel',
          showMe: m => { api.selectCell(1, 0); m.set(1, 0, { step: 2, pitch: 'rel', rest: false, hold: false }); },
        },
        {
          text: 'Steps follow the start cell\'s <b>scale</b>, here A minor pentatonic (A C D E G): +1 is the next note of the scale, +5 a whole octave. Give the third cell (below it) a step of <b>+1</b>.',
          target: '#fStep',
          panel: true,
          check: ctx => ctx.cell(1, 1)?.step === 1,
          showMe: m => { api.selectCell(1, 1); m.set(1, 1, { step: 1, pitch: 'rel', rest: false, hold: false }); },
        },
        {
          text: 'Play it and listen for a while: every time round it starts higher. The steps add up to +3, so each lap begins 3 steps above the last.',
          target: '#play',
          check: ctx => ctx.plays > 0,
        },
        {
          text: 'Set the last cell (left of it) to <b>−3</b> so the steps add up to 0: then each lap starts where the last one did.',
          target: '#fStep',
          panel: true,
          check: ctx => ctx.loopSum() === 0 && ctx.cell(0, 1)?.step !== 0,
          showMe: m => { api.selectCell(0, 1); m.set(0, 1, { step: -3, pitch: 'rel', rest: false, hold: false }); },
        },
        {
          text: 'Now select the <b>start cell</b> and change its <b>Root</b> or <b>Scale</b>: the same shape, in another key. Play it.',
          target: '#keyRow',
          panel: true,
          check: ctx => { const s = ctx.cell(0, 0); return !!s && (s.root !== 57 || s.scale !== 'minpenta') && ctx.plays > 0; },
          showMe: m => { api.selectCell(0, 0); m.set(0, 0, { root: 60, scale: 'major' }); },
        },
      ],
      outro: 'Cells say how far to move, the start cell says in which key. Loops whose steps add up to 0 stay put.',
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
    $c('.tutorskip').textContent = 'Skip ›';
    if (step.enter) step.enter();
    if (step.panel) api.ensurePanel();
    if (step.target) document.querySelector(step.target)?.classList.add('tut-target');
    if (step.ghosts) api.setGhosts(step.ghosts);
    check();
  }

  function check() {
    if (!lesson || card.classList.contains('passed') || card.classList.contains('finished')) return;
    const step = lesson.steps[stepIndex];
    if (!step.check(context())) return;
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
    $c('.tutortext').innerHTML = `${lesson.outro}${following ? `<br><br>Next: <b>${following.title}</b>. ${following.blurb}` : '<br><br>More lessons (branching, forks, drums…) are on the way.'}`;
    $c('.tutorshow').hidden = true;
    $c('.tutorskip').textContent = following ? `Next lesson ›` : 'Close';
  }

  function start(id) {
    const l = LESSONS.find(x => x.id === id) || LESSONS[0];
    if (!lesson) api.backup();          // keep what was open, once per Learn session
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
