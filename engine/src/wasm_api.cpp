// Flat C API exported to WebAssembly. One global engine instance.
// Built with plain clang (--target=wasm32, no libc), see build-wasm.bat / .sh.
#include "hexseq/engine.h"

#define HS_EXPORT(name) extern "C" __attribute__((export_name(#name)))

using namespace hexseq;

static Engine g_engine;

// Minimal libc pieces the compiler may emit calls to.
extern "C" {
void* memset(void* dst, int c, __SIZE_TYPE__ n)
{
    unsigned char* d = (unsigned char*) dst;
    while (n--) *d++ = (unsigned char) c;
    return dst;
}
void* memcpy(void* dst, const void* src, __SIZE_TYPE__ n)
{
    unsigned char* d = (unsigned char*) dst;
    const unsigned char* s = (const unsigned char*) src;
    while (n--) *d++ = *s++;
    return dst;
}
void* memmove(void* dst, const void* src, __SIZE_TYPE__ n)
{
    unsigned char* d = (unsigned char*) dst;
    const unsigned char* s = (const unsigned char*) src;
    if (d < s) { while (n--) *d++ = *s++; }
    else { d += n; s += n; while (n--) *--d = *--s; }
    return dst;
}
}

HS_EXPORT(hs_init) void hs_init() { g_engine.init(); }
HS_EXPORT(hs_ppq) int hs_ppq() { return kPPQ; }
HS_EXPORT(hs_version) int hs_version() { return kEngineVersion; }
HS_EXPORT(hs_coord_limit) int hs_coord_limit() { return kCoordLimit; }
HS_EXPORT(hs_max_cells) int hs_max_cells() { return kMaxCells; }
HS_EXPORT(hs_cell_count) int hs_cell_count() { return g_engine.cellCount(); }
HS_EXPORT(hs_max_params) int hs_max_params() { return kMaxParams; }

HS_EXPORT(hs_clear_grid) void hs_clear_grid() { g_engine.clearGrid(); }

// pitchMode: 0 relative (value = scale steps), 1 static (value = MIDI note), 2 rest, 3 hold.
// exitMode: 0 random, 1 cycle, 2 fork.
HS_EXPORT(hs_set_cell)
int hs_set_cell(int q, int r, int pitchMode, int value, int velocity, int gatePct, int durTicks,
                int exitMode, int exitMask, int isStart)
{
    Cell c{};
    c.isStart = isStart != 0;
    c.pitchMode = (PitchMode) (pitchMode < 0 || pitchMode > 3 ? 0 : pitchMode);
    if (c.pitchMode == PitchMode::Static) c.staticNote = (uint8_t) (value < 0 ? 0 : (value > 127 ? 127 : value));
    else c.step = (int8_t) (value < -48 ? -48 : (value > 48 ? 48 : value));
    c.root = 60;
    c.scale = 0;
    c.velocity = (uint8_t) velocity;
    c.gatePct = (uint8_t) gatePct;
    c.durTicks = durTicks;
    c.exitMode = (ExitMode) (exitMode < 0 || exitMode > 2 ? 1 : exitMode);
    c.exitMask = (uint8_t) (exitMask & 0x3F);
    for (int d = 0; d < 6; ++d) c.weights[d] = 1;
    c.numParams = 0;
    return g_engine.setCell(q, r, c) ? 1 : 0;
}

// Root + scale: used by start cells (root = MIDI note) and, when setsScale is 1,
// as an explicit key change (root pitch class). Call after hs_set_cell.
HS_EXPORT(hs_set_scale) void hs_set_scale(int q, int r, int setsScale, int root, int scale)
{
    if (Cell* c = g_engine.cellAt(q, r)) {
        c->setsScale = setsScale != 0;
        c->root = (uint8_t) (root < 0 ? 0 : (root > 127 ? 127 : root));
        c->scale = (uint8_t) (scale < 0 || scale >= kNumScales ? 0 : scale);
    }
}

// Lifetime in steps (0 = unlimited). Start cells: for everything started there.
// Other cells: sets = 1 gives the passing playhead a new lifetime from there,
// sets = 0 leaves it alone.
HS_EXPORT(hs_set_lifetime) void hs_set_lifetime(int q, int r, int sets, int steps)
{
    if (Cell* c = g_engine.cellAt(q, r)) {
        c->setsLifetime = !c->isStart && sets != 0;
        c->lifetime = (uint16_t) ((c->isStart || c->setsLifetime) ? (steps < 0 ? 0 : (steps > 65535 ? 65535 : steps)) : 0);
    }
}

// Start cells: MIDI channel 0..15 for every playhead started from the cell.
HS_EXPORT(hs_set_cell_channel) void hs_set_cell_channel(int q, int r, int channel)
{
    if (Cell* c = g_engine.cellAt(q, r))
        c->midiChannel = (uint8_t) (channel < 0 ? 0 : (channel > 15 ? 15 : channel));
}

HS_EXPORT(hs_num_scales) int hs_num_scales() { return kNumScales; }

// Cycle mode order: 6 directions packed 3 bits each, first exit in the lowest
// bits; 7 = unused slot.
HS_EXPORT(hs_set_cycle_order) void hs_set_cycle_order(int q, int r, int packed)
{
    if (Cell* c = g_engine.cellAt(q, r))
        for (int k = 0; k < 6; ++k) c->cycleOrder[k] = (uint8_t) ((packed >> (3 * k)) & 7);
}

// Cycle mode: how many times in a row the exit in `dir` is taken (1..255).
HS_EXPORT(hs_set_repeat) void hs_set_repeat(int q, int r, int dir, int times)
{
    if (Cell* c = g_engine.cellAt(q, r))
        if (dir >= 0 && dir < 6) c->repeats[dir] = (uint8_t) (times < 1 ? 1 : (times > 255 ? 255 : times));
}

HS_EXPORT(hs_set_weight) void hs_set_weight(int q, int r, int dir, int weight)
{
    if (Cell* c = g_engine.cellAt(q, r))
        if (dir >= 0 && dir < 6) c->weights[dir] = (uint8_t) (weight < 0 ? 0 : (weight > 255 ? 255 : weight));
}

// type: 0 CC, 1 pitch bend
// Velocity: relative = playhead's last velocity + step (-126..126), else the
// absolute velocity given to hs_set_cell. Call after hs_set_cell.
HS_EXPORT(hs_set_vel_step) void hs_set_vel_step(int q, int r, int relative, int step)
{
    if (Cell* c = g_engine.cellAt(q, r)) {
        c->velRelative = relative != 0;
        c->velStep = (int8_t) (step < -126 ? -126 : (step > 126 ? 126 : step));
    }
}

// Duration in milliseconds: mode 0 = note value (the ticks given to
// hs_set_cell), 1 = ms, 2 = previous step's length + ms. Call after hs_set_cell.
HS_EXPORT(hs_set_duration) void hs_set_duration(int q, int r, int mode, int ms)
{
    if (Cell* c = g_engine.cellAt(q, r)) {
        c->durMode = mode == 1 ? DurMode::Time : mode == 2 ? DurMode::Relative : DurMode::Note;
        c->durMs = ms < -kMaxDurMs ? -kMaxDurMs : (ms > kMaxDurMs ? kMaxDurMs : ms);
    }
}

HS_EXPORT(hs_set_tempo) void hs_set_tempo(float bpm) { g_engine.setTempo(bpm); }

// A start cell as an emitter: a new playhead every `everyTicks` (0 = off),
// `count` in all (0 = for ever). Call after hs_set_cell.
HS_EXPORT(hs_set_emit) void hs_set_emit(int q, int r, int everyTicks, int count) { g_engine.setEmit(q, r, everyTicks, count); }

// Drums a playhead on channel 10 hits in this cell (bits: kick, snare, clap,
// closed hat, open hat, perc, crash). Call after hs_set_cell.
HS_EXPORT(hs_set_drums) void hs_set_drums(int q, int r, int mask)
{
    if (Cell* c = g_engine.cellAt(q, r)) c->drumMask = (uint8_t) (mask & ((1 << hexseq::kNumDrums) - 1));
}

// The value a CC starts from at every start (relative changes and ramps).
HS_EXPORT(hs_set_cc_init) void hs_set_cc_init(int channel, int cc, int value)
{
    g_engine.setCCInit(channel, cc, value);
}

// relative: value is a change added to the channel's current value
HS_EXPORT(hs_add_param) int hs_add_param(int q, int r, int type, int cc, int value, int ramp, int relative)
{
    Cell* c = g_engine.cellAt(q, r);
    if (!c || c->numParams >= kMaxParams) return 0;
    Param& p = c->params[c->numParams++];
    p.type = type == 1 ? ParamType::PitchBend : ParamType::CC;
    p.cc = (uint8_t) (cc & 0x7F);
    p.value = (int16_t) value;
    p.ramp = ramp != 0;
    p.relative = relative != 0;
    return 1;
}

HS_EXPORT(hs_remove_cell) void hs_remove_cell(int q, int r) { g_engine.removeCell(q, r); }

HS_EXPORT(hs_set_max_playheads) void hs_set_max_playheads(int n) { g_engine.setMaxPlayheads(n); }
HS_EXPORT(hs_set_merge) void hs_set_merge(int m) { g_engine.setMerge(m != 0); }
HS_EXPORT(hs_set_channel) void hs_set_channel(int ch) { g_engine.setChannel(ch); }

HS_EXPORT(hs_start) void hs_start(unsigned seed) { g_engine.start(seed); }
HS_EXPORT(hs_render) int hs_render(int toTick) { return g_engine.render(toTick); }
HS_EXPORT(hs_stop) int hs_stop(int atTick) { return g_engine.stop(atTick); }

// ---- drums ----
HS_EXPORT(hs_drum_max_tracks) int hs_drum_max_tracks() { return kDrumTracks; }
HS_EXPORT(hs_drum_max_steps) int hs_drum_max_steps() { return kDrumMaxSteps; }

HS_EXPORT(hs_drum_config) void hs_drum_config(int enabled, int numSteps, int stepTicks, int swing, int channel)
{
    DrumPattern& d = g_engine.drums();
    d.enabled = enabled != 0;
    d.numSteps = numSteps < 1 ? 1 : (numSteps > kDrumMaxSteps ? kDrumMaxSteps : numSteps);
    d.stepTicks = stepTicks < 1 ? kPPQ / 4 : stepTicks;
    d.swing = swing < 0 ? 0 : (swing > 100 ? 100 : swing);
    d.channel = channel < 0 ? 0 : (channel > 15 ? 15 : channel);
}

HS_EXPORT(hs_drum_track) void hs_drum_track(int track, int note, int level, int mute)
{
    if (track < 0 || track >= kDrumTracks) return;
    DrumTrack& t = g_engine.drums().tracks[track];
    t.note = (uint8_t) (note & 0x7F);
    t.level = (uint8_t) (level < 0 ? 0 : (level > 127 ? 127 : level));
    t.mute = mute != 0;
}

HS_EXPORT(hs_drum_step) void hs_drum_step(int track, int step, int velocity)
{
    if (track < 0 || track >= kDrumTracks || step < 0 || step >= kDrumMaxSteps) return;
    g_engine.drums().tracks[track].vel[step] = (uint8_t) (velocity < 0 ? 0 : (velocity > 127 ? 127 : velocity));
}

HS_EXPORT(hs_drums_audible) int hs_drums_audible() { return g_engine.drumsAudible() ? 1 : 0; }

// Events: int32[count * 8] = tick, kind, a, b, c, d, e, f
HS_EXPORT(hs_events) const Event* hs_events() { return g_engine.events(); }
HS_EXPORT(hs_active_playheads) int hs_active_playheads() { return g_engine.activePlayheads(); }
HS_EXPORT(hs_pending) int hs_pending() { return g_engine.pendingEvents(); }
