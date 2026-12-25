#include "hexseq/engine.h"

namespace hexseq {

namespace {

// Ordering of events that share a tick. Note-offs go first so a playhead can
// retrigger the same note on the next cell; note-ons go last so they see the
// parameter values set on the same tick.
enum Prio : int { kPrioNoteOff = 0, kPrioParam = 1, kPrioEnd = 2, kPrioEnter = 3, kPrioNoteOn = 4 };

inline int clampi(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }
constexpr int kDefaultVelocity = 100; // a playhead's velocity before its first note


inline bool queuedLess(int32_t t1, int p1, uint32_t s1, int32_t t2, int p2, uint32_t s2)
{
    if (t1 != t2) return t1 < t2;
    if (p1 != p2) return p1 < p2;
    return s1 < s2;
}

inline int floorDiv(int a, int b) { return a >= 0 ? a / b : -((-a + b - 1) / b); }

// Keys pack (q, r) as two int16. q = -32768 is outside kCoordLimit, so these
// two values can never be real coordinates.
constexpr uint32_t kEmptyKey = 0x00008000u;
constexpr uint32_t kTombKey  = 0x00018000u;
constexpr uint32_t kTableMask = (uint32_t) kTableSize - 1;

inline uint32_t packKey(int q, int r) { return ((uint32_t) q & 0xFFFFu) | (((uint32_t) r & 0xFFFFu) << 16); }
inline uint32_t hashKey(uint32_t k) { return (k * 2654435761u) >> (32 - kTableBits); }

} // namespace

// ---------------------------------------------------------------------------
// Scales

int noteFromDegree(const PitchState& ps)
{
    const ScaleDef& sc = kScales[ps.scale];
    const int oct = floorDiv(ps.degree, sc.len);
    const int idx = ps.degree - oct * sc.len;
    return ps.root + 12 * oct + sc.steps[idx] + ps.offset;
}

int degreeForNote(const PitchState& ps, int midiNote)
{
    const ScaleDef& sc = kScales[ps.scale];
    const int rel = midiNote - ps.root;
    const int oct = floorDiv(rel, 12);
    const int off = rel - oct * 12; // 0..11
    int idx = 0;
    for (int i = 0; i < sc.len; ++i)
        if (sc.steps[i] <= off) idx = i;
    return oct * sc.len + idx;
}

// ---------------------------------------------------------------------------

void Engine::init()
{
    for (int i = 0; i < kTableSize; ++i) {
        cells_[i].key = kEmptyKey;
        cells_[i].cell = Cell{};
        runState_[i] = RunState{ kEmptyKey, 0, 0, false, 0 };
    }
    cellCount_ = 0;
    for (int i = 0; i < kMaxPlayheads; ++i) playheads_[i] = Playhead{};
    emitterCount_ = 0;
    emittersDirty_ = true;
    started_ = false;
    nextPlayheadId_ = 1;
    maxPlayheads_ = 8;
    merge_ = true;
    channel_ = 0;
    tempo_ = 120.f;
    for (int ch = 0; ch < 16; ++ch) {
        for (int i = 0; i < 128; ++i) { ccValue_[ch][i] = 0; ccInit_[ch][i] = 0; }
        pitchBend_[ch] = 0;
    }
    queueCount_ = 0;
    queueSeq_ = 0;
    outCount_ = 0;
    rng_ = 0x12345678u;
    drums_ = DrumPattern{};
    drums_.numSteps = 16;
    drums_.stepTicks = kPPQ / 4;
    drums_.swing = 0;
    drums_.channel = 9;
    for (int t = 0; t < kDrumTracks; ++t) drums_.tracks[t].level = 127;
    renderedTo_ = 0;
}

bool Engine::inGrid(int q, int r)
{
    const int s = -q - r;
    const int aq = q < 0 ? -q : q, ar = r < 0 ? -r : r, as = s < 0 ? -s : s;
    const int m = aq > ar ? (aq > as ? aq : as) : (ar > as ? ar : as);
    return m <= kCoordLimit;
}

int Engine::findSlot(uint32_t key) const
{
    uint32_t i = hashKey(key);
    for (int n = 0; n < kTableSize; ++n, i = (i + 1) & kTableMask) {
        const uint32_t k = cells_[i].key;
        if (k == key) return (int) i;
        if (k == kEmptyKey) return -1;
    }
    return -1;
}

int Engine::insertSlot(uint32_t key)
{
    const int existing = findSlot(key);
    if (existing >= 0) return existing;
    if (cellCount_ >= kMaxCells) return -1;
    uint32_t i = hashKey(key);
    for (int n = 0; n < kTableSize; ++n, i = (i + 1) & kTableMask) {
        const uint32_t k = cells_[i].key;
        if (k == kEmptyKey || k == kTombKey) {
            cells_[i].key = key;
            ++cellCount_;
            return (int) i;
        }
    }
    return -1;
}

Engine::RunState* Engine::runStateFor(int q, int r)
{
    const uint32_t key = packKey(q, r);
    uint32_t i = hashKey(key);
    for (int n = 0; n < kTableSize; ++n, i = (i + 1) & kTableMask) {
        RunState& rs = runState_[i];
        if (rs.key == key) return &rs;
        if (rs.key == kEmptyKey) {
            rs = RunState{ key, 0, 0, false, 0 };
            return &rs;
        }
    }
    return nullptr;
}

void Engine::clearGrid()
{
    for (int i = 0; i < kTableSize; ++i) cells_[i].key = kEmptyKey;
    cellCount_ = 0;
}

bool Engine::setCell(int q, int r, const Cell& cell)
{
    if (!inGrid(q, r)) return false;
    const int idx = insertSlot(packKey(q, r));
    if (idx < 0) return false;
    Cell c = cell;
    c.exists = true;
    if ((int) c.pitchMode > 3) c.pitchMode = PitchMode::Relative;
    c.staticNote = (uint8_t) clampi(c.staticNote, 0, 127);
    c.root = (uint8_t) clampi(c.root, 0, 127);
    if (c.scale >= kNumScales) c.scale = 0;
    if (c.isStart) c.setsLifetime = false;
    else if (!c.setsLifetime) c.lifetime = 0;
    if (!c.isStart || c.emitEvery < 0) { c.emitEvery = 0; c.emitCount = 0; }
    emittersDirty_ = true;
    if (c.midiChannel > 15) c.midiChannel = 0;
    c.drumMask &= (uint8_t) ((1u << kNumDrums) - 1);
    c.velocity = (uint8_t) clampi(c.velocity, 1, 127);
    c.gatePct = (uint8_t) clampi(c.gatePct, 1, 100);
    if (c.durTicks < 1) c.durTicks = 1;
    if (c.numParams > kMaxParams) c.numParams = kMaxParams;
    cells_[idx].cell = c;
    return true;
}

void Engine::removeCell(int q, int r)
{
    if (!inGrid(q, r)) return;
    const int idx = findSlot(packKey(q, r));
    if (idx >= 0) {
        cells_[idx].key = kTombKey;
        --cellCount_;
        emittersDirty_ = true;
    }
}

Cell* Engine::cellAt(int q, int r)
{
    if (!inGrid(q, r)) return nullptr;
    const int idx = findSlot(packKey(q, r));
    return idx >= 0 ? &cells_[idx].cell : nullptr;
}

const Cell* Engine::cellAt(int q, int r) const
{
    if (!inGrid(q, r)) return nullptr;
    const int idx = findSlot(packKey(q, r));
    return idx >= 0 ? &cells_[idx].cell : nullptr;
}

void Engine::setMaxPlayheads(int n) { maxPlayheads_ = clampi(n, 1, kMaxPlayheads); }

void Engine::setEmit(int q, int r, int32_t everyTicks, int count)
{
    Cell* c = cellAt(q, r);
    if (!c) return;
    const int32_t every = c->isStart && everyTicks > 0 ? (everyTicks < kPPQ / 8 ? kPPQ / 8 : everyTicks) : 0;
    const uint16_t n = (uint16_t) (every ? clampi(count, 0, 9999) : 0);
    if (c->emitEvery != every || c->emitCount != n) { c->emitEvery = every; c->emitCount = n; emittersDirty_ = true; }
}
void Engine::setMerge(bool merge)   { merge_ = merge; }
void Engine::setChannel(int ch)     { channel_ = clampi(ch, 0, 15); }
void Engine::setTempo(float bpm)    { tempo_ = bpm < 10.f ? 10.f : (bpm > 999.f ? 999.f : bpm); }

int32_t Engine::resolveDuration(Playhead& p, const Cell& c)
{
    const float ticksPerMs = tempo_ * (float) kPPQ / 60000.f;
    if (c.durMode == DurMode::Note) {
        p.durMs = (float) c.durTicks / ticksPerMs;
        return c.durTicks;
    }
    float ms = c.durMode == DurMode::Time ? (float) c.durMs : p.durMs + (float) c.durMs;
    ms = ms < (float) kMinDurMs ? (float) kMinDurMs : (ms > (float) kMaxDurMs ? (float) kMaxDurMs : ms);
    p.durMs = ms;
    const int32_t ticks = (int32_t) (ms * ticksPerMs + 0.5f);
    return ticks < 1 ? 1 : ticks;
}

int Engine::activePlayheads() const
{
    int n = 0;
    for (int i = 0; i < kMaxPlayheads; ++i) n += playheads_[i].active ? 1 : 0;
    return n;
}

// ---------------------------------------------------------------------------

uint32_t Engine::nextRandom()
{
    // xorshift32 — deterministic per seed
    uint32_t x = rng_;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    rng_ = x;
    return x;
}

void Engine::start(uint32_t seed)
{
    queueCount_ = 0;
    queueSeq_ = 0;
    outCount_ = 0;
    nextPlayheadId_ = 1;
    rng_ = seed != 0 ? seed : 0x9E3779B9u;
    renderedTo_ = 0;
    for (int i = 0; i < kMaxPlayheads; ++i) playheads_[i] = Playhead{};
    for (int i = 0; i < kTableSize; ++i) runState_[i].key = kEmptyKey;
    for (int ch = 0; ch < 16; ++ch) {
        for (int i = 0; i < 128; ++i) ccValue_[ch][i] = ccInit_[ch][i];
        pitchBend_[ch] = 0;
    }

    // Start cells in a fixed order (by q, then r) so playhead ids and thus
    // playback are deterministic regardless of the table layout.
    int n = 0;
    for (int i = 0; i < kTableSize && n < kMaxCells; ++i) {
        const uint32_t k = cells_[i].key;
        if (k == kEmptyKey || k == kTombKey || !cells_[i].cell.isStart) continue;
        const int q = (int16_t) (k & 0xFFFFu), r = (int16_t) (k >> 16);
        int j = n++;
        while (j > 0 && (startQ_[j - 1] > q || (startQ_[j - 1] == q && startR_[j - 1] > r))) {
            startQ_[j] = startQ_[j - 1];
            startR_[j] = startR_[j - 1];
            --j;
        }
        startQ_[j] = q;
        startR_[j] = r;
    }
    for (int i = 0; i < n; ++i) {
        const int slot = spawn(startQ_[i], startR_[i], 0, nullptr);
        const Cell* c = cellAt(startQ_[i], startR_[i]);
        if (slot >= 0 && c && c->emitEvery > 0) playheads_[slot].emitter = packKey(startQ_[i], startR_[i]);
    }
    started_ = true;
    syncEmitters(true);
}

// The emitters from the cells. Kept by start cell across edits; a new one (or
// one whose interval changed) emits next on its interval's grid from tick 0, a
// fresh start (Play) counts the playhead spawned at tick 0 as its first.
void Engine::syncEmitters(bool fresh)
{
    Emitter old[kMaxEmitters];
    const int oldCount = emitterCount_;
    for (int i = 0; i < oldCount; ++i) old[i] = emitters_[i];
    emitterCount_ = 0;
    for (int i = 0; i < kTableSize && emitterCount_ < kMaxEmitters; ++i) {
        const uint32_t k = cells_[i].key;
        if (k == kEmptyKey || k == kTombKey) continue;
        const Cell& c = cells_[i].cell;
        if (!c.isStart || c.emitEvery <= 0) continue;
        Emitter e{ k, c.emitEvery, c.emitCount, 1, c.emitEvery };
        if (!fresh) {
            const Emitter* was = nullptr;
            for (int j = 0; j < oldCount; ++j) if (old[j].key == k) was = &old[j];
            if (was && was->every == e.every) { e.emitted = was->emitted; e.nextTick = was->nextTick; }
            else {
                e.emitted = was ? was->emitted : 0;
                e.nextTick = ((renderedTo_ + e.every - 1) / e.every) * e.every;   // the next beat of its grid
            }
        }
        emitters_[emitterCount_++] = e;
    }
    // a fixed order (by key) keeps playback deterministic
    for (int i = 1; i < emitterCount_; ++i)
        for (int j = i; j > 0 && emitters_[j - 1].key > emitters_[j].key; --j) {
            const Emitter t = emitters_[j]; emitters_[j] = emitters_[j - 1]; emitters_[j - 1] = t;
        }
    emittersDirty_ = false;
}

int Engine::spawn(int q, int r, int32_t tick, const Playhead* parent)
{
    if (parent) { // forks count against their own family's limit
        int family = 0;
        for (int i = 0; i < kMaxPlayheads; ++i)
            family += (playheads_[i].active && playheads_[i].lineage == parent->lineage) ? 1 : 0;
        if (family >= maxPlayheads_) return -1;
    }
    for (int i = 0; i < kMaxPlayheads; ++i) {
        if (!playheads_[i].active) {
            Playhead& p = playheads_[i];
            p.active = true;
            p.ending = false;
            p.id = nextPlayheadId_++;
            p.q = q;
            p.r = r;
            p.nextTick = tick;
            p.fresh = parent == nullptr;
            p.pitch = parent ? parent->pitch : PitchState{ 60, 0, 0, 0 };
            p.lineage = parent ? parent->lineage : p.id;
            p.steps = parent ? parent->steps : 0;
            p.lifetime = parent ? parent->lifetime : 0;
            p.channel = parent ? parent->channel : channel_;
            p.heldNote = -1; // a forked copy never owns its parent's sounding note
            p.velocity = parent ? parent->velocity : kDefaultVelocity;
            p.durMs = parent ? parent->durMs : 480.f * 60000.f / (tempo_ * (float) kPPQ); // an eighth
            p.emitter = parent ? parent->emitter : 0;
            if (!parent) {
                const Cell* c = cellAt(q, r);
                p.lifetime = (c && c->isStart) ? c->lifetime : 0;
                if (c && c->isStart) p.channel = c->midiChannel;
            }
            return i;
        }
    }
    return -1;
}

void Engine::enqueue(int32_t tick, int prio, int32_t kind, int32_t a, int32_t b, int32_t c,
                     int32_t d, int32_t lineage, int32_t e, int32_t f)
{
    if (queueCount_ >= kQueueSize) return; // full: drop (should not happen in practice)
    const uint32_t seq = queueSeq_++;
    int pos = queueCount_;
    while (pos > 0) {
        const Queued& prev = queue_[pos - 1];
        if (queuedLess(prev.ev.tick, prev.prio, prev.seq, tick, prio, seq)) break;
        queue_[pos] = queue_[pos - 1];
        --pos;
    }
    Queued& qd = queue_[pos];
    qd.ev.tick = tick;
    qd.ev.kind = kind;
    qd.ev.a = a;
    qd.ev.b = b;
    qd.ev.c = c;
    qd.ev.d = d;
    qd.ev.e = e;
    qd.ev.f = f;
    qd.prio = prio;
    qd.seq = seq;
    qd.lineage = lineage;
    ++queueCount_;
}

void Engine::pushMidiParam(const Param& prm, int32_t tick, int value, int32_t lineage, int ch)
{
    if (prm.type == ParamType::PitchBend) {
        const int v = clampi(value, -8192, 8191) + 8192;
        enqueue(tick, kPrioParam, kEventMidi, 0xE0 | ch, v & 0x7F, (v >> 7) & 0x7F, 0, lineage);
    } else {
        enqueue(tick, kPrioParam, kEventMidi, 0xB0 | ch, prm.cc & 0x7F, clampi(value, 0, 127), 0, lineage);
    }
}

void Engine::emitParam(const Param& prm, int32_t tick, int32_t dur, int32_t lineage, int ch)
{
    const bool isBend = prm.type == ParamType::PitchBend;
    int& current = isBend ? pitchBend_[ch] : ccValue_[ch][prm.cc & 0x7F];
    const int wanted = prm.relative ? current + prm.value : prm.value;
    const int target = isBend ? clampi(wanted, -8192, 8191) : clampi(wanted, 0, 127);

    if (!prm.ramp || dur < 2 * kRampStepTicks) {
        pushMidiParam(prm, tick, target, lineage, ch);
        current = target;
        return;
    }

    // Ramp from the current value to the target over the cell's duration,
    // reaching the target on the last step.
    const int from = current;
    const int steps = dur / kRampStepTicks;
    int last = from;
    for (int i = 0; i < steps; ++i) {
        const int v = from + (int) ((int64_t) (target - from) * (i + 1) / steps);
        if (v == last && i != steps - 1) continue;
        pushMidiParam(prm, tick + (int32_t) ((int64_t) dur * i / steps), v, lineage, ch);
        last = v;
    }
    current = target;
}

int Engine::validExits(const Cell& c, int q, int r, int* dirsOut) const
{
    int n = 0;
    for (int d = 0; d < 6; ++d) {
        if (!(c.exitMask & (1u << d))) continue;
        if (cellAt(q + kDirQ[d], r + kDirR[d])) dirsOut[n++] = d;
    }
    return n;
}

int Engine::resolvePitch(Playhead& p, const Cell& c)
{
    PitchState& ps = p.pitch;

    // The start cell defines the key, but only for a playhead that starts here.
    if (p.fresh && c.isStart) {
        ps.root = c.root;
        ps.scale = c.scale;
        ps.degree = 0;
        ps.offset = 0;
    }
    p.fresh = false;

    // Explicit key change: new root pitch class + scale, keeping the current
    // pitch as the reference so steps continue from where the melody is.
    if (c.setsScale) {
        const int current = noteFromDegree(ps);
        const int pc = c.root % 12;
        ps.root = current - (((current - pc) % 12) + 12) % 12; // root at or below current
        ps.scale = c.scale;
        ps.offset = 0;
        ps.degree = degreeForNote(ps, current);
        ps.offset = current - noteFromDegree(ps);
    }

    switch (c.pitchMode) {
        case PitchMode::Rest:
        case PitchMode::Hold:
            return -1;
        case PitchMode::Static:
            // A note outside the scale is kept as degree (the scale note below)
            // plus an offset, so a step of 0 repeats it exactly.
            ps.offset = 0;
            ps.degree = degreeForNote(ps, c.staticNote);
            ps.offset = c.staticNote - noteFromDegree(ps);
            return c.staticNote;
        case PitchMode::Relative:
        default: {
            // From a note between scale notes, +1 goes to the scale note above
            // and -1 to the one below; 0 keeps the note as it is.
            if (ps.offset && c.step != 0) {
                ps.degree += c.step < 0 ? c.step + 1 : c.step;
                ps.offset = 0;
            } else {
                ps.degree += c.step;
            }
            // Keep within MIDI range by folding octaves (also stops endless drift).
            const int len = kScales[ps.scale].len;
            int note = noteFromDegree(ps);
            while (note > 127) { ps.degree -= len; note -= 12; }
            while (note < 0) { ps.degree += len; note += 12; }
            return note;
        }
    }
}

// Ends every playhead of a family at `tick` and stops everything it started:
// sounding notes get their note-off at `tick`, and its not-yet-emitted note-ons,
// enter events and parameter ramps from `tick` on are dropped.
void Engine::killLineage(int32_t lineage, int32_t tick)
{
    Event offs[kMaxPlayheads * 4];
    int numOffs = 0;
    int w = 0;
    for (int i = 0; i < queueCount_; ++i) {
        const Queued& qd = queue_[i];
        bool keep = true;
        if (qd.lineage == lineage && qd.ev.tick >= tick) {
            const bool isOff = qd.ev.kind == kEventMidi && (qd.ev.a & 0xF0) == 0x80;
            if (isOff && qd.ev.tick == tick) keep = true;     // already ends now
            else if (isOff) {                                  // move to now
                if (numOffs < kMaxPlayheads * 4) offs[numOffs++] = qd.ev;
                keep = false;
            } else keep = false;                               // note-on / enter / param
        }
        if (keep) queue_[w++] = queue_[i];
    }
    queueCount_ = w;
    for (int i = 0; i < numOffs; ++i)
        enqueue(tick, kPrioNoteOff, kEventMidi, offs[i].a, offs[i].b, 0, 0, lineage);

    for (int i = 0; i < kMaxPlayheads; ++i) {
        Playhead& ph = playheads_[i];
        if (ph.active && ph.lineage == lineage) {
            releaseHeld(ph, tick);
            enqueue(tick, kPrioEnd, kEventEnd, ph.id, 0, 0);
            ph.active = false;
        }
    }
}

void Engine::releaseHeld(Playhead& p, int32_t tick)
{
    if (p.heldNote < 0) return;
    enqueue(tick, kPrioNoteOff, kEventMidi, 0x80 | p.channel, p.heldNote, 0, 0, p.lineage);
    p.heldNote = -1;
}

// Note-on/off for the cell just entered. Called once the next cell is known,
// because a note followed by a hold cell must not get its note-off yet.
void Engine::setCCInit(int channel, int cc, int value)
{
    if (channel < 0 || channel > 15 || cc < 0 || cc > 127) return;
    ccInit_[channel][cc] = (uint8_t) clampi(value, 0, 127);
}

void Engine::scheduleNotes(Playhead& p, const Cell& c, int note, int32_t t, int32_t dur, bool nextIsHold, int cq, int cr)
{
    int32_t gate = (int32_t) ((int64_t) dur * c.gatePct / 100);
    if (gate < 1) gate = 1;
    if (p.channel == kDrumChannel) { // drum cell: hit its drums, no pitch, no holds
        releaseHeld(p, t);
        if (c.drumMask == 0) return;
        p.velocity = c.velRelative ? clampi(p.velocity + c.velStep, 1, 127) : c.velocity;
        for (int i = 0; i < kNumDrums; ++i) {
            if (!(c.drumMask & (1u << i))) continue;
            enqueue(t, kPrioNoteOn, kEventMidi, 0x90 | kDrumChannel, kDrumNotes[i], p.velocity, 0, p.lineage);
            enqueue(t + gate, kPrioNoteOff, kEventMidi, 0x80 | kDrumChannel, kDrumNotes[i], 0, 0, p.lineage);
        }
        return;
    }
    if (note >= 0) {
        releaseHeld(p, t);
        p.velocity = c.velRelative ? clampi(p.velocity + c.velStep, 1, 127) : c.velocity;
        enqueue(t, kPrioNoteOn, kEventMidi, 0x90 | p.channel, note, p.velocity, 1, p.lineage, cq, cr);
        if (nextIsHold) p.heldNote = note;
        else enqueue(t + gate, kPrioNoteOff, kEventMidi, 0x80 | p.channel, note, 0, 0, p.lineage);
    } else if (c.pitchMode == PitchMode::Hold) {
        if (p.heldNote >= 0 && !nextIsHold) {
            enqueue(t + gate, kPrioNoteOff, kEventMidi, 0x80 | p.channel, p.heldNote, 0, 0, p.lineage);
            p.heldNote = -1;
        }
    } else {
        releaseHeld(p, t); // a rest ends a held note
    }
}

void Engine::advance(Playhead& p)
{
    const int32_t t = p.nextTick;

    // Lifetime: a family that has used up its steps stops as a whole.
    if (p.lifetime > 0 && p.steps >= p.lifetime && !p.ending) {
        killLineage(p.lineage, t);
        return;
    }

    if (p.ending) {
        releaseHeld(p, t);
        enqueue(t, kPrioEnd, kEventEnd, p.id, 0, 0);
        p.active = false;
        return;
    }

    const Cell* c = cellAt(p.q, p.r);
    if (!c) { // cell was deleted while the playhead was heading there
        releaseHeld(p, t);
        enqueue(t, kPrioEnd, kEventEnd, p.id, 0, 0);
        p.active = false;
        return;
    }

    RunState* rs = runStateFor(p.q, p.r); // nullptr only if the state table is full
    const uint16_t chBit = (uint16_t) (1u << (p.channel & 15));
    const bool sameTick = rs && rs->lastEnterValid && rs->lastEnterTick == t;
    if (merge_ && sameTick && (rs->enterMask & chBit)) {
        releaseHeld(p, t);
        enqueue(t, kPrioEnd, kEventEnd, p.id, 0, 0);
        p.active = false;
        return;
    }
    if (rs) {
        rs->enterMask = (uint16_t) ((sameTick ? rs->enterMask : 0) | chBit);
        rs->lastEnterValid = true;
        rs->lastEnterTick = t;
    }

    ++p.steps;

    // A cell that sets a new lifetime for the playhead passing it. The playhead
    // leaves its old family, so it doesn't take the others with it when it runs
    // out (nor go on with them); forks it makes from here follow it.
    if (c->setsLifetime) {
        p.lifetime = c->lifetime > 0 ? p.steps - 1 + c->lifetime : 0;
        p.lineage = nextPlayheadId_++;
    }

    // drum playheads play the cell's drums and leave pitch alone
    int note = -1;
    if (p.channel == kDrumChannel) p.fresh = false;
    else note = resolvePitch(p, *c);
    const int remaining = p.lifetime > 0 ? p.lifetime - p.steps : -1;
    enqueue(t, kPrioEnter, kEventEnter, p.id, p.q, p.r, note, p.lineage, remaining, p.channel);

    const int32_t dur = resolveDuration(p, *c);
    for (int i = 0; i < c->numParams; ++i) emitParam(c->params[i], t, dur, p.lineage, p.channel);

    int dirs[6];
    const int n = validExits(*c, p.q, p.r, dirs);
    p.nextTick = t + dur;

    if (n == 0) {
        scheduleNotes(p, *c, note, t, dur, false, p.q, p.r);
        p.ending = true;
        return;
    }

    int chosen = dirs[0];
    switch (c->exitMode) {
        case ExitMode::Random: {
            uint32_t total = 0;
            for (int i = 0; i < n; ++i) total += c->weights[dirs[i]];
            if (total == 0) {
                chosen = dirs[nextRandom() % (uint32_t) n];
            } else {
                uint32_t pick = nextRandom() % total;
                for (int i = 0; i < n; ++i) {
                    const uint32_t w = c->weights[dirs[i]];
                    if (pick < w) { chosen = dirs[i]; break; }
                    pick -= w;
                }
            }
            break;
        }
        case ExitMode::Cycle: {
            // Build the sequence: the cell's order first, then any other valid exits.
            bool valid[6] = { false, false, false, false, false, false };
            for (int i = 0; i < n; ++i) valid[dirs[i]] = true;
            int seq[6], len = 0;
            bool used[6] = { false, false, false, false, false, false };
            for (int k = 0; k < 6; ++k) {
                const int d = c->cycleOrder[k];
                if (d < 6 && valid[d] && !used[d]) { seq[len++] = d; used[d] = true; }
            }
            for (int d = 0; d < 6; ++d)
                if (valid[d] && !used[d]) { seq[len++] = d; used[d] = true; }
            // Each exit is taken repeats[dir] times in a row.
            uint32_t total = 0;
            for (int i = 0; i < len; ++i) total += c->repeats[seq[i]] ? c->repeats[seq[i]] : 1;
            uint32_t pos = (rs ? rs->cycle : 0) % total;
            for (int i = 0; i < len; ++i) {
                const uint32_t rep = c->repeats[seq[i]] ? c->repeats[seq[i]] : 1;
                if (pos < rep) { chosen = seq[i]; break; }
                pos -= rep;
            }
            if (rs) ++rs->cycle;
            break;
        }
        case ExitMode::Fork: {
            // New playheads wait for this cell's duration, like this one.
            const int q = p.q, r = p.r;
            for (int i = 1; i < n; ++i)
                spawn(q + kDirQ[dirs[i]], r + kDirR[dirs[i]], p.nextTick, &p);
            break;
        }
    }

    p.q += kDirQ[chosen];
    p.r += kDirR[chosen];

    const Cell* next = cellAt(p.q, p.r);
    scheduleNotes(p, *c, note, t, dur, p.channel != kDrumChannel && next && next->pitchMode == PitchMode::Hold,
                  p.q - kDirQ[chosen], p.r - kDirR[chosen]);
}

bool Engine::drumsAudible() const
{
    if (!drums_.enabled) return false;
    const int n = clampi(drums_.numSteps, 1, kDrumMaxSteps);
    for (int t = 0; t < kDrumTracks; ++t) {
        const DrumTrack& tr = drums_.tracks[t];
        if (tr.mute || tr.level == 0) continue;
        for (int s = 0; s < n; ++s) if (tr.vel[s]) return true;
    }
    return false;
}

void Engine::renderDrums(int32_t fromTick, int32_t toTick)
{
    const int st = drums_.stepTicks > 0 ? drums_.stepTicks : kPPQ / 4;
    const int n = clampi(drums_.numSteps, 1, kDrumMaxSteps);
    const int delay = st * clampi(drums_.swing, 0, 100) / 200; // max half a step
    const int ch = clampi(drums_.channel, 0, 15);

    int k = floorDiv(fromTick - delay, st);
    if (k < 0) k = 0;
    for (;; ++k) {
        const int32_t base = (int32_t) k * st;
        if (base >= toTick) break;
        const int32_t t = base + ((k & 1) ? delay : 0);
        if (t < fromTick || t >= toTick) continue;
        const int step = k % n;
        for (int i = 0; i < kDrumTracks; ++i) {
            const DrumTrack& tr = drums_.tracks[i];
            if (tr.mute || !tr.vel[step]) continue;
            const int v = clampi(tr.vel[step] * tr.level / 127, 1, 127);
            if (tr.level == 0) continue;
            enqueue(t, kPrioNoteOn, kEventMidi, 0x90 | ch, tr.note & 0x7F, v);
            enqueue(t + kDrumGateTicks, kPrioNoteOff, kEventMidi, 0x80 | ch, tr.note & 0x7F, 0);
        }
    }
}

int Engine::render(int32_t toTick)
{
    outCount_ = 0;

    if (toTick > renderedTo_) {
        if (drums_.enabled) renderDrums(renderedTo_, toTick);
        renderedTo_ = toTick;
    }

    if (started_ && emittersDirty_) syncEmitters(false);

    for (;;) {
        int best = -1;
        for (int i = 0; i < kMaxPlayheads; ++i) {
            const Playhead& p = playheads_[i];
            if (!p.active || p.nextTick >= toTick) continue;
            if (best < 0 || p.nextTick < playheads_[best].nextTick
                || (p.nextTick == playheads_[best].nextTick && p.id < playheads_[best].id))
                best = i;
        }
        // an emitter due before (or with) the next playhead step: a new playhead
        int em = -1;
        for (int i = 0; i < emitterCount_; ++i) {
            const Emitter& e = emitters_[i];
            if (e.nextTick >= toTick || (e.count > 0 && e.emitted >= e.count)) continue;
            if (em < 0 || e.nextTick < emitters_[em].nextTick) em = i;
        }
        if (em >= 0 && (best < 0 || emitters_[em].nextTick <= playheads_[best].nextTick)) {
            Emitter& e = emitters_[em];
            const int q = (int16_t) (e.key & 0xFFFFu), r = (int16_t) (e.key >> 16);
            int alive = 0;
            for (int i = 0; i < kMaxPlayheads; ++i) alive += (playheads_[i].active && playheads_[i].emitter == e.key) ? 1 : 0;
            if (alive < maxPlayheads_ && cellAt(q, r)) {
                const int slot = spawn(q, r, e.nextTick, nullptr);
                if (slot >= 0) { playheads_[slot].emitter = e.key; ++e.emitted; }
            }
            e.nextTick += e.every;
            continue;
        }
        if (best < 0) break;
        advance(playheads_[best]);
    }

    int n = 0;
    while (n < queueCount_ && n < kOutSize && queue_[n].ev.tick < toTick) {
        out_[n] = queue_[n].ev;
        ++n;
    }
    for (int i = n; i < queueCount_; ++i) queue_[i - n] = queue_[i];
    queueCount_ -= n;
    outCount_ = n;
    return n;
}

int Engine::stop(int32_t atTick)
{
    outCount_ = 0;
    for (int i = 0; i < queueCount_ && outCount_ < kOutSize; ++i) {
        Event e = queue_[i].ev;
        if (e.kind == kEventMidi && (e.a & 0xF0) == 0x80) {
            e.tick = atTick;
            out_[outCount_++] = e;
        }
    }
    for (int i = 0; i < kMaxPlayheads && outCount_ < kOutSize; ++i) {
        Playhead& ph = playheads_[i];
        if (ph.active && ph.heldNote >= 0 && outCount_ < kOutSize) {
            out_[outCount_++] = Event{ atTick, kEventMidi, 0x80 | ph.channel, ph.heldNote, 0, 0, 0, 0 };
            ph.heldNote = -1;
        }
        if (playheads_[i].active) {
            out_[outCount_++] = Event{ atTick, kEventEnd, playheads_[i].id, 0, 0, 0, 0, 0 };
            playheads_[i].active = false;
        }
    }
    queueCount_ = 0;
    return outCount_;
}

} // namespace hexseq
