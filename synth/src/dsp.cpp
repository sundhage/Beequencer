// Beequencer sound engine. See hexseq/dsp.h for the overview.
#include "hexseq/dsp.h"

namespace hexdsp {

namespace {

constexpr int kCtrl = 16; // control rate: filter coefficients, LFO, glide every 16 samples

inline float midiToFreq(float note) { return 440.f * exp2_((note - 69.f) / 12.f); }

// Web Audio OscillatorNode shapes from a phase 0..1 (naive; LFO and drums)
inline float shapeNaive(int shape, float ph)
{
    switch (shape) {
        case L_TRIANGLE: return ph < 0.25f ? 4.f * ph : ph < 0.75f ? 2.f - 4.f * ph : 4.f * ph - 4.f;
        case L_SQUARE: return ph < 0.5f ? 1.f : -1.f;
        case L_SAW: return ph < 0.5f ? 2.f * ph : 2.f * ph - 2.f;
        default: return sin_(kTwoPi * ph);
    }
}

// PolyBLEP correction around a discontinuity at phase 0
inline float blep(float t, float dt)
{
    if (t < dt) { t /= dt; return t + t - t * t - 1.f; }
    if (t > 1.f - dt) { t = (t - 1.f) / dt; return t * t + t + t + 1.f; }
    return 0.f;
}

// Band-limited audio oscillator (saw/square with PolyBLEP, triangle and sine)
inline float osc(int wave, float ph, float dt)
{
    switch (wave) {
        case W_SQUARE: {
            float ph2 = ph + 0.5f; if (ph2 >= 1.f) ph2 -= 1.f;
            return (ph < 0.5f ? 1.f : -1.f) + blep(ph, dt) - blep(ph2, dt);
        }
        case W_TRIANGLE: return ph < 0.25f ? 4.f * ph : ph < 0.75f ? 2.f - 4.f * ph : 4.f * ph - 4.f;
        case W_SINE: return sin_(kTwoPi * ph);
        default: {
            float ph2 = ph + 0.5f; if (ph2 >= 1.f) ph2 -= 1.f; // saw starting at 0, rising
            return 2.f * ph2 - 1.f - blep(ph2, dt);
        }
    }
}

inline float wrap1(float ph) { return ph >= 1.f ? ph - floor_(ph) : ph; }

// equal-power pan of a mono signal (StereoPannerNode)
inline void panGains(float pan, float& gl, float& gr)
{
    const float x = (clamp_(pan, -1.f, 1.f) + 1.f) * 0.5f;
    gl = cos_(x * kPi * 0.5f);
    gr = sin_(x * kPi * 0.5f);
}

inline float stepBlock(Smooth& s, int n)
{
    if (s.coef <= 0.f) { s.v = s.target; return s.v; }
    const float c = exp2_(log2_(s.coef) * (float) n);
    s.v = s.target + (s.v - s.target) * c;
    return s.v;
}

inline void setTau(Smooth& s, float tau, float sr) { s.coef = tauCoef(tau, sr); }

// GM note -> drum (web/js/drums.js NOTE_MAP; anything else is perc)
int drumForNote(int note)
{
    switch (note) {
        case 35: case 36: return D_KICK;
        case 38: case 40: return D_SNARE;
        case 39: return D_CLAP;
        case 42: case 44: return D_CHH;
        case 46: return D_OHH;
        case 49: case 57: case 51: case 52: case 55: case 59: return D_CRASH;
        default: return D_PERC;
    }
}

} // namespace

// ---------------------------------------------------------------------------
// Automation

float Automation::next(float t, float sr)
{
    while (i < n) {
        const Ev& e = ev[i];
        if (e.kind == LIN || e.kind == EXP) {
            if (t >= e.t) { val = e.v; tracking = false; rampFrom = val; rampT0 = e.t; ++i; continue; }
            const float span = e.t - rampT0;
            const float x = span > 0.f ? (t - rampT0) / span : 1.f;
            if (e.kind == LIN) val = rampFrom + (e.v - rampFrom) * x;
            else val = (rampFrom > 0.f && e.v > 0.f) ? rampFrom * pow_(e.v / rampFrom, x) : e.v;
            return val;
        }
        if (e.t > t) break;
        if (e.kind == SET) { val = e.v; tracking = false; }
        else { target = e.v; coef = tauCoef(e.tau, sr); tracking = true; }
        rampFrom = val; rampT0 = e.t;
        ++i;
    }
    if (tracking) val = target + (val - target) * coef;
    return val;
}

// ---------------------------------------------------------------------------
// Biquad (Web Audio formulas)

void Biquad::setup(int type, float freq, float q, float gainDb, float sr)
{
    freq = clamp_(freq, 10.f, sr * 0.45f);
    const float w0 = kTwoPi * freq / sr, cw = cos_(w0), sw = sin_(w0);
    float B0, B1, B2, A0, A1, A2;
    switch (type) {
        case LP: case HP: {
            const float alpha = sw / (2.f * dbToGain(q));       // Q in dB
            A0 = 1 + alpha; A1 = -2 * cw; A2 = 1 - alpha;
            if (type == LP) { B1 = 1 - cw; B0 = B1 * 0.5f; B2 = B0; }
            else { B1 = -(1 + cw); B0 = (1 + cw) * 0.5f; B2 = B0; }
            break;
        }
        case BP: {
            const float alpha = sw / (2.f * max_(q, 1e-4f));
            B0 = alpha; B1 = 0; B2 = -alpha; A0 = 1 + alpha; A1 = -2 * cw; A2 = 1 - alpha;
            break;
        }
        default: { // peaking
            const float A = exp2_(gainDb * 0.0830482024f); // 10^(g/40)
            const float alpha = sw / (2.f * max_(q, 1e-4f));
            B0 = 1 + alpha * A; B1 = -2 * cw; B2 = 1 - alpha * A;
            A0 = 1 + alpha / A; A1 = -2 * cw; A2 = 1 - alpha / A;
            break;
        }
    }
    const float inv = 1.f / A0;
    b0 = B0 * inv; b1 = B1 * inv; b2 = B2 * inv; a1 = A1 * inv; a2 = A2 * inv;
    z1 = z2 = 0;
}

// ---------------------------------------------------------------------------
// Synth

static const float kSynthDefaults[P_COUNT] = {
    W_SAW, W_SAW, 0, 7, 0.5f, 1, 0, 0,
    F_LOWPASS, 1800, 5, 3, 0, 0.7f,
    0.004f, 0.25f, 0, 0.3f,
    0.004f, 0.25f, 0.55f, 0.3f, 1,
    L_SINE, 5.5f, 60, 0, 0, 0,
    0, 0, 2,
    1, 0, 0, 0, 16,
};

void Synth::init(float sampleRate, uint32_t seed)
{
    sr = sampleRate;
    for (int i = 0; i < P_COUNT; ++i) p[i] = kSynthDefaults[i];
    for (int i = 0; i < kVoicePool; ++i) { voices[i] = Voice{}; voices[i].noise.s = seed * 7919u + (uint32_t) i * 104729u + 1u; }
    ageCounter = 0; lastFreq = 0; lfoPhase = 0;
    modValue = 0; cc7 = 100; bendRaw = 0; sustainDown = false;
    setTau(level, 0.02f, sr); setTau(pan, 0.02f, sr); setTau(revSend, 0.02f, sr); setTau(delSend, 0.02f, sr);
    setTau(lfoPitchDepth, 0.015f, sr); setTau(brightness, 0.01f, sr);
    setTau(trem, 0.02f, sr); setTau(lfoFilt, 0.02f, sr);
    for (int i = 0; i < P_COUNT; ++i) setParam(i, p[i]);
    brightness.set(0);
    level.set(level.target); pan.set(pan.target); revSend.set(revSend.target); delSend.set(delSend.target);
    lfoPitchDepth.set(lfoPitchDepth.target); trem.set(trem.target); lfoFilt.set(lfoFilt.target);
}

void Synth::applyLevel()
{
    const float x = (float) cc7 / 127.f;
    const float driveComp = 1.f / (1.f + p[P_DRIVE] * 1.5f);
    level.to(0.9f * x * x * p[P_LEVEL] * driveComp);
}

void Synth::applyMod()
{
    lfoPitchDepth.to(p[P_LFOPITCH] + ((float) modValue / 127.f) * p[P_VIBDEPTH]);
}

void Synth::setParam(int id, float v)
{
    if (id < 0 || id >= P_COUNT) return;
    p[id] = v;
    switch (id) {
        case P_LEVEL: case P_DRIVE: applyLevel(); break;
        case P_PAN: pan.to(clamp_(v, -1.f, 1.f)); break;
        case P_REVSEND: revSend.to(v); break;
        case P_DELSEND: delSend.to(v); break;
        case P_VIBDEPTH: case P_LFOPITCH: applyMod(); break;
        case P_LFOAMP: trem.to(v * 0.5f); break;
        case P_LFOFILTER: lfoFilt.to(v); break;
        default: break;
    }
}

int Synth::sounding() const
{
    int n = 0;
    for (const Voice& v : voices) if (v.active && !v.released) ++n;
    return n;
}

void Synth::release(Voice& v, bool fast)
{
    if (!v.active || v.released) return;
    v.released = true;
    const float rel = fast ? 0.012f : p[P_RELEASE];
    v.relTime = rel;
    v.relT = 0;
    v.ampStage = 2;
    v.relCoef = tauCoef(rel / 4.f, sr);
    v.fStage = 2;
    v.fCoef = tauCoef(max_(0.005f, (fast ? 0.012f : p[P_FRELEASE]) / 4.f), sr);
}

void Synth::noteOn(int note, int velocity)
{
    for (Voice& v : voices) if (v.active && v.note == note && !v.released) release(v, true);
    // voice limit: the oldest sounding voice fades out quickly
    const int maxV = (int) clamp_(p[P_MAXVOICES], 1.f, (float) (kVoicePool - 4));
    if (sounding() >= maxV) {
        Voice* oldest = nullptr;
        for (Voice& v : voices) if (v.active && !v.released && (!oldest || v.age < oldest->age)) oldest = &v;
        if (oldest) release(*oldest, true);
    }
    // a free slot, else the oldest releasing voice, else the oldest voice
    Voice* slot = nullptr;
    for (Voice& v : voices) if (!v.active) { slot = &v; break; }
    if (!slot) for (Voice& v : voices) if (v.released && (!slot || v.age < slot->age)) slot = &v;
    if (!slot) for (Voice& v : voices) if (!slot || v.age < slot->age) slot = &v;
    Voice& v = *slot;
    const uint32_t noiseState = v.noise.s;
    v = Voice{};
    v.noise.s = noiseState;

    const float vel = (float) velocity / 127.f;
    const float freq = midiToFreq((float) note);
    const bool glide = p[P_GLIDE] > 0.f && lastFreq > 0.f;
    v.glideFrom = glide ? lastFreq / freq : 1.f;
    v.glideTime = glide ? p[P_GLIDE] : 0.f;
    lastFreq = freq;

    // filter with its own envelope
    const float velScale = 1.f - p[P_VELFILT] + p[P_VELFILT] * vel * 1.5f;
    const float keyScale = exp2_(((float) note - 60.f) / 12.f * p[P_KEYTRACK]);
    v.base = clamp_(p[P_CUTOFF] * velScale * keyScale, 40.f, 16000.f);
    v.peak = clamp_(v.base * p[P_ENVAMT], 40.f, 18000.f);
    v.fSus = v.base + (v.peak - v.base) * p[P_FSUSTAIN];
    v.fEnv = v.base;
    v.fa = max_(p[P_FATTACK], 1e-4f);
    v.fd = p[P_FDECAY];
    v.fCoef = tauCoef(max_(1e-4f, v.fd / 3.f), sr);
    v.cutoffAt = max_(1.f, p[P_CUTOFF]);
    v.cutNow = v.cutoffAt;

    // amp envelope
    const float velCurve = 0.02f + 0.22f * pow_(vel, 1.6f);
    v.peakGain = p[P_VELAMP] * velCurve + (1.f - p[P_VELAMP]) * 0.2f;
    v.a = max_(p[P_ATTACK], 1e-4f);
    v.d = p[P_DECAY];
    v.s = p[P_SUSTAIN];
    v.ampCoef = tauCoef(max_(1e-4f, v.d / 3.f), sr);

    v.active = true;
    v.note = note;
    v.freq = freq;
    v.age = ++ageCounter;
}

void Synth::noteOff(int note)
{
    for (Voice& v : voices) {
        if (!v.active || v.note != note || v.released || v.held) continue;
        if (sustainDown) v.held = true;
        else release(v, false);
    }
}

void Synth::controlChange(int cc, int value)
{
    switch (cc) {
        case 1: modValue = value; applyMod(); break;
        case 7: cc7 = value; applyLevel(); break;
        case 74: brightness.to(((float) value - 64.f) / 64.f * 2400.f); break;
        case 64: {
            sustainDown = value >= 64;
            if (!sustainDown) for (Voice& v : voices) if (v.active && v.held && !v.released) release(v, false);
            break;
        }
        case 120: allOff(true); break;
        case 123: for (Voice& v : voices) release(v, false); break;
        default: break;
    }
}

void Synth::pitchBend(int raw) { bendRaw = raw; }

void Synth::allOff(bool fast) { for (Voice& v : voices) release(v, fast); }

void Synth::updateFilter(Voice& v, float detuneCents)
{
    const float fc = clamp_(v.fEnv * exp2_(detuneCents / 1200.f), 10.f, sr * 0.45f);
    const int type = (int) p[P_FTYPE];
    // Web Audio: LP/HP resonance is a peak in dB at the cutoff, BP's Q is plain Q
    const float q = type == F_BANDPASS ? max_(p[P_RES], 0.1f) : dbToGain(p[P_RES]);
    v.g = tan_(kPi * fc / sr);
    v.k = 1.f / max_(q, 0.05f);
    v.a1 = 1.f / (1.f + v.g * (v.g + v.k));
    v.a2 = v.g * v.a1;
    v.a3 = v.g * v.a2;
}

void Synth::render(int n, float* outL, float* outR, float* revL, float* revR, float* delL, float* delR)
{
    const float dt = 1.f / sr;
    const int wave1 = (int) p[P_WAVE], wave2 = (int) p[P_WAVE2], ftype = (int) p[P_FTYPE];
    const float mix = clamp_(p[P_OSCMIX], 0.f, 1.f);
    const float l1 = min_(1.f, 2.f * (1.f - mix)) * p[P_OSCLEVEL];
    const float l2 = min_(1.f, 2.f * mix) * p[P_OSCLEVEL];
    const float lSub = p[P_SUB] * 0.8f, lNoise = p[P_NOISE] * 0.6f;
    const float ratio2 = exp2_(p[P_OSC2SEMI] / 12.f);
    const float det1 = exp2_(-p[P_DETUNE] / 1200.f), det2 = exp2_(p[P_DETUNE] / 1200.f);
    const float bendNorm = bendRaw >= 0 ? (float) bendRaw / 8191.f : (float) bendRaw / 8192.f;
    const float bendCents = bendNorm * p[P_BENDRANGE] * 100.f;
    const float drive = p[P_DRIVE];
    const float driveK = 1.f + drive * 30.f, driveNorm = drive > 0.f ? 1.f / tanh_(driveK) : 1.f;

    for (int start = 0; start < n; start += kCtrl) {
        const int len = min_((float) kCtrl, (float) (n - start));
        // control-rate values
        const float lfo = shapeNaive((int) p[P_LFOSHAPE], lfoPhase);
        lfoPhase = wrap1(lfoPhase + p[P_LFORATE] * (float) len * dt);
        const float pitchDepth = stepBlock(lfoPitchDepth, len);
        const float bright = stepBlock(brightness, len);
        const float cutTarget = max_(1.f, p[P_CUTOFF]);
        const float cutC = exp_(-(float) len / (0.01f * sr)); // 10 ms glide to a new cutoff
        const float lfoF = stepBlock(lfoFilt, len);
        const float tr = stepBlock(trem, len);
        const float tremGain = 1.f - tr + tr * lfo;
        float gl, gr;
        panGains(stepBlock(pan, len), gl, gr);
        const float pitchCents = lfo * pitchDepth + bendCents;
        const float pitchMul = exp2_(pitchCents / 1200.f);

        float mono[kCtrl];
        for (int i = 0; i < len; ++i) mono[i] = 0.f;

        for (Voice& v : voices) {
            if (!v.active) continue;
            float glideMul = 1.f;
            if (v.glideTime > 0.f && v.t < v.glideTime) glideMul = pow_(v.glideFrom, 1.f - v.t / v.glideTime);
            const float f = v.freq * glideMul * pitchMul;
            const float inc1 = f * det1 * dt, inc2 = f * ratio2 * det2 * dt, incSub = f * 0.5f * dt;
            v.cutNow = cutTarget + (v.cutNow - cutTarget) * cutC;
            updateFilter(v, 1200.f * log2_(v.cutNow / v.cutoffAt) + bright + lfoF * lfo);
            const float fAttInc = (v.peak - v.base) * dt / v.fa;
            const float aAttInc = v.peakGain * dt / v.a;
            const float sTarget = v.peakGain * v.s;
            for (int i = 0; i < len; ++i) {
                float s = 0.f;
                if (l1 > 0.f) { s += l1 * osc(wave1, v.ph1, inc1); v.ph1 = wrap1(v.ph1 + inc1); }
                if (l2 > 0.f) { s += l2 * osc(wave2, v.ph2, inc2); v.ph2 = wrap1(v.ph2 + inc2); }
                if (lSub > 0.f) { s += lSub * osc(W_SQUARE, v.phSub, incSub); v.phSub = wrap1(v.phSub + incSub); }
                if (lNoise > 0.f) s += lNoise * v.noise.next();
                // state variable filter (Cytomic / Simper)
                const float v3 = s - v.ic2;
                const float v1 = v.a1 * v.ic1 + v.a2 * v3;
                const float v2 = v.ic2 + v.a2 * v.ic1 + v.a3 * v3;
                v.ic1 = 2.f * v1 - v.ic1;
                v.ic2 = 2.f * v2 - v.ic2;
                float y = ftype == F_HIGHPASS ? s - v.k * v1 - v2 : ftype == F_BANDPASS ? v.k * v1 : v2;
                // envelopes
                if (v.ampStage == 0) {
                    v.amp += aAttInc;
                    if (v.t >= v.a) { v.amp = v.peakGain; v.ampStage = 1; }
                } else if (v.ampStage == 1) {
                    v.amp = sTarget + (v.amp - sTarget) * v.ampCoef;
                } else {
                    v.amp *= v.relCoef;
                    v.relT += dt;
                }
                if (v.fStage == 0) {
                    v.fEnv += fAttInc;
                    if (v.t >= v.fa) { v.fEnv = v.peak; v.fStage = 1; }
                } else if (v.fStage == 1) {
                    v.fEnv = v.fSus + (v.fEnv - v.fSus) * v.fCoef;
                } else {
                    v.fEnv = v.base + (v.fEnv - v.base) * v.fCoef;
                }
                v.t += dt;
                mono[i] += y * v.amp;
            }
            if (v.released && v.relT > v.relTime * 1.5f + 0.05f) v.active = false;
        }

        // drive -> tremolo -> level -> pan -> buses
        for (int i = 0; i < len; ++i) {
            float x = mono[i];
            if (drive > 0.f) x = tanh_(driveK * clamp_(x, -1.f, 1.f)) * driveNorm;
            x *= tremGain * level.step();
            const float L = x * gl, R = x * gr;
            const int j = start + i;
            outL[j] += L; outR[j] += R;
            const float rs = revSend.step(), ds = delSend.step();
            revL[j] += L * rs; revR[j] += R * rs;
            delL[j] += L * ds; delR[j] += R * ds;
        }
    }
}

// ---------------------------------------------------------------------------
// Drum kit (a port of web/js/drums.js: the same layers, filters and envelopes)

static const float kDrumDefaults[kDrums][kDrumParams] = {
    { 1, 0, 1, 0, 0, 0.5f, 0.35f, 0 },   // kick: punch click drive
    { 1, 0, 1, 0, 0, 0.45f, 0.55f, 0 },  // snare: body snappy
    { 1, 0, 1, 0, 0, 11, 0, 0 },         // clap: spread (ms)
    { 1, 0, 1, 0, 0, 0, 0, 0 },          // closed hat
    { 1, 0, 1, 0, 0, 0, 0, 0 },          // open hat
    { 1, 0, 1, 0, 0, 0.2f, 0, 0 },       // perc: click
    { 1, 0, 1, 0, 0, 0, 0, 0 },          // crash
};

void DrumKit::init(float sampleRate)
{
    sr = sampleRate;
    for (int d = 0; d < kDrums; ++d) {
        for (int k = 0; k < kDrumParams; ++k) p[d][k] = kDrumDefaults[d][k];
        setTau(level[d], 0.02f, sr); setTau(pan[d], 0.02f, sr);
        level[d].set(p[d][DS_LEVEL]); pan[d].set(p[d][DS_PAN]);
    }
    for (DrumVoice& v : voices) v = DrumVoice{};
    openHat = -1;
}

void DrumKit::snap() { for (int d = 0; d < kDrums; ++d) { level[d].v = level[d].target; pan[d].v = pan[d].target; } }

void DrumKit::setParam(int drum, int slot, float v)
{
    if (drum < 0 || drum >= kDrums || slot < 0 || slot >= kDrumParams) return;
    p[drum][slot] = v;
    if (slot == DS_LEVEL) level[drum].to(v);
    if (slot == DS_PAN) pan[drum].to(clamp_(v, -1.f, 1.f));
}

DrumVoice& DrumKit::alloc()
{
    for (DrumVoice& v : voices) if (!v.active) return v;
    DrumVoice* oldest = &voices[0];
    for (DrumVoice& v : voices) if (v.t > oldest->t) oldest = &v;
    return *oldest;
}

DrumLayer& DrumKit::addLayer(DrumVoice& v, DrumLayer::Src src, float start, float stop)
{
    DrumLayer& l = v.layer[v.layers++];
    const uint32_t ns = l.noise.s;
    l = DrumLayer{};
    l.noise.s = ns ^ (seed = seed * 1664525u + 1013904223u);
    if (l.noise.s == 0) l.noise.s = 1;
    l.src = src; l.start = start; l.stop = stop;
    l.freq.reset(440.f);
    l.gain.reset(0.f);
    return l;
}

void DrumKit::noiseBurst(DrumVoice& v, float dur, float lvl, int type, float freq, float q, float tau)
{
    if (v.layers >= 3) return;
    DrumLayer& l = addLayer(v, DrumLayer::NOISE, 0.f, dur + 0.3f);
    l.f1.setup(type, freq, q, 0.f, sr);
    l.filters = 1;
    l.gain.add(Automation::SET, 0.f, lvl);
    l.gain.add(Automation::TARGET, 0.f, 0.f, tau);
}

void DrumKit::noteOn(int drum, int velocity)
{
    if (drum < 0 || drum >= kDrums) return;
    const float* q = p[drum];
    const float v = pow_((float) velocity / 127.f, 1.4f);
    const float r = exp2_(q[DS_PITCH] / 12.f), d = q[DS_DECAY], b = exp2_(1.5f * q[DS_TONE]);

    // a new hat chokes a ringing open hat
    if ((drum == D_CHH || drum == D_OHH) && openHat >= 0) {
        DrumVoice& oh = voices[openHat];
        if (oh.active && oh.drum == D_OHH && oh.layers > 0) {
            DrumLayer& l = oh.layer[0];
            l.gain.cutAt(oh.t);
            l.gain.add(Automation::TARGET, oh.t, 0.f, 0.008f);
        }
        openHat = -1;
    }

    DrumVoice& dv = alloc();
    dv = DrumVoice{};
    dv.active = true;
    dv.drum = drum;
    dv.t = 0.f;
    dv.layers = 0;

    switch (drum) {
        case D_KICK: {
            const float base = 48.f * r;
            DrumLayer& l = addLayer(dv, DrumLayer::SINE, 0.f, 0.7f * d + 0.1f);
            l.freq.add(Automation::SET, 0.f, base * (1.f + q[DS_X1] * 4.67f));
            l.freq.add(Automation::EXP, 0.11f * sqrt_(d), base);
            l.freq.add(Automation::EXP, 0.4f * d, base * 0.833f);
            l.gain.add(Automation::SET, 0.f, 0.f);
            l.gain.add(Automation::LIN, 0.002f, v);
            l.gain.add(Automation::TARGET, 0.06f * d, 0.f, 0.11f * d);
            if (q[DS_X3] > 0.f) {
                l.drive = 1.f + q[DS_X3] * 12.f;
                l.driveNorm = 1.f / tanh_(l.drive);
                l.driveComp = 1.f / (1.f + q[DS_X3] * 0.8f);
            }
            if (q[DS_X2] > 0.f) noiseBurst(dv, 0.012f, q[DS_X2] * v, Biquad::HP, 3000.f * b, 0.7f, 0.004f);
            break;
        }
        case D_SNARE: {
            if (q[DS_X1] > 0.f) {
                DrumLayer& l = addLayer(dv, DrumLayer::TRI, 0.f, 0.3f * d + 0.05f);
                l.freq.add(Automation::SET, 0.f, 220.f * r);
                l.freq.add(Automation::EXP, 0.08f, 160.f * r);
                l.gain.add(Automation::SET, 0.f, q[DS_X1] * v);
                l.gain.add(Automation::TARGET, 0.f, 0.f, 0.04f * d);
            }
            if (q[DS_X2] > 0.f) noiseBurst(dv, 0.22f * d, q[DS_X2] * v, Biquad::BP, 2200.f * r * b, 0.8f, 0.05f * d);
            break;
        }
        case D_CLAP: {
            const float gap = q[DS_X1] / 1000.f;
            DrumLayer& l = addLayer(dv, DrumLayer::NOISE, 0.f, 0.5f * d + 3.f * gap + 0.05f);
            l.f1.setup(Biquad::BP, 1300.f * r * b, 1.1f, 0.f, sr);
            l.filters = 1;
            l.gain.add(Automation::SET, 0.f, 0.f);
            for (int i = 0; i < 3; ++i) {
                const float s = (float) i * gap;
                l.gain.add(Automation::SET, s, 0.8f * v);
                l.gain.add(Automation::TARGET, s + 0.001f, 0.1f * v, 0.004f);
            }
            l.gain.add(Automation::SET, 3.f * gap + 0.001f, 0.65f * v);
            l.gain.add(Automation::TARGET, 3.f * gap + 0.002f, 0.f, 0.06f * d);
            break;
        }
        case D_CHH: case D_OHH: {
            const float decay = drum == D_CHH ? 0.045f : 0.38f, lvl = drum == D_CHH ? 0.5f : 0.45f;
            const float dec = decay * d;
            DrumLayer& l = addLayer(dv, DrumLayer::NOISE, 0.f, dec * 4.f + 0.05f);
            l.f1.setup(Biquad::HP, 7000.f * r * b, 1.f, 0.f, sr);
            l.f2.setup(Biquad::PEAK, 10000.f * r * b, 1.f, 6.f, sr);
            l.filters = 2;
            l.gain.add(Automation::SET, 0.f, lvl * v);
            l.gain.add(Automation::TARGET, 0.002f, 0.f, dec / 3.f);
            if (drum == D_OHH) openHat = (int) (&dv - voices);
            break;
        }
        case D_CRASH: {
            DrumLayer& l = addLayer(dv, DrumLayer::NOISE, 0.f, 2.2f * d);
            l.f1.setup(Biquad::HP, 4500.f * r * b, 1.f, 0.f, sr);
            l.f2.setup(Biquad::PEAK, 7500.f * r * b, 1.f, 5.f, sr);
            l.filters = 2;
            l.gain.add(Automation::SET, 0.f, 0.4f * v);
            l.gain.add(Automation::TARGET, 0.01f, 0.f, 0.45f * d);
            break;
        }
        default: { // perc
            DrumLayer& l = addLayer(dv, DrumLayer::TRI, 0.f, 0.15f * d + 0.05f);
            l.freq.add(Automation::SET, 0.f, 820.f * r);
            l.freq.add(Automation::EXP, 0.04f, 560.f * r);
            l.gain.add(Automation::SET, 0.f, 0.45f * v);
            l.gain.add(Automation::TARGET, 0.f, 0.f, 0.018f * d);
            if (q[DS_X1] > 0.f) noiseBurst(dv, 0.02f, q[DS_X1] * v, Biquad::HP, 4000.f * b, 0.7f, 0.02f / 3.f);
            break;
        }
    }
}

void DrumKit::render(int n, float* outL, float* outR)
{
    float bus[kDrums][kMaxBlock];
    bool used[kDrums] = {};
    const float dt = 1.f / sr;
    for (DrumVoice& v : voices) {
        if (!v.active) continue;
        if (!used[v.drum]) { for (int i = 0; i < n; ++i) bus[v.drum][i] = 0.f; used[v.drum] = true; }
        float* out = bus[v.drum];
        bool alive = false;
        for (int li = 0; li < v.layers; ++li) {
            DrumLayer& l = v.layer[li];
            if (l.src == DrumLayer::NONE) continue;
            float t = v.t;
            for (int i = 0; i < n; ++i, t += dt) {
                if (t < l.start) continue;
                if (t >= l.stop) { l.src = DrumLayer::NONE; break; }
                float x;
                if (l.src == DrumLayer::NOISE) x = l.noise.next();
                else {
                    const float f = l.freq.next(t, sr);
                    x = l.src == DrumLayer::SINE ? sin_(kTwoPi * l.phase) : shapeNaive(L_TRIANGLE, l.phase);
                    l.phase = wrap1(l.phase + f * dt);
                }
                if (l.filters > 0) x = l.f1.run(x);
                if (l.filters > 1) x = l.f2.run(x);
                x *= l.gain.next(t, sr);
                if (l.drive > 0.f) x = tanh_(l.drive * clamp_(x, -1.f, 1.f)) * l.driveNorm * l.driveComp;
                out[i] += x;
            }
            if (l.src != DrumLayer::NONE) alive = true;
        }
        v.t += (float) n * dt;
        if (!alive) { v.active = false; if (openHat == (int) (&v - voices)) openHat = -1; }
    }
    for (int d = 0; d < kDrums; ++d) {
        if (!used[d]) { // keep the smoothers moving
            for (int i = 0; i < n; ++i) { level[d].step(); pan[d].step(); }
            continue;
        }
        for (int i = 0; i < n; ++i) {
            const float x = bus[d][i] * level[d].step();
            const float pn = pan[d].step();
            float gl, gr;
            panGains(pn, gl, gr);
            outL[i] += x * gl; outR[i] += x * gr;
        }
    }
}

// ---------------------------------------------------------------------------
// Reverb (Freeverb)

static const int kCombTuning[8] = { 1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617 };
static const int kApTuning[4] = { 556, 441, 341, 225 };
constexpr int kSpread = 23;

void Reverb::init(float sampleRate)
{
    sr = sampleRate;
    const float scale = sr / 44100.f;
    for (int i = 0; i < kCombs; ++i) {
        combL[i].len = (int) min_((float) kMaxComb, (float) kCombTuning[i] * scale + 0.5f);
        combR[i].len = (int) min_((float) kMaxComb, (float) (kCombTuning[i] + kSpread) * scale + 0.5f);
        Comb* cs[2] = { &combL[i], &combR[i] };
        for (Comb* c : cs) { for (int j = 0; j < c->len; ++j) c->buf[j] = 0; c->pos = 0; c->store = 0; }
    }
    for (int i = 0; i < kAllpasses; ++i) {
        apL[i].len = (int) min_((float) kMaxAp, (float) kApTuning[i] * scale + 0.5f);
        apR[i].len = (int) min_((float) kMaxAp, (float) (kApTuning[i] + kSpread) * scale + 0.5f);
        Allpass* as[2] = { &apL[i], &apR[i] };
        for (Allpass* a : as) { for (int j = 0; j < a->len; ++j) a->buf[j] = 0; a->pos = 0; }
    }
    setDamp(6000.f);
    setSize(2.5f);
}

void Reverb::setSize(float seconds)
{
    size = clamp_(seconds, 0.2f, 12.f);
    // feedback per comb for that RT60: g = 10^(-3 * delay / RT60)
    for (int i = 0; i < kCombs; ++i) {
        combL[i].fb = dbToGain(-60.f * ((float) combL[i].len / sr) / size);
        combR[i].fb = dbToGain(-60.f * ((float) combR[i].len / sr) / size);
    }
}

void Reverb::setDamp(float hz)
{
    damp = exp_(-kTwoPi * clamp_(hz, 200.f, sr * 0.45f) / sr);
}

void Reverb::process(int n, const float* inL, const float* inR, float* outL, float* outR)
{
    constexpr float kInGain = 0.0035f, kWet = 3.f; // about as loud as the old convolution reverb
    for (int i = 0; i < n; ++i) {
        const float in = (inL[i] + inR[i]) * kInGain;
        float l = 0.f, r = 0.f;
        for (int c = 0; c < kCombs; ++c) {
            for (int side = 0; side < 2; ++side) {
                Comb& cb = side ? combR[c] : combL[c];
                const float y = cb.buf[cb.pos];
                cb.store = y * (1.f - damp) + cb.store * damp;
                cb.buf[cb.pos] = in + cb.store * cb.fb;
                if (++cb.pos >= cb.len) cb.pos = 0;
                (side ? r : l) += y;
            }
        }
        for (int a = 0; a < kAllpasses; ++a) {
            for (int side = 0; side < 2; ++side) {
                Allpass& ap = side ? apR[a] : apL[a];
                float& x = side ? r : l;
                const float b = ap.buf[ap.pos];
                ap.buf[ap.pos] = x + b * 0.5f;
                if (++ap.pos >= ap.len) ap.pos = 0;
                x = b - x;
            }
        }
        outL[i] = l * kWet;
        outR[i] = r * kWet;
    }
}

// ---------------------------------------------------------------------------
// Delay: two lines feeding each other (ping-pong), tone filter in the loop

void Delay::init(float sampleRate)
{
    sr = sampleRate;
    for (int i = 0; i < kLen; ++i) lineL[i] = lineR[i] = 0.f;
    pos = 0; lpL = 0;
    setTau(time, 0.03f, sr); setTau(feedback, 0.02f, sr); setTau(ret, 0.02f, sr);
    time.set(0.375f); feedback.set(0.35f); ret.set(0.7f);
}

float Delay::read(const float* line, float ds) const
{
    const int len = (int) (sr * 4.f) + 2;
    float rp = (float) pos - ds;
    while (rp < 0.f) rp += (float) len;
    const int i0 = (int) rp;
    const float frac = rp - (float) i0;
    const int i1 = i0 + 1 >= len ? 0 : i0 + 1;
    return line[i0] + (line[i1] - line[i0]) * frac;
}

void Delay::process(int n, const float* inL, const float* inR, float* outL, float* outR)
{
    const int len = (int) (sr * 4.f) + 2;
    const float lpC = 1.f - exp_(-kTwoPi * clamp_(tone, 100.f, sr * 0.45f) / sr);
    // pan -0.8 / +0.8 on a centred signal (StereoPannerNode on stereo input)
    const float nearG = pingPong ? 1.951f : 1.f, farG = pingPong ? 0.309f : 1.f;
    for (int i = 0; i < n; ++i) {
        const float ds = clamp_(time.step(), 0.001f, 3.9f) * sr;
        const float fb = feedback.step(), rt = ret.step();
        const float in = (inL[i] + inR[i]) * 0.5f;
        const float dL = read(lineL, ds), dR = read(lineR, ds);
        lpL += (dL - lpL) * lpC;
        lineL[pos] = in + dR * fb;
        lineR[pos] = lpL * fb;
        if (++pos >= len) pos = 0;
        outL[i] = (dL * nearG + dR * farG) * rt;
        outR[i] = (dL * farG + dR * nearG) * rt;
    }
}

// ---------------------------------------------------------------------------
// Limiter

void Limiter::init(float sampleRate)
{
    sr = sampleRate;
    env = 0;
    attC = tauCoef(0.003f, sr);
    relC = tauCoef(0.15f, sr);
    makeup = dbToGain(3.f); // about what the DynamicsCompressorNode added for these settings
}

void Limiter::process(int n, float* l, float* r)
{
    constexpr float T = -10.f, W = 6.f, R = 12.f;
    for (int i = 0; i < n; ++i) {
        const float lvl = max_(fabs_(l[i]), fabs_(r[i]));
        float gr = 0.f;
        if (lvl > 1e-5f) {
            const float x = gainToDb(lvl);
            const float over = x - T;
            float y;
            if (2.f * over < -W) y = x;
            else if (2.f * fabs_(over) <= W) { const float k = over + W * 0.5f; y = x + (1.f / R - 1.f) * k * k / (2.f * W); }
            else y = T + over / R;
            gr = y - x;
        }
        env = gr < env ? attC * env + (1.f - attC) * gr : relC * env + (1.f - relC) * gr;
        const float g = dbToGain(env) * makeup;
        l[i] *= g; r[i] *= g;
    }
}

// ---------------------------------------------------------------------------
// Rack

void Rack::init(float sampleRate)
{
    sr = clamp_(sampleRate, 8000.f, (float) kMaxSampleRate);
    for (int i = 0; i < kSynths; ++i) synths[i].init(sr, (uint32_t) i + 1u);
    drums.init(sr);
    voice.init(sr);
    reverb.init(sr);
    delay.init(sr);
    limiter.init(sr);
    setTau(revReturn, 0.02f, sr); setTau(master, 0.02f, sr);
    setTau(kitVolume, 0.02f, sr); setTau(kitReverb, 0.02f, sr); setTau(kitDelay, 0.02f, sr);
    limiterOn = true;
    revReturn.set(0.8f); master.set(0.9f); kitVolume.set(0.8f); kitReverb.set(0.08f); kitDelay.set(0.f);
}

void Rack::setSynthParam(int synth, int id, float v)
{
    if (synth >= 0 && synth < kSynths) synths[synth].setParam(id, v);
}

void Rack::setDrumParam(int drum, int slot, float v) { drums.setParam(drum, slot, v); }

void Rack::setRackParam(int id, float v)
{
    switch (id) {
        case R_REVSIZE: reverb.setSize(v); break;
        case R_REVDAMP: reverb.setDamp(v); break;
        case R_REVRETURN: revReturn.to(v); break;
        case R_DELAYTIME: delay.time.to(clamp_(v, 0.001f, 3.9f)); break;
        case R_DELAYFB: delay.feedback.to(min_(0.95f, max_(0.f, v))); break;
        case R_DELAYTONE: delay.tone = v; break;
        case R_DELAYRETURN: delay.ret.to(v); break;
        case R_PINGPONG: delay.pingPong = v >= 0.5f; break;
        case R_MASTER: master.to(v); break;
        case R_KITVOLUME: kitVolume.to(v); break;
        case R_KITREVERB: kitReverb.to(v); break;
        case R_KITDELAY: kitDelay.to(v); break;
        case R_LIMITER: limiterOn = v >= 0.5f; break;
        default: break;
    }
}

void Rack::midi(int status, int d1, int d2)
{
    const int type = status & 0xF0, ch = status & 0x0F;
    if (ch == 9) { // drums: one-shots, note-offs ignored
        if (type == 0x90 && d2 > 0) drums.noteOn(drumForNote(d1), d2);
        return;
    }
    if (ch == 3) { // the singing voice
        switch (type) {
            case 0x90: if (d2 > 0) voice.noteOn(d1, d2); else voice.noteOff(d1); break;
            case 0x80: voice.noteOff(d1); break;
            case 0xB0: voice.controlChange(d1, d2); break;
            case 0xE0: voice.pitchBend(((d2 << 7) | d1) - 8192); break;
            default: break;
        }
        return;
    }
    if (ch >= kSynths) return;
    Synth& s = synths[ch];
    switch (type) {
        case 0x90: if (d2 > 0) s.noteOn(d1, d2); else s.noteOff(d1); break;
        case 0x80: s.noteOff(d1); break;
        case 0xB0: s.controlChange(d1, d2); break;
        case 0xE0: s.pitchBend(((d2 << 7) | d1) - 8192); break;
        default: break;
    }
}

void Synth::snap()
{
    Smooth* all[] = { &level, &pan, &revSend, &delSend, &lfoPitchDepth, &brightness, &trem, &lfoFilt };
    for (Smooth* s : all) s->v = s->target;
}

void Rack::snap()
{
    for (Synth& s : synths) s.snap();
    drums.snap();
    voice.snap();
    Smooth* all[] = { &revReturn, &master, &kitVolume, &kitReverb, &kitDelay, &delay.time, &delay.feedback, &delay.ret };
    for (Smooth* s : all) s->v = s->target;
}

void Rack::allOff() { for (Synth& s : synths) s.allOff(true); voice.allOff(true); }

void Rack::render(int n, float* outL, float* outR)
{
    if (n > kMaxBlock) n = kMaxBlock;
    for (int i = 0; i < n; ++i) busL[i] = busR[i] = revL[i] = revR[i] = delL[i] = delR[i] = kitL[i] = kitR[i] = 0.f;
    for (int s = 0; s < kSynths; ++s) {
        for (int i = 0; i < n; ++i) tmpL[i] = tmpR[i] = 0.f;
        synths[s].render(n, tmpL, tmpR, revL, revR, delL, delR);
        for (int i = 0; i < n; ++i) {
            busL[i] += tmpL[i]; busR[i] += tmpR[i];
            src[s][i] = (tmpL[i] + tmpR[i]) * 0.5f;
        }
    }
    voice.render(n, busL, busR, revL, revR, delL, delR, src[4]);
    drums.render(n, kitL, kitR);
    for (int i = 0; i < n; ++i) {
        const float kv = kitVolume.step(), kr = kitReverb.step(), kd = kitDelay.step();
        const float L = kitL[i] * kv, R = kitR[i] * kv;
        src[3][i] = (L + R) * 0.5f;
        busL[i] += L; busR[i] += R;
        revL[i] += L * kr; revR[i] += R * kr;
        delL[i] += L * kd; delR[i] += R * kd;
    }
    reverb.process(n, revL, revR, wetL, wetR);
    for (int i = 0; i < n; ++i) { const float rr = revReturn.step(); busL[i] += wetL[i] * rr; busR[i] += wetR[i] * rr; }
    delay.process(n, delL, delR, wetL, wetR);
    for (int i = 0; i < n; ++i) { busL[i] += wetL[i]; busR[i] += wetR[i]; }
    if (limiterOn) limiter.process(n, busL, busR);
    else { const float g = limiter.makeupGain(); for (int i = 0; i < n; ++i) { busL[i] *= g; busR[i] *= g; } }
    for (int i = 0; i < n; ++i) {
        const float m = master.step();
        outL[i] = busL[i] * m;
        outR[i] = busR[i] * m;
    }
}

} // namespace hexdsp
