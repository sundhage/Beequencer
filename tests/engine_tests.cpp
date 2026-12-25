// Native tests for the HexSeq engine. No framework: build and run, exit code 0 = pass.
#include "hexseq/engine.h"

#include <algorithm>
#include <cstdio>
#include <vector>

using namespace hexseq;

static int g_failures = 0;
#define CHECK(cond) do { if (!(cond)) { std::printf("  FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); ++g_failures; } } while (0)

static Engine g_engine; // large (fixed buffers) — keep off the stack

static Cell makeCell(int note, int dur, ExitMode mode, uint8_t mask, bool start = false, int gate = 50)
{
    Cell c{};
    c.isStart = start;
    // Existing tests use absolute notes: static pitch, -1 = rest
    c.pitchMode = note < 0 ? PitchMode::Rest : PitchMode::Static;
    c.staticNote = (uint8_t) (note < 0 ? 0 : note);
    c.root = 60;
    c.scale = 0;
    c.velocity = 100;
    c.gatePct = (uint8_t) gate;
    c.durTicks = dur;
    c.exitMode = mode;
    c.exitMask = mask;
    for (int d = 0; d < 6; ++d) c.weights[d] = 1;
    return c;
}

static uint8_t dirBit(int d) { return (uint8_t) (1u << d); }
enum { E = 0, NE = 1, NW = 2, W = 3, SW = 4, SE = 5 };

static std::vector<Event> renderAll(Engine& e, int32_t toTick, int32_t chunk = 97)
{
    std::vector<Event> all;
    for (int32_t t = chunk; ; t += chunk) {
        const int32_t to = t < toTick ? t : toTick;
        const int n = e.render(to);
        for (int i = 0; i < n; ++i) all.push_back(e.events()[i]);
        if (to == toTick) break;
    }
    return all;
}

static bool isNoteOn(const Event& ev) { return ev.kind == kEventMidi && (ev.a & 0xF0) == 0x90; }
static bool isNoteOff(const Event& ev) { return ev.kind == kEventMidi && (ev.a & 0xF0) == 0x80; }

static std::vector<Event> filter(const std::vector<Event>& evs, bool (*pred)(const Event&))
{
    std::vector<Event> out;
    for (auto& e : evs) if (pred(e)) out.push_back(e);
    return out;
}

static void testLinearChainEnds()
{
    std::printf("linear chain ends at last cell\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, makeCell(60, 240, ExitMode::Cycle, dirBit(E), true));
    e.setCell(1, 0, makeCell(62, 240, ExitMode::Cycle, dirBit(E)));
    e.setCell(2, 0, makeCell(64, 480, ExitMode::Cycle, 0));
    e.start(1);
    auto evs = renderAll(e, 5000);
    auto ons = filter(evs, isNoteOn);
    auto offs = filter(evs, isNoteOff);
    CHECK(ons.size() == 3);
    CHECK(offs.size() == 3);
    if (ons.size() == 3) {
        CHECK(ons[0].tick == 0 && ons[0].b == 60);
        CHECK(ons[1].tick == 240 && ons[1].b == 62);
        CHECK(ons[2].tick == 480 && ons[2].b == 64);
    }
    if (offs.size() == 3) CHECK(offs[2].tick == 480 + 240); // 50% gate of 480
    bool ended = false;
    for (auto& ev : evs) if (ev.kind == kEventEnd) { ended = true; CHECK(ev.tick == 960); }
    CHECK(ended);
    CHECK(e.activePlayheads() == 0);
}

static void testNoteOnsNameTheirCell()
{
    std::printf("a note-on names the cell that played it (sung syllables)\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, makeCell(60, 240, ExitMode::Cycle, dirBit(E), true));
    e.setCell(1, 0, makeCell(62, 240, ExitMode::Cycle, dirBit(E)));
    e.setCell(2, 0, makeCell(64, 240, ExitMode::Cycle, 0));     // the end: no exit
    e.start(1);
    auto ons = filter(renderAll(e, 5000), isNoteOn);
    CHECK(ons.size() == 3);
    for (size_t i = 0; i < ons.size(); ++i) { CHECK(ons[i].d == 1); CHECK(ons[i].e == (int) i); CHECK(ons[i].f == 0); }
}

static void testEmitter()
{
    std::printf("a start cell emits a new playhead every interval (count, cap, live)\n");
    Engine& e = g_engine;
    auto ons = [&](int32_t upTo) { return filter(renderAll(e, upTo), isNoteOn); };
    // a one-cell path: each playhead plays one note (an eighth) and ends
    e.init();
    e.setCell(0, 0, makeCell(60, 480, ExitMode::Cycle, 0, true));
    e.setEmit(0, 0, 960, 0);
    e.start(1);
    auto a = ons(960 * 8);
    CHECK(a.size() == 8);
    for (size_t i = 0; i < a.size(); ++i) CHECK(a[i].tick == (int32_t) (i * 960));
    // a count: three in all (the one at Play included)
    e.init();
    e.setCell(0, 0, makeCell(60, 480, ExitMode::Cycle, 0, true));
    e.setEmit(0, 0, 960, 3);
    e.start(1);
    CHECK(ons(960 * 8).size() == 3);
    // a cap: playheads that never end, one every eighth, at most maxPlayheads (2) alive
    e.init();
    e.setMaxPlayheads(2);
    e.setCell(0, 0, makeCell(60, 480, ExitMode::Cycle, dirBit(E), true));
    e.setCell(1, 0, makeCell(62, 480, ExitMode::Cycle, dirBit(W)));
    e.setEmit(0, 0, 480, 0);
    e.start(1);
    renderAll(e, 480 * 20);
    CHECK(e.activePlayheads() == 2);
    // added while playing: the next beat of its grid (render to 1000 -> next at 1920)
    e.init();
    e.setCell(0, 0, makeCell(60, 480, ExitMode::Cycle, 0, true));
    e.start(1);
    CHECK(ons(1000).size() == 1);
    e.setEmit(0, 0, 960, 0);
    auto b = ons(4000);
    CHECK(b.size() == 3);
    if (b.size() == 3) { CHECK(b[0].tick == 1920); CHECK(b[1].tick == 2880); CHECK(b[2].tick == 3840); }
    // not a start cell: no emitting
    e.init();
    e.setCell(0, 0, makeCell(60, 480, ExitMode::Cycle, dirBit(E), true));
    e.setCell(1, 0, makeCell(62, 480, ExitMode::Cycle, 0));
    e.setEmit(1, 0, 480, 0);
    e.start(1);
    CHECK(ons(480 * 10).size() == 2);
    e.setMaxPlayheads(8);
}

static void testEventsSortedAcrossChunks()
{
    std::printf("events come out sorted, independent of render chunking\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, makeCell(60, 120, ExitMode::Cycle, dirBit(E), true, 100));
    e.setCell(1, 0, makeCell(60, 120, ExitMode::Cycle, dirBit(W), false, 100));
    e.start(1);
    auto a = renderAll(e, 4000, 7);
    e.start(1);
    auto b = renderAll(e, 4000, 1000);
    CHECK(a.size() == b.size());
    bool same = a.size() == b.size();
    for (size_t i = 0; same && i < a.size(); ++i)
        same = a[i].tick == b[i].tick && a[i].kind == b[i].kind && a[i].a == b[i].a && a[i].b == b[i].b;
    CHECK(same);
    for (size_t i = 1; i < a.size(); ++i) CHECK(a[i - 1].tick <= a[i].tick);
}

static void testNoteOffBeforeNoteOnSameTick()
{
    std::printf("note-off precedes note-on on the same tick (100%% gate retrigger)\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, makeCell(60, 240, ExitMode::Cycle, dirBit(E), true, 100));
    e.setCell(1, 0, makeCell(60, 240, ExitMode::Cycle, 0, false, 100));
    e.start(1);
    auto evs = renderAll(e, 1000);
    int idxOff = -1, idxOn = -1;
    for (int i = 0; i < (int) evs.size(); ++i) {
        if (evs[i].tick != 240) continue;
        if (isNoteOff(evs[i]) && idxOff < 0) idxOff = i;
        if (isNoteOn(evs[i]) && idxOn < 0) idxOn = i;
    }
    CHECK(idxOff >= 0 && idxOn >= 0 && idxOff < idxOn);
}

static void testRestCell()
{
    std::printf("rest cell produces no note\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, makeCell(-1, 240, ExitMode::Cycle, dirBit(E), true));
    e.setCell(1, 0, makeCell(64, 240, ExitMode::Cycle, 0));
    e.start(1);
    auto ons = filter(renderAll(e, 1000), isNoteOn);
    CHECK(ons.size() == 1);
    if (!ons.empty()) CHECK(ons[0].tick == 240 && ons[0].b == 64);
}

static void testLoop()
{
    std::printf("two-cell loop keeps playing\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, makeCell(60, 240, ExitMode::Cycle, dirBit(E), true));
    e.setCell(1, 0, makeCell(67, 240, ExitMode::Cycle, dirBit(W)));
    e.start(1);
    auto ons = filter(renderAll(e, 240 * 16), isNoteOn);
    CHECK(ons.size() == 16);
    for (size_t i = 0; i < ons.size(); ++i) CHECK(ons[i].b == (i % 2 ? 67 : 60));
    CHECK(e.activePlayheads() == 1);
}

static void testCycleMode()
{
    std::printf("cycle mode alternates exits in direction order\n");
    Engine& e = g_engine; e.init();
    // A(0,0) cycles between E (1,0) and W (-1,0); both return to A.
    e.setCell(0, 0, makeCell(60, 100, ExitMode::Cycle, dirBit(E) | dirBit(W), true));
    e.setCell(1, 0, makeCell(70, 100, ExitMode::Cycle, dirBit(W)));
    e.setCell(-1, 0, makeCell(50, 100, ExitMode::Cycle, dirBit(E)));
    e.start(1);
    auto ons = filter(renderAll(e, 100 * 8), isNoteOn);
    const int expect[8] = { 60, 70, 60, 50, 60, 70, 60, 50 };
    CHECK(ons.size() == 8);
    for (size_t i = 0; i < ons.size() && i < 8; ++i) CHECK(ons[i].b == expect[i]);
}

static std::vector<int> randomRun(uint32_t seed, int steps, int wE, int wW)
{
    Engine& e = g_engine; e.init();
    Cell a = makeCell(60, 100, ExitMode::Random, dirBit(E) | dirBit(W), true);
    a.weights[E] = (uint8_t) wE;
    a.weights[W] = (uint8_t) wW;
    e.setCell(0, 0, a);
    e.setCell(1, 0, makeCell(70, 100, ExitMode::Cycle, dirBit(W)));
    e.setCell(-1, 0, makeCell(50, 100, ExitMode::Cycle, dirBit(E)));
    e.start(seed);
    std::vector<int> notes;
    for (auto& ev : filter(renderAll(e, 100 * steps), isNoteOn)) notes.push_back(ev.b);
    return notes;
}

static void testRandomMode()
{
    std::printf("random mode is deterministic per seed and honours weights\n");
    auto a = randomRun(42, 400, 1, 1);
    auto b = randomRun(42, 400, 1, 1);
    auto c = randomRun(43, 400, 1, 1);
    CHECK(a == b);
    CHECK(a != c);
    int east = 0, west = 0;
    for (int n : a) { east += n == 70; west += n == 50; }
    CHECK(east > 60 && west > 60); // roughly balanced (200 choices)

    auto w = randomRun(7, 400, 1, 0); // west weight 0 -> never west
    int westW = 0;
    for (int n : w) westW += n == 50;
    CHECK(westW == 0);
}

static void testForkWaitsAndCap()
{
    std::printf("fork spawns playheads that wait for the cell duration; cap applies\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, makeCell(60, 480, ExitMode::Fork, dirBit(E) | dirBit(W) | dirBit(SE), true));
    e.setCell(1, 0, makeCell(70, 240, ExitMode::Cycle, 0));
    e.setCell(-1, 0, makeCell(50, 240, ExitMode::Cycle, 0));
    e.setCell(0, 1, makeCell(55, 240, ExitMode::Cycle, 0));
    e.setMaxPlayheads(8);
    e.start(1);
    auto ons = filter(renderAll(e, 2000), isNoteOn);
    CHECK(ons.size() == 4);
    int at480 = 0;
    for (auto& ev : ons) at480 += ev.tick == 480;
    CHECK(at480 == 3);

    e.setMaxPlayheads(2);
    e.start(1);
    ons = filter(renderAll(e, 2000), isNoteOn);
    CHECK(ons.size() == 3); // start cell + 2 playheads total
}

static void testMerge()
{
    std::printf("playheads entering the same cell on the same tick merge\n");
    Engine& e = g_engine; e.init();
    // Two starts both step into (0,0) at tick 240.
    e.setCell(-1, 0, makeCell(50, 240, ExitMode::Cycle, dirBit(E), true));
    e.setCell(1, 0, makeCell(70, 240, ExitMode::Cycle, dirBit(W), true));
    e.setCell(0, 0, makeCell(60, 240, ExitMode::Cycle, 0));
    e.setMerge(true);
    e.start(1);
    auto ons = filter(renderAll(e, 2000), isNoteOn);
    int c60 = 0;
    for (auto& ev : ons) c60 += ev.b == 60;
    CHECK(c60 == 1);

    e.setMerge(false);
    e.start(1);
    ons = filter(renderAll(e, 2000), isNoteOn);
    c60 = 0;
    for (auto& ev : ons) c60 += ev.b == 60;
    CHECK(c60 == 2);
}

static void testParamsAndRamp()
{
    std::printf("CC set, CC ramp and pitch bend\n");
    Engine& e = g_engine; e.init();
    Cell a = makeCell(60, 960, ExitMode::Cycle, dirBit(E), true);
    a.numParams = 2;
    a.params[0] = Param{ ParamType::CC, 1, 100, true };       // ramp mod wheel 0 -> 100
    a.params[1] = Param{ ParamType::PitchBend, 0, 4096, false };
    e.setCell(0, 0, a);
    e.setCell(1, 0, makeCell(62, 240, ExitMode::Cycle, 0));
    e.start(1);
    auto evs = renderAll(e, 2000);
    int lastCC = -1, ccCount = 0, lastCCTick = -1;
    bool monotonic = true, bendOk = false;
    for (auto& ev : evs) {
        if (ev.kind != kEventMidi) continue;
        if ((ev.a & 0xF0) == 0xB0 && ev.b == 1) {
            if (ev.c < lastCC) monotonic = false;
            lastCC = ev.c; lastCCTick = ev.tick; ++ccCount;
        }
        if ((ev.a & 0xF0) == 0xE0) {
            const int v = (ev.b | (ev.c << 7)) - 8192;
            bendOk = v == 4096 && ev.tick == 0;
        }
    }
    CHECK(ccCount > 10);
    CHECK(monotonic);
    CHECK(lastCC == 100);
    CHECK(lastCCTick < 960);
    CHECK(bendOk);
}

static void testStopFlushesNoteOffs()
{
    std::printf("stop emits pending note-offs and ends playheads\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, makeCell(60, 960, ExitMode::Cycle, dirBit(E), true, 100));
    e.setCell(1, 0, makeCell(62, 960, ExitMode::Cycle, dirBit(W), false, 100));
    e.start(1);
    renderAll(e, 300);
    const int n = e.stop(300);
    int offs = 0, ends = 0;
    for (int i = 0; i < n; ++i) {
        offs += isNoteOff(e.events()[i]);
        ends += e.events()[i].kind == kEventEnd;
    }
    CHECK(offs == 1);
    CHECK(ends == 1);
    CHECK(e.activePlayheads() == 0);
    CHECK(e.render(5000) == 0);
}

static void testEditWhilePlaying()
{
    std::printf("re-sending the grid keeps cycle counters; deleted target ends playhead\n");
    Engine& e = g_engine; e.init();
    auto load = [&](bool withEast) {
        e.clearGrid();
        e.setCell(0, 0, makeCell(60, 100, ExitMode::Cycle, dirBit(E) | dirBit(W), true));
        if (withEast) e.setCell(1, 0, makeCell(70, 100, ExitMode::Cycle, dirBit(W)));
        e.setCell(-1, 0, makeCell(50, 100, ExitMode::Cycle, dirBit(E)));
    };
    load(true);
    e.start(1);
    renderAll(e, 150); // A at 0, heading to E at 100 -> entered E
    load(true);        // re-send: counter for A must survive
    auto ons = filter(renderAll(e, 450), isNoteOn);
    // after E (t=100): A (200), W (300), A (400)
    CHECK(ons.size() == 3);
    if (ons.size() == 3) CHECK(ons[1].b == 50);

    load(true);
    e.start(1);
    renderAll(e, 50);  // A entered, heading east
    load(false);       // delete the east cell
    auto evs = renderAll(e, 500);
    bool ended = false;
    for (auto& ev : evs) ended |= ev.kind == kEventEnd;
    CHECK(ended);
}


// ---- scales & relative pitch ------------------------------------------------

enum { kMajor = 0, kMinor = 1, kMinPenta = 10, kChromatic = 13 };

static Cell relCell(int step, int dur, uint8_t mask, bool start = false, int root = 60, int scale = kMajor)
{
    Cell c = makeCell(0, dur, ExitMode::Cycle, mask, start);
    c.pitchMode = PitchMode::Relative;
    c.step = (int8_t) step;
    c.root = (uint8_t) root;
    c.scale = (uint8_t) scale;
    return c;
}

static std::vector<int> noteOns(Engine& e, int32_t toTick)
{
    std::vector<int> notes;
    for (auto& ev : filter(renderAll(e, toTick), isNoteOn)) notes.push_back(ev.b);
    return notes;
}

static void testScaleMath()
{
    std::printf("scale degree <-> note conversion\n");
    PitchState ps{ 57, kMinPenta, 0, 0 }; // A3 minor pentatonic: A C D E G
    const int expect[11] = { 57, 60, 62, 64, 67, 69, 72, 74, 76, 79, 81 };
    for (int d = 0; d < 11; ++d) { ps.degree = d; CHECK(noteFromDegree(ps) == expect[d]); }
    ps.degree = -1; CHECK(noteFromDegree(ps) == 55); // G3
    ps.degree = -5; CHECK(noteFromDegree(ps) == 45); // A2
    CHECK(degreeForNote(ps, 69) == 5);
    CHECK(degreeForNote(ps, 61) == 1);  // C#4 not in scale -> snaps down to C4
    CHECK(degreeForNote(ps, 55) == -1);
}

static void testRelativeStepsFromPreviousNote()
{
    std::printf("relative cells step from the previous note; start sets root once\n");
    Engine& e = g_engine; e.init();
    // start (root C4 major, step 0) -> +2 -> +2 -> back to start (step 0)
    e.setCell(0, 0, relCell(0, 100, dirBit(E), true, 60, kMajor));
    e.setCell(1, 0, relCell(2, 100, dirBit(E)));
    e.setCell(2, 0, relCell(2, 100, dirBit(W) | dirBit(SW)));
    // (2,0) cycles: W -> (1,0) [+2 again], SW -> (1,1) -> back to start
    e.setCell(1, 1, relCell(-1, 100, dirBit(W)));
    e.setCell(0, 1, relCell(0, 100, dirBit(NW)));
    e.start(1);
    auto n = noteOns(e, 100 * 8);
    // start C4(deg 0) -> E4(2) -> G4(4) -> cycle W: (1,0) +2 -> B4(6) -> (2,0) +2 -> D5(8)
    // -> cycle SW: (1,1) -1 -> C5(7) -> (0,1) 0 -> C5 -> start (0,0): key NOT reset -> C5
    const int expect[8] = { 60, 64, 67, 71, 74, 72, 72, 72 };
    CHECK(n.size() == 8);
    for (size_t i = 0; i < n.size() && i < 8; ++i) CHECK(n[i] == expect[i]);
}

static void testPentatonicOctave()
{
    std::printf("+5 in a pentatonic scale is one octave\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, relCell(0, 100, dirBit(E), true, 57, kMinPenta));
    e.setCell(1, 0, relCell(5, 100, dirBit(E)));
    e.setCell(2, 0, relCell(-6, 100, 0));
    e.start(1);
    auto n = noteOns(e, 1000);
    CHECK(n.size() == 3);
    if (n.size() == 3) { CHECK(n[0] == 57); CHECK(n[1] == 69); CHECK(n[2] == 55); }
}

static void testStaticNoteAndRest()
{
    std::printf("static note sets the reference; rests don't move\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, relCell(0, 100, dirBit(E), true, 60, kMajor));    // C4
    Cell st = relCell(0, 100, dirBit(E));
    st.pitchMode = PitchMode::Static; st.staticNote = 69;              // A4
    e.setCell(1, 0, st);
    Cell rest = relCell(3, 100, dirBit(E));
    rest.pitchMode = PitchMode::Rest;
    e.setCell(2, 0, rest);
    e.setCell(3, 0, relCell(1, 100, dirBit(E)));                       // B4
    Cell st2 = relCell(0, 100, dirBit(E));
    st2.pitchMode = PitchMode::Static; st2.staticNote = 66;            // F#4, not in C major
    e.setCell(4, 0, st2);
    e.setCell(5, 0, relCell(1, 100, 0));                               // from F(snapped) +1 -> G4
    e.start(1);
    auto n = noteOns(e, 2000);
    const int expect[5] = { 60, 69, 71, 66, 67 };
    CHECK(n.size() == 5);
    for (size_t i = 0; i < n.size() && i < 5; ++i) CHECK(n[i] == expect[i]);
}

static void testOutOfScaleStaticThenRelative()
{
    std::printf("static note outside the scale: step 0 repeats it, +/-1 go to the scale notes around it\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, relCell(0, 100, dirBit(E), true, 57, kMinPenta)); // A3, A minor pentatonic: A C D E G
    Cell st = relCell(0, 100, dirBit(E));
    st.pitchMode = PitchMode::Static; st.staticNote = 65;               // F4, not in the scale
    e.setCell(1, 0, st);
    e.setCell(2, 0, relCell(0, 100, dirBit(E)));                       // F4 again
    e.setCell(3, 0, relCell(0, 100, dirBit(E)));                       // F4 again
    e.setCell(4, 0, relCell(-1, 100, dirBit(E)));                      // E4 (scale note below)
    e.setCell(5, 0, st);                                               // F4
    e.setCell(6, 0, relCell(1, 100, 0));                               // G4 (scale note above)
    e.start(1);
    auto n = noteOns(e, 2000);
    const int expect[7] = { 57, 65, 65, 65, 64, 65, 67 };
    CHECK(n.size() == 7);
    for (size_t i = 0; i < n.size() && i < 7; ++i) CHECK(n[i] == expect[i]);
}

static void testDurationsInMs()
{
    std::printf("durations in ms follow the tempo; relative ms build on the previous step\n");
    Engine& e = g_engine; e.init();
    e.setTempo(120.f);                                       // 1 ms = 1.92 ticks
    e.setCell(0, 0, makeCell(60, 480, ExitMode::Cycle, dirBit(E), true));  // 1/8 = 250 ms
    Cell a = makeCell(62, 480, ExitMode::Cycle, dirBit(E));
    a.durMode = DurMode::Relative; a.durMs = 250;           // 250 + 250 = 500 ms
    e.setCell(1, 0, a);
    Cell b = a; b.durMs = -400;                              // 500 - 400 = 100 ms
    e.setCell(2, 0, b);
    Cell c = makeCell(65, 480, ExitMode::Cycle, dirBit(E));
    c.durMode = DurMode::Time; c.durMs = 1000;               // 1 s whatever came before
    e.setCell(3, 0, c);
    Cell d = a; d.durMs = -5000;                             // clamps at the 5 ms minimum
    e.setCell(4, 0, d);
    e.setCell(5, 0, makeCell(69, 480, ExitMode::Cycle, 0));
    e.start(1);
    std::vector<int32_t> t;
    for (auto& ev : renderAll(e, 10000)) if (isNoteOn(ev)) t.push_back(ev.tick);
    const int32_t expect[6] = { 0, 480, 480 + 960, 480 + 960 + 192, 480 + 960 + 192 + 1920, 480 + 960 + 192 + 1920 + 10 };
    CHECK(t.size() == 6);
    for (size_t i = 0; i < t.size() && i < 6; ++i) CHECK(t[i] == expect[i]);
    // the same pattern at 60 bpm: note values keep their ticks, ms cells take half as many
    e.setTempo(60.f);
    e.start(1);
    t.clear();
    for (auto& ev : renderAll(e, 10000)) if (isNoteOn(ev)) t.push_back(ev.tick);
    // 1/8 at 60 bpm = 500 ms -> +250 = 750 ms = 720 ticks; -400 -> 350 ms = 336; 1 s = 960
    const int32_t expect60[5] = { 0, 480, 480 + 720, 480 + 720 + 336, 480 + 720 + 336 + 960 };
    CHECK(t.size() == 6);
    for (size_t i = 0; i < t.size() && i < 5; ++i) CHECK(t[i] == expect60[i]);
}

static void testKeyChange()
{
    std::printf("explicit key change sets new root + scale from the current pitch\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, relCell(0, 100, dirBit(E), true, 60, kMajor));  // C4
    e.setCell(1, 0, relCell(4, 100, dirBit(E)));                    // G4
    Cell kc = relCell(1, 100, dirBit(E));                           // key change to A minor, then +1
    kc.setsScale = true; kc.root = 9; kc.scale = kMinor;            // root pitch class A
    e.setCell(2, 0, kc);
    e.setCell(3, 0, relCell(1, 100, 0));
    e.start(1);
    auto n = noteOns(e, 1000);
    // G4 in A minor (A B C D E F G): +1 -> A4, +1 -> B4
    const int expect[4] = { 60, 67, 69, 71 };
    CHECK(n.size() == 4);
    for (size_t i = 0; i < n.size() && i < 4; ++i) CHECK(n[i] == expect[i]);
}

static void testForkInheritsPitch()
{
    std::printf("forked playheads inherit key and position\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, relCell(0, 100, dirBit(E), true, 50, kChromatic)); // D3
    e.setCell(1, 0, relCell(3, 100, dirBit(E) | dirBit(SE)));         // F3, fork
    Cell f = relCell(3, 100, dirBit(E) | dirBit(SE));
    f.exitMode = ExitMode::Fork;
    e.setCell(1, 0, f);
    e.setCell(2, 0, relCell(1, 100, 0));                               // F#3 + ... 54
    e.setCell(1, 1, relCell(-1, 100, 0));                              // 52
    e.start(1);
    auto evs = renderAll(e, 1000);
    std::vector<int> at200;
    for (auto& ev : evs) if (isNoteOn(ev) && ev.tick == 200) at200.push_back(ev.b);
    CHECK(at200.size() == 2);
    bool has54 = false, has52 = false;
    for (int x : at200) { has54 |= x == 54; has52 |= x == 52; }
    CHECK(has54 && has52);
}

static void testEnterEventCarriesNote()
{
    std::printf("enter events carry the played note\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, relCell(0, 100, dirBit(E), true, 62, kMajor));
    Cell rest = relCell(0, 100, 0);
    rest.pitchMode = PitchMode::Rest;
    e.setCell(1, 0, rest);
    e.start(1);
    std::vector<int> d;
    for (auto& ev : renderAll(e, 500)) if (ev.kind == kEventEnter) d.push_back(ev.d);
    CHECK(d.size() == 2);
    if (d.size() == 2) { CHECK(d[0] == 62); CHECK(d[1] == -1); }
}

static void testRangeFolding()
{
    std::printf("notes fold back into MIDI range\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, relCell(12, 50, dirBit(E), true, 120, kChromatic));
    e.setCell(1, 0, relCell(12, 50, dirBit(W)));
    e.start(1);
    auto n = noteOns(e, 50 * 40);
    bool inRange = !n.empty();
    for (int x : n) inRange &= x >= 0 && x <= 127;
    CHECK(inRange);
}

// ---- lifetime ------------------------------------------------------------------

static void testLifetimeStopsLoop()
{
    std::printf("lifetime: a looping start cell stops after N steps\n");
    Engine& e = g_engine; e.init();
    Cell a = relCell(1, 100, dirBit(E), true, 60, kMajor);
    a.lifetime = 5;
    e.setCell(0, 0, a);
    e.setCell(1, 0, relCell(1, 100, dirBit(W)));
    e.start(1);
    auto evs = renderAll(e, 5000);
    auto ons = filter(evs, isNoteOn);
    CHECK(ons.size() == 5);
    int endTick = -1;
    for (auto& ev : evs) if (ev.kind == kEventEnd) endTick = ev.tick;
    CHECK(endTick == 500);
    CHECK(e.activePlayheads() == 0);
    // remaining-steps field counts down to 0
    std::vector<int> rem;
    for (auto& ev : evs) if (ev.kind == kEventEnter) rem.push_back(ev.e);
    CHECK(rem.size() == 5 && rem.front() == 4 && rem.back() == 0);
}

static void testLifetimeCutsSoundingNote()
{
    std::printf("lifetime: a note still sounding is cut when the lifetime ends\n");
    Engine& e = g_engine; e.init();
    Cell a = relCell(0, 100, dirBit(E), true, 60, kMajor);
    a.lifetime = 2;
    e.setCell(0, 0, a);
    Cell b = relCell(2, 400, dirBit(W));  // long cell: playhead tries step 3 at 500
    b.gatePct = 100;
    e.setCell(1, 0, b);
    e.start(1);
    auto evs = renderAll(e, 2000);
    auto offs = filter(evs, isNoteOff);
    CHECK(offs.size() == 2);
    if (offs.size() == 2) CHECK(offs[1].tick == 500 && offs[1].b == 64);

    // gate < 100: the note already ended; no duplicate note-off
    b.gatePct = 50;
    e.setCell(1, 0, b);
    e.start(1);
    offs = filter(renderAll(e, 2000), isNoteOff);
    CHECK(offs.size() == 2);
}

static void testLifetimeKillsWholeFamily()
{
    std::printf("lifetime: forked playheads share it; other start cells are unaffected\n");
    Engine& e = g_engine; e.init();
    Cell a = relCell(0, 100, dirBit(E) | dirBit(SE), true, 60, kChromatic);
    a.exitMode = ExitMode::Fork;
    a.lifetime = 3;
    e.setCell(0, 0, a);
    e.setCell(1, 0, relCell(1, 100, dirBit(W)));   // loops back to the fork cell
    e.setCell(0, 1, relCell(2, 300, dirBit(NW)));  // slower branch, gate 50
    Cell other = relCell(0, 100, dirBit(E), true, 40, kChromatic); // separate start, no lifetime
    e.setCell(-3, 0, other);
    e.setCell(-2, 0, relCell(0, 100, dirBit(W)));
    e.setMaxPlayheads(8);
    e.start(1);
    auto evs = renderAll(e, 3000);
    int lastFamilyOn = -1, otherOns = 0;
    for (auto& ev : evs) {
        if (!isNoteOn(ev)) continue;
        if (ev.b >= 60) lastFamilyOn = ev.tick; else ++otherOns;
    }
    // family: step1 t0, step2 t100 (two playheads), step3 t200 (E branch back at fork)
    CHECK(lastFamilyOn <= 300);
    CHECK(otherOns == 30);              // unaffected: plays every 100 ticks
    CHECK(e.activePlayheads() == 1);    // only the other start's playhead remains
}

static void testLifetimeNotResetByRevisit()
{
    std::printf("lifetime: passing the start cell again does not reset the count\n");
    Engine& e = g_engine; e.init();
    Cell a = relCell(0, 100, dirBit(E), true, 60, kMajor);
    a.lifetime = 7;
    e.setCell(0, 0, a);
    e.setCell(1, 0, relCell(0, 100, dirBit(W)));
    e.start(1);
    CHECK(filter(renderAll(e, 5000), isNoteOn).size() == 7);
}

// ---- drums -----------------------------------------------------------------

static void setupDrums(Engine& e)
{
    DrumPattern& d = e.drums();
    d.enabled = true;
    d.numSteps = 16;
    d.stepTicks = 240;
    d.swing = 0;
    d.channel = 9;
    d.tracks[0].note = 36; d.tracks[0].level = 127;   // kick: four on the floor
    for (int s = 0; s < 16; s += 4) d.tracks[0].vel[s] = 100;
    d.tracks[1].note = 42; d.tracks[1].level = 64;    // hat: offbeats
    for (int s = 2; s < 16; s += 4) d.tracks[1].vel[s] = 127;
}

static std::vector<Event> drumOns(const std::vector<Event>& evs, int note)
{
    std::vector<Event> out;
    for (auto& ev : evs) if (isNoteOn(ev) && (ev.a & 0x0F) == 9 && ev.b == note) out.push_back(ev);
    return out;
}

static void testDrumsBasic()
{
    std::printf("drums: four on the floor, levels, channel 10, no start cell needed\n");
    Engine& e = g_engine; e.init();
    setupDrums(e);
    e.start(1);
    auto evs = renderAll(e, 3840 * 2);
    auto kick = drumOns(evs, 36);
    CHECK(kick.size() == 8);
    for (size_t i = 0; i < kick.size(); ++i) CHECK(kick[i].tick == (int) i * 960 && kick[i].c == 100);
    auto hat = drumOns(evs, 42);
    CHECK(hat.size() == 8);
    if (!hat.empty()) { CHECK(hat[0].tick == 480); CHECK(hat[0].c == 127 * 64 / 127); }
    CHECK(e.drumsAudible());
    int offs = 0;
    for (auto& ev : evs) offs += isNoteOff(ev) && (ev.a & 0x0F) == 9;
    CHECK(offs == 16);
}

static void testDrumsChunkingAndSwing()
{
    std::printf("drums: independent of render chunking; swing delays every second step\n");
    Engine& e = g_engine; e.init();
    setupDrums(e);
    for (int s = 0; s < 16; ++s) e.drums().tracks[2].vel[s] = 90;  // 16th shaker
    e.drums().tracks[2].note = 70; e.drums().tracks[2].level = 127;
    e.start(1);
    auto a = renderAll(e, 3840, 37);
    e.start(1);
    auto b = renderAll(e, 3840, 1000);
    CHECK(a.size() == b.size());

    e.drums().swing = 50; // delay = 240 * 50 / 200 = 60
    e.start(1);
    auto sh = drumOns(renderAll(e, 3840, 53), 70);
    CHECK(sh.size() == 16);
    if (sh.size() == 16) {
        CHECK(sh[0].tick == 0);
        CHECK(sh[1].tick == 240 + 60);
        CHECK(sh[2].tick == 480);
        CHECK(sh[15].tick == 15 * 240 + 60);
    }
}

static void testDrumsMuteDisable()
{
    std::printf("drums: mute and disable\n");
    Engine& e = g_engine; e.init();
    setupDrums(e);
    e.drums().tracks[0].mute = true;
    e.start(1);
    auto evs = renderAll(e, 3840);
    CHECK(drumOns(evs, 36).empty());
    CHECK(drumOns(evs, 42).size() == 4);
    e.drums().enabled = false;
    e.start(1);
    CHECK(renderAll(e, 3840).empty());
    CHECK(!e.drumsAudible());
}

static void testDrumsSurviveLifetimeKill()
{
    std::printf("drums: unaffected when a playhead family's lifetime ends\n");
    Engine& e = g_engine; e.init();
    setupDrums(e);
    Cell a = relCell(0, 240, dirBit(E), true, 60, kMajor);
    a.lifetime = 2;
    e.setCell(0, 0, a);
    e.setCell(1, 0, relCell(1, 240, dirBit(W)));
    e.start(1);
    auto evs = renderAll(e, 3840);
    CHECK(drumOns(evs, 36).size() == 4);
    CHECK(drumOns(evs, 42).size() == 4);
    int melodic = 0;
    for (auto& ev : evs) melodic += isNoteOn(ev) && (ev.a & 0x0F) == 0;
    CHECK(melodic == 2);
}

// ---- channels ----------------------------------------------------------------

static void testStartCellChannels()
{
    std::printf("channels: each start cell plays on its own channel; forks inherit it\n");
    Engine& e = g_engine; e.init();
    Cell a = relCell(0, 100, dirBit(E), true, 60, kMajor);
    a.midiChannel = 0;
    e.setCell(0, 0, a);
    e.setCell(1, 0, relCell(1, 100, 0));
    Cell b = relCell(0, 100, dirBit(E) | dirBit(SE), true, 48, kMajor);
    b.midiChannel = 2;
    b.exitMode = ExitMode::Fork;
    Cell bp = b;
    bp.params[0] = Param{ ParamType::CC, 1, 90, false };
    bp.numParams = 1;
    e.setCell(0, 3, bp);
    e.setCell(1, 3, relCell(1, 100, 0));
    e.setCell(0, 4, relCell(2, 100, 0));
    e.start(1);
    auto evs = renderAll(e, 1000);
    int ch0 = 0, ch2 = 0, other = 0, cc2 = 0;
    for (auto& ev : evs) {
        if (isNoteOn(ev)) {
            const int ch = ev.a & 0x0F;
            if (ch == 0) ++ch0; else if (ch == 2) ++ch2; else ++other;
        }
        if (ev.kind == kEventMidi && ev.a == (0xB0 | 2)) ++cc2;
    }
    CHECK(ch0 == 2);
    CHECK(ch2 == 3);   // start + two forked branches
    CHECK(other == 0);
    CHECK(cc2 == 1);
    bool enterChannels = true;
    for (auto& ev : evs) if (ev.kind == kEventEnter && ev.f != 0 && ev.f != 2) enterChannels = false;
    CHECK(enterChannels);
}

static void testRampsPerChannel()
{
    std::printf("channels: CC ramps track their own channel's value\n");
    Engine& e = g_engine; e.init();
    Cell a = relCell(0, 960, 0, true, 60, kMajor);   // ch 0: set mod wheel to 100
    a.midiChannel = 0;
    a.params[0] = Param{ ParamType::CC, 1, 100, false };
    a.numParams = 1;
    e.setCell(0, 0, a);
    Cell b = relCell(0, 960, 0, true, 60, kMajor);   // ch 1: ramp 0 -> 50
    b.midiChannel = 1;
    b.params[0] = Param{ ParamType::CC, 1, 50, true };
    b.numParams = 1;
    e.setCell(0, 3, b);
    e.start(1);
    int first = -1;
    for (auto& ev : renderAll(e, 2000))
        if (ev.kind == kEventMidi && ev.a == (0xB0 | 1) && first < 0) first = ev.c;
    CHECK(first >= 0 && first < 10); // ramps up from 0, not down from channel 0's 100
}

// ---- sparse grid -----------------------------------------------------------------

static void testFarCoordinates()
{
    std::printf("grid: far-away coordinates work like any others\n");
    Engine& e = g_engine; e.init();
    e.setCell(1000, -2500, relCell(0, 100, dirBit(E), true, 60, kMajor));
    e.setCell(1001, -2500, relCell(1, 100, dirBit(W)));
    CHECK(e.cellAt(1000, -2500) != nullptr);
    CHECK(e.cellAt(0, 0) == nullptr);
    CHECK(!e.setCell(kCoordLimit + 1, 0, relCell(0, 100, 0)));
    CHECK(e.setCell(-kCoordLimit, kCoordLimit, relCell(0, 100, 0)));
    e.start(1);
    CHECK(filter(renderAll(e, 1000), isNoteOn).size() == 10);
}

static void testCellCapAndRemove()
{
    std::printf("grid: cell cap, remove and re-add\n");
    Engine& e = g_engine; e.init();
    int added = 0;
    for (int i = 0; i < kMaxCells + 50; ++i)
        added += e.setCell(i % 97 - 48, i / 97 - 30, relCell(0, 100, 0)) ? 1 : 0;
    CHECK(added == kMaxCells);
    CHECK(e.cellCount() == kMaxCells);
    CHECK(e.setCell(-48, -30, relCell(5, 100, 0)));  // updating an existing cell is fine at the cap
    e.removeCell(-48, -30);
    CHECK(e.cellCount() == kMaxCells - 1);
    CHECK(e.cellAt(-48, -30) == nullptr);
    CHECK(e.cellAt(-47, -30) != nullptr);          // still found past the tombstone
    CHECK(e.setCell(500, 500, relCell(0, 100, 0)));
    CHECK(e.cellCount() == kMaxCells);
    e.clearGrid();
    CHECK(e.cellCount() == 0);
    CHECK(e.cellAt(-47, -30) == nullptr);
}

static void testStartOrderDeterministic()
{
    std::printf("grid: start cells spawn in (q, r) order regardless of insertion order\n");
    Engine& e = g_engine;
    auto run = [&](bool reversed) {
        e.init();
        const int qs[3] = { 40, -7, 3 };
        for (int k = 0; k < 3; ++k) {
            const int q = qs[reversed ? 2 - k : k];
            e.setCell(q, 0, relCell(0, 100, 0, true, 40 + q + 10, kChromatic));
        }
        e.start(1);
        std::vector<int> ids;
        for (auto& ev : renderAll(e, 50)) if (ev.kind == kEventEnter) ids.push_back(ev.b * 1000 + ev.a);
        return ids;
    };
    auto a = run(false), b = run(true);
    CHECK(a == b);
    CHECK(a.size() == 3 && a[0] == -7 * 1000 + 1);
}

static void testMergeKeepsChannels()
{
    std::printf("merge: only joins playheads on the same channel\n");
    Engine& e = g_engine;
    auto run = [&](int chA, int chB, int* perCh) {
        e.init();
        Cell a = relCell(0, 100, dirBit(E), true, 60, kMajor);  a.midiChannel = (uint8_t) chA;
        Cell b = relCell(0, 100, dirBit(W), true, 48, kMajor);  b.midiChannel = (uint8_t) chB;
        e.setCell(-1, 0, a);
        e.setCell(1, 0, b);
        e.setCell(0, 0, relCell(1, 100, dirBit(SE)));  // both arrive here at tick 100
        e.setCell(0, 1, relCell(1, 100, dirBit(NW)));  // and loop (0,0) <-> (0,1)
        e.setMerge(true);
        e.start(1);
        for (int i = 0; i < 16; ++i) perCh[i] = 0;
        for (auto& ev : renderAll(e, 1000)) if (isNoteOn(ev)) perCh[ev.a & 0x0F]++;
    };
    int perCh[16];
    run(0, 1, perCh);           // different channels: both keep playing
    CHECK(perCh[0] == 10 && perCh[1] == 10);
    run(2, 2, perCh);           // same channel: merged into one after the start notes
    CHECK(perCh[2] == 11);
}

static void testPlayheadLimitPerStartCell()
{
    std::printf("max playheads applies per start cell; a fork-heavy family can't starve another\n");
    Engine& e = g_engine; e.init();
    // Family A (ch 0): a fork loop that keeps multiplying (dead-end-free ring)
    Cell fa = relCell(0, 100, dirBit(E) | dirBit(SE), true, 60, kChromatic);
    fa.exitMode = ExitMode::Fork; fa.midiChannel = 0;
    e.setCell(0, 0, fa);
    Cell f1 = relCell(0, 100, dirBit(W) | dirBit(SW), false, 60, kChromatic); f1.exitMode = ExitMode::Fork;
    e.setCell(1, 0, f1);
    Cell f2 = relCell(0, 100, dirBit(NW) | dirBit(NE), false, 60, kChromatic); f2.exitMode = ExitMode::Fork;
    e.setCell(0, 1, f2);
    // Family B (ch 1): a ring that only continues through a forked copy
    Cell b = relCell(0, 100, dirBit(E) | dirBit(SE), true, 40, kChromatic);
    b.exitMode = ExitMode::Fork; b.midiChannel = 1;          // E = dead end, SE = ring
    e.setCell(10, 0, b);
    e.setCell(11, 0, relCell(0, 100, 0));                     // dead end
    e.setCell(10, 1, relCell(0, 100, dirBit(NW)));            // back to the start
    e.setMaxPlayheads(3);
    e.setMerge(false);
    e.start(1);
    int lastB = -1, maxA = 0;
    for (int chunk = 1; chunk <= 40; ++chunk) {
        const int n = e.render(chunk * 100);
        int aliveA = 0;
        for (int i = 0; i < n; ++i) {
            const Event& ev = e.events()[i];
            if (isNoteOn(ev) && (ev.a & 0x0F) == 1) lastB = ev.tick;
        }
        (void) aliveA;
        maxA = std::max(maxA, e.activePlayheads());
    }
    CHECK(lastB >= 3700);          // family B is still playing at the end
    CHECK(maxA <= 3 + 3);          // each family within its own limit
}

static void testCycleOrderAndRepeats()
{
    std::printf("cycle: exit order and repeat counts (loop 4 times, then leave)\n");
    Engine& e = g_engine;
    auto run = [&](const uint8_t* order, const uint8_t* reps, int steps) {
        e.init();
        // hub (0,0) with exits E and W; both neighbours lead straight back
        Cell hub = makeCell(60, 100, ExitMode::Cycle, dirBit(E) | dirBit(W), true);
        for (int k = 0; k < 6; ++k) { hub.cycleOrder[k] = order[k]; hub.repeats[k] = reps[k]; }
        e.setCell(0, 0, hub);
        e.setCell(1, 0, makeCell(70, 100, ExitMode::Cycle, dirBit(W)));
        e.setCell(-1, 0, makeCell(50, 100, ExitMode::Cycle, dirBit(E)));
        e.start(1);
        std::vector<int> away; // which neighbour followed each hub visit
        for (auto& ev : filter(renderAll(e, 100 * steps), isNoteOn)) if (ev.b != 60) away.push_back(ev.b);
        return away;
    };
    const uint8_t plain[6] = { 0, 0, 0, 0, 0, 0 }, ones[6] = { 0, 0, 0, 0, 0, 0 };
    auto a = run(plain, ones, 8);                 // default: E, W, E, W
    CHECK(a.size() == 4 && a[0] == 70 && a[1] == 50 && a[2] == 70 && a[3] == 50);

    const uint8_t westFirst[6] = { W, E, 7, 7, 7, 7 };
    uint8_t reps[6] = { 0, 0, 0, 0, 0, 0 };
    reps[W] = 4;                                  // W x4, then E x1
    auto b = run(westFirst, reps, 20);            // 10 hub visits
    const int expect[10] = { 50, 50, 50, 50, 70, 50, 50, 50, 50, 70 };
    CHECK(b.size() == 10);
    for (size_t i = 0; i < b.size() && i < 10; ++i) CHECK(b[i] == expect[i]);

    const uint8_t eastOnly[6] = { E, 7, 7, 7, 7, 7 }; // W not listed: still follows after E
    uint8_t reps2[6] = { 0, 0, 0, 0, 0, 0 };
    reps2[E] = 2;
    auto c = run(eastOnly, reps2, 12);
    const int expect2[6] = { 70, 70, 50, 70, 70, 50 };
    CHECK(c.size() == 6);
    for (size_t i = 0; i < c.size() && i < 6; ++i) CHECK(c[i] == expect2[i]);
}

// ---- hold ------------------------------------------------------------------------

static Cell holdCell(int dur, uint8_t mask, int gate = 100)
{
    Cell c = makeCell(0, dur, ExitMode::Cycle, mask, false, gate);
    c.pitchMode = PitchMode::Hold;
    return c;
}

static void testHoldKeepsNoteAndAppliesParams()
{
    std::printf("hold: previous note keeps sounding, params still apply, hold gate ends it\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, makeCell(60, 100, ExitMode::Cycle, dirBit(E), true, 30));   // gate ignored: held
    Cell h1 = holdCell(100, dirBit(E));
    h1.numParams = 1; h1.params[0] = Param{ ParamType::CC, 1, 90, false };
    e.setCell(1, 0, h1);
    e.setCell(2, 0, holdCell(100, dirBit(E), 50));                              // ends at 200 + 50
    e.setCell(3, 0, makeCell(64, 100, ExitMode::Cycle, 0, false, 50));
    e.start(1);
    auto evs = renderAll(e, 1000);
    auto ons = filter(evs, isNoteOn), offs = filter(evs, isNoteOff);
    CHECK(ons.size() == 2);
    CHECK(offs.size() == 2);
    if (offs.size() == 2) { CHECK(offs[0].b == 60 && offs[0].tick == 250); CHECK(offs[1].b == 64 && offs[1].tick == 350); }
    bool cc = false;
    for (auto& ev : evs) cc |= ev.kind == kEventMidi && (ev.a & 0xF0) == 0xB0 && ev.tick == 100 && ev.c == 90;
    CHECK(cc);
}

static void testHoldLoopAndRest()
{
    std::printf("hold: into the next note, after a rest, at the end of a path\n");
    Engine& e = g_engine; e.init();
    // note -> hold (gate 100) -> note: off exactly when the next note starts
    e.setCell(0, 0, makeCell(60, 100, ExitMode::Cycle, dirBit(E), true, 50));
    e.setCell(1, 0, holdCell(100, dirBit(E)));
    e.setCell(2, 0, makeCell(62, 100, ExitMode::Cycle, dirBit(E), false, 50));
    Cell r = makeCell(-1, 100, ExitMode::Cycle, dirBit(E));      // rest
    e.setCell(3, 0, r);
    e.setCell(4, 0, holdCell(100, dirBit(E)));                    // hold after a rest: silence
    e.setCell(5, 0, makeCell(64, 100, ExitMode::Cycle, dirBit(E), false, 50));
    e.setCell(6, 0, holdCell(100, 0, 100));                        // hold at the end of the path
    e.start(1);
    auto evs = renderAll(e, 2000);
    auto ons = filter(evs, isNoteOn), offs = filter(evs, isNoteOff);
    CHECK(ons.size() == 3);
    CHECK(offs.size() == 3);
    if (offs.size() == 3) {
        CHECK(offs[0].b == 60 && offs[0].tick == 200);
        CHECK(offs[1].b == 62 && offs[1].tick == 250);
        CHECK(offs[2].b == 64 && offs[2].tick == 700);
    }
    // note-off for 60 comes before the note-on of 62 at tick 200
    int iOff = -1, iOn = -1;
    for (int i = 0; i < (int) evs.size(); ++i) {
        if (evs[i].tick != 200) continue;
        if (isNoteOff(evs[i]) && iOff < 0) iOff = i;
        if (isNoteOn(evs[i]) && iOn < 0) iOn = i;
    }
    CHECK(iOff >= 0 && iOn > iOff);
}

static void testHoldReleasedOnStopAndLifetime()
{
    std::printf("hold: stop and lifetime end a held note\n");
    Engine& e = g_engine; e.init();
    Cell a = makeCell(60, 100, ExitMode::Cycle, dirBit(E), true, 50);
    e.setCell(0, 0, a);
    e.setCell(1, 0, holdCell(1000, dirBit(W)));
    e.start(1);
    renderAll(e, 300);                       // inside the long hold
    const int n = e.stop(300);
    int offs = 0;
    for (int i = 0; i < n; ++i) offs += isNoteOff(e.events()[i]) && e.events()[i].b == 60;
    CHECK(offs == 1);

    a.lifetime = 1;                          // the family stops when step 2 would begin
    e.init();
    e.setCell(0, 0, a);
    e.setCell(1, 0, holdCell(1000, dirBit(W)));
    e.start(1);
    auto evs = renderAll(e, 2000);
    auto o = filter(evs, isNoteOff);
    CHECK(o.size() == 1 && o[0].tick == 100);
}

// ---- lifetime when passing other start cells, relative velocity and params --------------


static int countOnsOnChannel(const std::vector<Event>& evs, int ch)
{
    int n = 0;
    for (auto& ev : evs) n += isNoteOn(ev) && (ev.a & 0x0F) == ch;
    return n;
}

static void testCellSetsLifetime()
{
    std::printf("lifetime: any cell can give the passing playhead a new lifetime\n");
    Engine& e = g_engine; e.init();
    e.setCell(0, 0, relCell(0, 100, dirBit(E), true, 60, kChromatic));  // unlimited
    Cell x = relCell(1, 100, dirBit(E)); x.setsLifetime = true; x.lifetime = 3;
    e.setCell(1, 0, x);
    for (int q = 2; q < 8; ++q) e.setCell(q, 0, relCell(1, 100, q < 7 ? dirBit(E) : 0));
    e.start(1);
    auto evs = renderAll(e, 3000);
    CHECK(filter(evs, isNoteOn).size() == 4);     // start, then x + two more
    CHECK(e.activePlayheads() == 0);
}

static void testCellLifetimeLongerOrUnlimited()
{
    std::printf("lifetime: a cell can lengthen it or make it unlimited; others leave it\n");
    Engine& e = g_engine; e.init();
    Cell a = relCell(0, 100, dirBit(E), true, 60, kChromatic); a.lifetime = 2;
    Cell x = relCell(1, 100, dirBit(E)); x.setsLifetime = true; x.lifetime = 5;
    e.setCell(0, 0, a);
    e.setCell(1, 0, x);
    for (int q = 2; q < 10; ++q) e.setCell(q, 0, relCell(1, 100, q < 9 ? dirBit(E) : 0));
    e.start(1);
    CHECK(filter(renderAll(e, 3000), isNoteOn).size() == 6);   // 1 + 5 from x on

    x.lifetime = 0;                                              // unlimited from x on
    e.init();
    e.setCell(0, 0, a);
    e.setCell(1, 0, x);
    for (int q = 2; q < 10; ++q) e.setCell(q, 0, relCell(1, 100, q < 9 ? dirBit(E) : 0));
    e.start(1);
    CHECK(filter(renderAll(e, 3000), isNoteOn).size() == 10);  // runs to the end of the line

    // a start cell's lifetime is only for playheads starting there
    a.lifetime = 0; a.midiChannel = 0;
    Cell b = relCell(0, 100, dirBit(E), true, 40, kChromatic); b.lifetime = 1; b.midiChannel = 1;
    e.init();
    e.setCell(0, 0, a);
    e.setCell(1, 0, b);
    for (int q = 2; q < 10; ++q) e.setCell(q, 0, relCell(1, 100, q < 9 ? dirBit(E) : 0));
    e.start(1);
    auto evs = renderAll(e, 3000);
    CHECK(countOnsOnChannel(evs, 0) == 10);  // A's playhead passes B and runs to the end
    CHECK(countOnsOnChannel(evs, 1) == 1);   // B's own playhead: one step
}

static void testCellLifetimeLeavesFamily()
{
    std::printf("lifetime: a fork whose lifetime a cell changes ends alone, its siblings go on\n");
    Engine& e = g_engine; e.init();
    Cell a = relCell(0, 100, dirBit(E) | dirBit(SE), true, 60, kChromatic);
    a.exitMode = ExitMode::Fork;
    Cell x = relCell(0, 100, dirBit(E)); x.setsLifetime = true; x.lifetime = 1;
    e.setCell(0, 0, a);
    e.setCell(1, 0, x);                            // E branch: one step left at x
    e.setCell(2, 0, relCell(5, 100, 0));
    e.setCell(0, 1, relCell(1, 100, dirBit(E)));   // SE branch loops 0,1 <-> 1,1
    e.setCell(1, 1, relCell(1, 100, dirBit(W)));
    e.setMaxPlayheads(8);
    e.start(1);
    auto evs = renderAll(e, 2000);
    bool reached2 = false;
    for (auto& ev : evs) if (ev.kind == kEventEnter && ev.b == 2 && ev.c == 0) reached2 = true;
    CHECK(!reached2);
    CHECK(filter(evs, isNoteOn).size() == 1 + 1 + 19); // A, x, and the SE loop every 100 ticks
    CHECK(e.activePlayheads() == 1);
}

static void testRelativeVelocity()
{
    std::printf("velocity: relative steps from the last velocity, clamped; rests leave it\n");
    Engine& e = g_engine; e.init();
    Cell a = relCell(0, 100, dirBit(E), true); a.velocity = 80;
    auto rel = [](int step, uint8_t mask) { Cell c = relCell(0, 100, mask); c.velRelative = true; c.velStep = (int8_t) step; return c; };
    e.setCell(0, 0, a);
    e.setCell(1, 0, rel(10, dirBit(E)));
    Cell rest = makeCell(-1, 100, ExitMode::Cycle, dirBit(E)); rest.velocity = 5; // a rest plays nothing
    e.setCell(2, 0, rest);
    e.setCell(3, 0, rel(10, dirBit(E)));
    e.setCell(4, 0, rel(-120, dirBit(E)));
    e.setCell(5, 0, rel(126, dirBit(E)));
    e.setCell(6, 0, rel(126, 0));
    e.start(1);
    std::vector<int> v;
    for (auto& ev : filter(renderAll(e, 2000), isNoteOn)) v.push_back(ev.c);
    CHECK((v == std::vector<int>{ 80, 90, 100, 1, 127, 127 }));
}

static void testRelativeParams()
{
    std::printf("params: relative CC and pitch bend add to the channel's current value\n");
    Engine& e = g_engine; e.init();
    auto withParam = [](Cell c, Param p) { c.numParams = 1; c.params[0] = p; return c; };
    e.setCell(0, 0, withParam(makeCell(60, 100, ExitMode::Cycle, dirBit(E), true), Param{ ParamType::CC, 74, 60, false, false }));
    e.setCell(1, 0, withParam(makeCell(60, 100, ExitMode::Cycle, dirBit(E)), Param{ ParamType::CC, 74, 10, false, true }));
    e.setCell(2, 0, withParam(makeCell(60, 100, ExitMode::Cycle, dirBit(E)), Param{ ParamType::CC, 74, 100, false, true }));
    e.setCell(3, 0, withParam(makeCell(60, 960, ExitMode::Cycle, dirBit(E)), Param{ ParamType::CC, 74, -20, true, true }));
    e.setCell(4, 0, withParam(makeCell(60, 100, ExitMode::Cycle, dirBit(E)), Param{ ParamType::PitchBend, 0, 1000, false, true }));
    e.setCell(5, 0, withParam(makeCell(60, 100, ExitMode::Cycle, 0), Param{ ParamType::PitchBend, 0, 1000, false, true }));
    e.start(1);
    std::vector<int> cc, bend;
    for (auto& ev : renderAll(e, 3000)) {
        if (ev.kind != kEventMidi) continue;
        if ((ev.a & 0xF0) == 0xB0 && ev.b == 74) cc.push_back(ev.c);
        if ((ev.a & 0xF0) == 0xE0) bend.push_back((ev.b | (ev.c << 7)) - 8192);
    }
    CHECK(cc.size() > 4);
    if (cc.size() > 4) {
        CHECK(cc[0] == 60 && cc[1] == 70 && cc[2] == 127);
        CHECK(cc[3] < 127 && cc.back() == 107);   // ramp 127 -> 107
    }
    CHECK((bend == std::vector<int>{ 1000, 2000 }));
}

// ---- drum cells and CC start values ---------------------------------------------------

static void testDrumCells()
{
    std::printf("drums: a channel-10 playhead hits the cell's drums, ignoring pitch\n");
    Engine& e = g_engine; e.init();
    Cell a = relCell(0, 240, dirBit(E), true, 60, kChromatic); a.midiChannel = kDrumChannel;
    a.drumMask = 0b0001001;                    // kick + closed hat
    Cell b = relCell(5, 240, dirBit(W)); b.drumMask = 0b0000010; b.velocity = 70; // snare
    Cell r = relCell(0, 240, dirBit(W)); r.drumMask = 0;
    e.setCell(0, 0, a);
    e.setCell(1, 0, b);
    e.start(1);
    auto ons = filter(renderAll(e, 960), isNoteOn);
    std::vector<std::pair<int, int>> got; // (tick, note)
    for (auto& ev : ons) { CHECK((ev.a & 0x0F) == kDrumChannel); got.push_back({ ev.tick, ev.b }); }
    CHECK((got == std::vector<std::pair<int, int>>{ { 0, 36 }, { 0, 42 }, { 240, 38 }, { 480, 36 }, { 480, 42 }, { 720, 38 } }));
    for (auto& ev : ons) if (ev.b == 38) CHECK(ev.c == 70);
}

static void testDrumCellEmptyAndSynthPassing()
{
    std::printf("drums: an empty drum cell is silent; synth playheads play the notes\n");
    Engine& e = g_engine; e.init();
    Cell a = relCell(0, 240, dirBit(E), true, 60, kChromatic); a.midiChannel = kDrumChannel; a.drumMask = 1;
    Cell gap = relCell(0, 240, 0); gap.drumMask = 0;
    e.setCell(0, 0, a);
    e.setCell(1, 0, gap);
    Cell s = relCell(0, 240, dirBit(E), true, 60, kChromatic); s.midiChannel = 0; s.drumMask = 0b1111111;
    e.setCell(0, 2, s);
    e.setCell(1, 2, relCell(2, 240, 0));
    e.start(1);
    auto ons = filter(renderAll(e, 2000), isNoteOn);
    int drums = 0, synth = 0;
    for (auto& ev : ons) ((ev.a & 0x0F) == kDrumChannel ? drums : synth)++;
    CHECK(drums == 1);   // kick at the start, nothing in the empty cell
    CHECK(synth == 2);   // 60, 62: the drum mask means nothing on channel 1
}

static void testCCInitAndReset()
{
    std::printf("params: relative CCs start from setCCInit at every start\n");
    Engine& e = g_engine; e.init();
    auto withParam = [](Cell c, Param p) { c.numParams = 1; c.params[0] = p; return c; };
    e.setCell(0, 0, withParam(makeCell(60, 100, ExitMode::Cycle, dirBit(E), true), Param{ ParamType::CC, 30, 5, false, true }));
    e.setCell(1, 0, withParam(makeCell(60, 100, ExitMode::Cycle, 0), Param{ ParamType::CC, 30, 5, false, true }));
    e.setCCInit(0, 30, 64);
    for (int run = 0; run < 2; ++run) {
        e.start(1);
        std::vector<int> v;
        for (auto& ev : renderAll(e, 1000)) if (ev.kind == kEventMidi && (ev.a & 0xF0) == 0xB0 && ev.b == 30) v.push_back(ev.c);
        CHECK((v == std::vector<int>{ 69, 74 }));   // the same on the second run
    }
}

int main()
{
    testLinearChainEnds();
    testNoteOnsNameTheirCell();
    testEmitter();
    testEventsSortedAcrossChunks();
    testNoteOffBeforeNoteOnSameTick();
    testRestCell();
    testLoop();
    testCycleMode();
    testRandomMode();
    testForkWaitsAndCap();
    testMerge();
    testParamsAndRamp();
    testStopFlushesNoteOffs();
    testEditWhilePlaying();
    testScaleMath();
    testRelativeStepsFromPreviousNote();
    testPentatonicOctave();
    testStaticNoteAndRest();
    testOutOfScaleStaticThenRelative();
    testDurationsInMs();
    testKeyChange();
    testForkInheritsPitch();
    testEnterEventCarriesNote();
    testRangeFolding();
    testLifetimeStopsLoop();
    testLifetimeCutsSoundingNote();
    testLifetimeKillsWholeFamily();
    testLifetimeNotResetByRevisit();
    testDrumsBasic();
    testDrumsChunkingAndSwing();
    testDrumsMuteDisable();
    testDrumsSurviveLifetimeKill();
    testStartCellChannels();
    testRampsPerChannel();
    testFarCoordinates();
    testCellCapAndRemove();
    testStartOrderDeterministic();
    testMergeKeepsChannels();
    testPlayheadLimitPerStartCell();
    testCycleOrderAndRepeats();
    testHoldKeepsNoteAndAppliesParams();
    testHoldLoopAndRest();
    testHoldReleasedOnStopAndLifetime();
    testCellSetsLifetime();
    testCellLifetimeLongerOrUnlimited();
    testCellLifetimeLeavesFamily();
    testRelativeVelocity();
    testRelativeParams();
    testDrumCells();
    testDrumCellEmptyAndSynthPassing();
    testCCInitAndReset();
    if (g_failures == 0) std::printf("\nAll tests passed.\n");
    else std::printf("\n%d check(s) failed.\n", g_failures);
    return g_failures == 0 ? 0 : 1;
}
