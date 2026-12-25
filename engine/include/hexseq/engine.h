// HexSeq engine — a step sequencer where each step is a hexagonal cell.
//
// Plain C++17, no dependencies, no heap allocation, no libc. The same code
// builds natively (tests, later a JUCE wrapper) and to WebAssembly.
//
// Time is measured in ticks (kPPQ ticks per quarter note). The host asks the
// engine to render up to a tick; the engine returns the events in that window
// in time order. Mapping ticks to seconds/samples is the host's job.
#pragma once

#include <stdint.h>

namespace hexseq {

constexpr int kEngineVersion = 22;    // bump on behaviour changes (shown in the UI)
constexpr int kPPQ           = 960;   // ticks per quarter note
constexpr int kDrumChannel   = 9;     // MIDI channel 10: playheads on it play drum cells
constexpr int kNumDrums      = 7;     // drums a cell can hit (bits of Cell::drumMask)
// GM notes for the drum bits: kick, snare, clap, closed hat, open hat, perc, crash
constexpr uint8_t kDrumNotes[kNumDrums] = { 36, 38, 39, 42, 46, 37, 49 };
// The grid is sparse: coordinates are practically unbounded, the number of
// cells is capped. Cells live in a fixed-size hash table, so editing never
// allocates.
constexpr int kCoordLimit    = 30000; // |q|, |r|, |s| <= this
constexpr int kMaxCells      = 4096;
constexpr int kTableBits     = 13;
constexpr int kTableSize     = 1 << kTableBits; // >= 2 x kMaxCells
constexpr int kMaxParams     = 4;     // parameter changes per cell
constexpr int kMaxPlayheads  = 64;    // playhead pool shared by all start cells
constexpr int kMaxEmitters   = 32;    // start cells that emit new playheads at an interval
constexpr int kQueueSize     = 4096;  // pending (future) events
constexpr int kOutSize       = 4096;  // events returned per render call
constexpr int kRampStepTicks = 30;    // resolution of parameter ramps

// Axial directions, pointy-top hexes:
// 0 = E, 1 = NE, 2 = NW, 3 = W, 4 = SW, 5 = SE
constexpr int kDirQ[6] = { 1, 1, 0, -1, -1, 0 };
constexpr int kDirR[6] = { 0, -1, -1, 0, 1, 1 };

enum class ExitMode : uint8_t { Random = 0, Cycle = 1, Fork = 2 };

// How a cell decides its pitch.
//  Relative: moves `step` scale steps from the playhead's previous note
//            (in a 5-note scale, +5 is one octave up). The default.
//  Static:   plays `staticNote` exactly; later relative steps continue from it.
//  Rest:     no note; the playhead's position doesn't move.
//  Hold:     no new note and no note-off: the previous note keeps sounding
//            (whatever its gate) until the hold's gate ends, or through the
//            next hold. Parameter changes still apply. Position doesn't move.
enum class PitchMode : uint8_t { Relative = 0, Static = 1, Rest = 2, Hold = 3 };

// Scales: semitone offsets from the root. The order is part of the API
// (the UI refers to scales by index).
constexpr int kNumScales = 14;
constexpr int kMaxScaleLen = 12;
struct ScaleDef { int len; int8_t steps[kMaxScaleLen]; };
constexpr ScaleDef kScales[kNumScales] = {
    { 7, { 0, 2, 4, 5, 7, 9, 11 } },               //  0 major
    { 7, { 0, 2, 3, 5, 7, 8, 10 } },               //  1 natural minor
    { 7, { 0, 2, 3, 5, 7, 8, 11 } },               //  2 harmonic minor
    { 7, { 0, 2, 3, 5, 7, 9, 11 } },               //  3 melodic minor
    { 7, { 0, 2, 3, 5, 7, 9, 10 } },               //  4 dorian
    { 7, { 0, 1, 3, 5, 7, 8, 10 } },               //  5 phrygian
    { 7, { 0, 2, 4, 6, 7, 9, 11 } },               //  6 lydian
    { 7, { 0, 2, 4, 5, 7, 9, 10 } },               //  7 mixolydian
    { 7, { 0, 1, 3, 5, 6, 8, 10 } },               //  8 locrian
    { 5, { 0, 2, 4, 7, 9 } },                      //  9 major pentatonic
    { 5, { 0, 3, 5, 7, 10 } },                     // 10 minor pentatonic
    { 6, { 0, 3, 5, 6, 7, 10 } },                  // 11 blues
    { 6, { 0, 2, 4, 6, 8, 10 } },                  // 12 whole tone
    { 12, { 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 } } // 13 chromatic
};

// A playhead's musical position: key plus where in it the last note was.
// note = root + 12 * floor(degree / len) + steps[degree mod len]
struct PitchState {
    int32_t root;    // MIDI note of degree 0
    int32_t scale;   // index into kScales
    int32_t degree;  // absolute scale degree relative to root
    int32_t offset;  // semitones above that degree's note (a static note outside the scale), else 0
};

int  noteFromDegree(const PitchState& ps);   // includes offset
// Highest degree whose note is <= midiNote (snaps notes outside the scale down).
int  degreeForNote(const PitchState& ps, int midiNote);
enum class ParamType : uint8_t { CC = 0, PitchBend = 1 };

struct Param {
    ParamType type;
    uint8_t   cc;     // CC number (ignored for pitch bend)
    int16_t   value;  // CC: 0..127, pitch bend: -8192..8191; relative: the change
    bool      ramp;   // false: set at cell start, true: ramp over the cell's duration
    bool      relative; // value is added to the channel's current value (clamped)
};

// How a cell's duration is given.
enum class DurMode : uint8_t { Note = 0, Time = 1, Relative = 2 };
constexpr int kMinDurMs = 5, kMaxDurMs = 60000;

struct Cell {
    bool     exists;
    bool     isStart;    // start cells also define root + scale (applied only when starting)
    PitchMode pitchMode;
    int8_t   step;       // Relative: scale steps from the previous note
    uint8_t  staticNote; // Static: MIDI note
    bool     setsScale;  // explicit key change: new root pitch class + scale
    uint8_t  root;       // start cell: root MIDI note; key change: pitch class is used
    uint8_t  scale;      // index into kScales
    // Lifetime in steps, 0 = unlimited.
    //  Start cell: for everything started here (passing it later changes nothing).
    //  Other cells, only with setsLifetime: the passing playhead gets a new
    //  lifetime, counted from this cell (this cell is step 1 of it). It may be
    //  longer or shorter than before, or unlimited.
    uint16_t lifetime;
    bool     setsLifetime;
    uint8_t  midiChannel;// start cell: MIDI channel 0..15 for everything started here
    // Start cell as an emitter: besides the playhead at Play, a new one is born
    // here every emitEvery ticks (0 = never), emitCount in all (0 = for ever).
    // At most maxPlayheads of one emitter's playheads (forks included) are alive.
    int32_t  emitEvery;
    uint16_t emitCount;
    uint8_t  velocity;   // 1..127 (absolute)
    bool     velRelative;// velocity = playhead's last velocity + velStep (clamped to 1..127)
    uint8_t  drumMask;   // drums hit by a playhead on the drum channel (bits, see kDrumNotes);
                         // such playheads ignore the cell's pitch, other playheads ignore this
    int8_t   velStep;
    uint8_t  gatePct;    // 1..100, note length as % of duration
    int32_t  durTicks;   // how long the playhead stays in this cell (DurMode::Note)
    // Duration in milliseconds instead (converted to ticks at the current tempo):
    //  Time: durMs is the length; Relative: the playhead's previous step length + durMs.
    DurMode  durMode;
    int32_t  durMs;
    ExitMode exitMode;
    uint8_t  exitMask;   // bit d set = exit in direction d
    uint8_t  weights[6]; // random mode weights per direction
    // Cycle mode: exits are taken in this order (directions; values > 5 or
    // repeats are ignored, valid exits not listed follow in direction order),
    // each `repeats[dir]` times in a row (0 counts as 1). All zero = plain
    // direction order, once each.
    uint8_t  cycleOrder[6];
    uint8_t  repeats[6];
    uint8_t  numParams;
    Param    params[kMaxParams];
};

// ---- Drum step sequencer ---------------------------------------------------
// A plain tracks x steps matrix that runs alongside the hex playheads on the
// same clock. Steps are evaluated from the tick alone, so it never drifts.
constexpr int kDrumTracks    = 8;
constexpr int kDrumMaxSteps  = 32;
constexpr int kDrumGateTicks = 60;

struct DrumTrack {
    uint8_t note;                 // MIDI note (GM drum map: 36 kick, 38 snare, ...)
    uint8_t level;                // 0..127, scales step velocities
    bool    mute;
    uint8_t vel[kDrumMaxSteps];   // 0 = off, otherwise velocity
};

struct DrumPattern {
    bool      enabled;
    int32_t   numSteps;   // 1..kDrumMaxSteps
    int32_t   stepTicks;  // 240 = 1/16
    int32_t   swing;      // 0..100: delays every second step by up to half a step
    int32_t   channel;    // MIDI channel 0..15 (9 = GM drums)
    DrumTrack tracks[kDrumTracks];
};

enum EventKind : int32_t {
    kEventMidi  = 0, // a = status, b = data1, c = data2; a synth note-on also has
                     // d = 1, e = q, f = r: the cell that played it (for sung syllables)
    kEventEnter = 1, // a = playhead id, b = q, c = r, d = note played (-1 = none),
                     // e = steps left in the lifetime after this one (-1 = unlimited),
                     // f = MIDI channel of the playhead
    kEventEnd   = 2, // a = playhead id
};

struct Event {
    int32_t tick;
    int32_t kind;
    int32_t a, b, c, d, e, f;
};

class Engine {
public:
    // No constructor on purpose (keeps the WASM build free of static
    // initialisers). Call init() once before use.
    void init();

    // ---- Grid editing ---------------------------------------------------
    // clearGrid() removes all cells but keeps runtime state (cycle counters),
    // so a UI can re-send the whole grid on every edit while playing.
    void  clearGrid();
    bool  setCell(int q, int r, const Cell& cell);
    void  removeCell(int q, int r);
    Cell* cellAt(int q, int r);
    const Cell* cellAt(int q, int r) const;

    static bool inGrid(int q, int r); // within kCoordLimit
    int  cellCount() const { return cellCount_; }

    // ---- Settings --------------------------------------------------------
    // Fork cap per start cell: each start cell's family of playheads (forks
    // included) may have this many at once, so one busy sequence can't starve
    // another. 1..kMaxPlayheads; the pool of kMaxPlayheads is shared.
    void setMaxPlayheads(int n);
    void setMerge(bool merge);     // playheads on the same channel entering the same cell on the same tick merge
    // Value a CC is assumed to have when playback starts (relative changes and
    // ramps start from it). Lets the host match the synth's current settings.
    void setCCInit(int channel, int cc, int value);
    void setChannel(int ch);       // fallback MIDI channel 0..15 (start cells set their own)
    // Tempo for durations given in milliseconds (ticks stay tempo-relative).
    void setTempo(float bpm);
    void     setEmit(int q, int r, int32_t everyTicks, int count); // start cell as an emitter (0 = not)

    // ---- Transport -------------------------------------------------------
    // Resets playheads to the start cells at tick 0. Deterministic per seed.
    void start(uint32_t seed);
    // Processes everything before toTick. Returns the number of events
    // written to events(); valid until the next render()/stop() call.
    int  render(int32_t toTick);
    // Emits note-offs for all sounding notes at atTick and ends all playheads.
    int  stop(int32_t atTick);

    DrumPattern&       drums() { return drums_; }
    const DrumPattern& drums() const { return drums_; }
    bool drumsAudible() const; // enabled and at least one unmuted step

    const Event* events() const { return out_; }
    int  activePlayheads() const;
    int  pendingEvents() const { return queueCount_; }

private:
    struct Playhead {
        bool    active;
        bool    ending;    // no exits: ends when nextTick is reached
        bool    fresh;     // spawned by start(): the start cell sets the key
        PitchState pitch;
        int32_t lineage;   // id of the playhead that started this family (forks inherit it)
        int32_t steps;     // cells entered so far along this path (forks inherit it)
        int32_t lifetime;  // 0 = unlimited
        int32_t channel;   // MIDI channel 0..15 (from the start cell; forks inherit it)
        int32_t heldNote;  // note kept sounding into a hold cell (-1 = none); its note-off is pending
        int32_t velocity;  // last velocity (relative velocities build on it; forks inherit it)
        float   durMs;     // last step length in ms (relative durations build on it; forks inherit it)
        int32_t id;
        int32_t q, r;      // cell to enter at nextTick
        int32_t nextTick;
        uint32_t emitter;  // key of the emitting start cell (forks inherit it), 0 = none
    };
    struct Emitter {
        uint32_t key;      // the start cell
        int32_t  every;
        int32_t  count;    // 0 = for ever
        int32_t  emitted;
        int32_t  nextTick;
    };
    Emitter  emitters_[kMaxEmitters];
    int      emitterCount_ = 0;
    bool     emittersDirty_ = true;
    bool     started_ = false;
    void     syncEmitters(bool fresh);  // from the cells; fresh: as at Play

    void     advance(Playhead& p);
    int      spawn(int q, int r, int32_t tick, const Playhead* parent); // returns slot or -1
    int      resolvePitch(Playhead& p, const Cell& c); // updates p.pitch, returns note or -1
    void     scheduleNotes(Playhead& p, const Cell& c, int note, int32_t t, int32_t dur, bool nextIsHold, int cq, int cr);
    int32_t  resolveDuration(Playhead& p, const Cell& c); // ticks; updates p.durMs
    void     releaseHeld(Playhead& p, int32_t tick);   // note-off for a held note, if any
    void     enqueue(int32_t tick, int prio, int32_t kind, int32_t a, int32_t b, int32_t c,
                     int32_t d = 0, int32_t lineage = 0, int32_t e = 0, int32_t f = 0);
    void     killLineage(int32_t lineage, int32_t tick);
    void     renderDrums(int32_t fromTick, int32_t toTick);
    void     emitParam(const Param& prm, int32_t tick, int32_t dur, int32_t lineage, int ch);
    void     pushMidiParam(const Param& prm, int32_t tick, int value, int32_t lineage, int ch);
    uint32_t nextRandom();
    int      validExits(const Cell& c, int q, int r, int* dirsOut) const;

    struct Queued {
        Event   ev;
        int32_t prio;    // ordering for equal ticks
        uint32_t seq;    // insertion order for full stability
        int32_t lineage; // playhead family that produced it (0 = none)
    };

    // Cell table (open addressing, linear probing). Cleared by clearGrid().
    struct CellSlot { uint32_t key; Cell cell; };
    CellSlot cells_[kTableSize];
    int      cellCount_;
    int      findSlot(uint32_t key) const;   // -1 if absent
    int      insertSlot(uint32_t key);       // -1 if full

    // Per-position runtime state, kept across clearGrid() so a UI can re-send
    // the grid while playing. Cleared by start().
    // enterMask: channels that entered at lastEnterTick (merge only joins playheads
    // on the same channel, so every note keeps the channel it started with)
    struct RunState { uint32_t key; uint32_t cycle; int32_t lastEnterTick; bool lastEnterValid; uint16_t enterMask; };
    RunState runState_[kTableSize];
    RunState* runStateFor(int q, int r);     // creates; nullptr if full

    int32_t  startQ_[kMaxCells], startR_[kMaxCells]; // scratch for start()

    Playhead playheads_[kMaxPlayheads];
    int32_t  nextPlayheadId_;
    int      maxPlayheads_;
    bool     merge_;
    float    tempo_;
    int      channel_;

    int      ccValue_[16][128];  // last value per channel, for ramps and relative changes
    uint8_t  ccInit_[16][128];   // what ccValue_ starts from at every start()
    int      pitchBend_[16];

    Queued   queue_[kQueueSize];
    int      queueCount_;
    uint32_t queueSeq_;

    Event    out_[kOutSize];
    int      outCount_;

    uint32_t rng_;

    DrumPattern drums_;
    int32_t     renderedTo_; // drums are rendered for [renderedTo_, toTick)
};

} // namespace hexseq
