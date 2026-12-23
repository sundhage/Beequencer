// Beequencer sound engine: three polyphonic synths (MIDI channels 1-3), a
// synthesized drum kit (channel 10), a shared Freeverb-style reverb, a tempo
// delay and a master limiter. Plain C++17, no allocation, no libc: the same code
// runs natively (tests, a future plugin) and as wasm in an AudioWorklet.
//
// Parameters use the same names, ranges and meanings as the JS side
// (web/js/synth.js, synth-params.js); menus (wave, filter type...) are passed as
// their index. The host resolves CC mappings and drum CCs to parameter changes,
// so this engine only sees notes, the built-in CCs and parameter values.
#pragma once
#include <stdint.h>
#include "hexseq/dspmath.h"
#include "hexseq/voice.h"

namespace hexdsp {

constexpr int kSynths = 3;
constexpr int kVoicePool = 24;        // per synth: sounding + releasing voices
constexpr int kDrumVoices = 32;
constexpr int kDrums = 7;             // kick snare clap chh ohh perc crash
constexpr int kDrumParams = 8;        // per drum: level pitch decay tone pan + up to 3 extras
constexpr int kMaxBlock = 128;
constexpr int kMaxSampleRate = 96000;
constexpr int kDspVersion = 3;
constexpr int kSources = 5;          // per-source monitor signals: synth 1-3, drums

// Synth parameters, in the order of DEFAULT_PARAMS in web/js/synth.js.
enum SynthParam : int {
    P_WAVE, P_WAVE2, P_OSC2SEMI, P_DETUNE, P_OSCMIX, P_OSCLEVEL, P_SUB, P_NOISE,
    P_FTYPE, P_CUTOFF, P_RES, P_ENVAMT, P_KEYTRACK, P_VELFILT,
    P_FATTACK, P_FDECAY, P_FSUSTAIN, P_FRELEASE,
    P_ATTACK, P_DECAY, P_SUSTAIN, P_RELEASE, P_VELAMP,
    P_LFOSHAPE, P_LFORATE, P_VIBDEPTH, P_LFOPITCH, P_LFOFILTER, P_LFOAMP,
    P_GLIDE, P_DRIVE, P_BENDRANGE,
    P_LEVEL, P_PAN, P_REVSEND, P_DELSEND, P_MAXVOICES,
    P_COUNT
};

// Rack (effects, kit bus, master) parameters
enum RackParam : int {
    R_REVSIZE, R_REVDAMP, R_REVRETURN,
    R_DELAYTIME, R_DELAYFB, R_DELAYTONE, R_DELAYRETURN, R_PINGPONG,
    R_MASTER, R_KITVOLUME, R_KITREVERB, R_KITDELAY,
    R_LIMITER,          // 1 = master limiter on (default), 0 = off (stems: same level, no limiting)
    R_COUNT
};

enum Wave : int { W_SAW, W_SQUARE, W_TRIANGLE, W_SINE };          // WAVES
enum LfoShape : int { L_SINE, L_TRIANGLE, L_SQUARE, L_SAW };      // LFO_SHAPES
enum FilterType : int { F_LOWPASS, F_HIGHPASS, F_BANDPASS };      // FILTER_TYPES
enum DrumId : int { D_KICK, D_SNARE, D_CLAP, D_CHH, D_OHH, D_PERC, D_CRASH };
// drum parameter slots (DRUM_SPECS order)
enum DrumSlot : int { DS_LEVEL, DS_PITCH, DS_DECAY, DS_TONE, DS_PAN, DS_X1, DS_X2, DS_X3 };


// Web Audio style automation for one-shot drum sounds: set, linear and
// exponential ramps, exponential approach (setTargetAtTime), in voice time.
struct Automation {
    enum Kind : uint8_t { SET, LIN, EXP, TARGET };
    struct Ev { float t; float v; float tau; Kind kind; };
    Ev ev[10];
    int n = 0, i = 0;
    float val = 0, target = 0, coef = 0;
    float rampFrom = 0, rampT0 = 0;
    bool tracking = false;
    void reset(float v0) { n = i = 0; val = v0; tracking = false; rampFrom = v0; rampT0 = 0; }
    void add(Kind k, float t, float v, float tau = 0) { if (n < 10) ev[n++] = { t, v, tau, k }; }
    float next(float t, float sr);
    void cutAt(float t) { while (n > i && ev[n - 1].t >= t) --n; }
};

// RBJ biquad with the Web Audio BiquadFilterNode formulas (Q in dB for LP/HP)
struct Biquad {
    float b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1 = 0, z2 = 0;
    void setup(int type, float freq, float q, float gainDb, float sr);
    float run(float x) { const float y = b0 * x + z1; z1 = b1 * x - a1 * y + z2; z2 = b2 * x - a2 * y; return y; }
    enum { LP, HP, BP, PEAK };
};

struct Voice {
    bool active = false, released = false, held = false;
    int note = 0;
    uint32_t age = 0;            // start order (oldest first)
    float t = 0;                 // seconds since note on
    float relT = 0;              // seconds since release
    float relTime = 0;           // release length (for the end of the voice)
    // oscillators
    float ph1 = 0, ph2 = 0, phSub = 0;
    float freq = 440, glideFrom = 1, glideTime = 0;
    Noise noise;
    // amp envelope
    int ampStage = 0;            // 0 attack, 1 decay/sustain, 2 release
    float amp = 0, peakGain = 0, a = 0, d = 0, s = 0, ampCoef = 0, relCoef = 0;
    // filter envelope (Hz)
    int fStage = 0;
    float fEnv = 0, base = 0, peak = 0, fSus = 0, fa = 0, fd = 0, fCoef = 0;
    float cutoffAt = 1;          // cutoff when the note started (later changes bend it)
    float cutNow = 1;            // the cutoff this voice is gliding to (follows the parameter)
    // state variable filter
    float ic1 = 0, ic2 = 0, g = 0, k = 1, a1 = 1, a2 = 0, a3 = 0;
};

class Synth {
public:
    float p[P_COUNT];
    void init(float sr, uint32_t seed);
    void setParam(int id, float v);
    void noteOn(int note, int vel);
    void noteOff(int note);
    void controlChange(int cc, int value);
    void pitchBend(int raw);      // -8192..8191
    void allOff(bool fast);
    // adds mono-in, stereo-out audio to the three buses
    void render(int n, float* outL, float* outR, float* revL, float* revR, float* delL, float* delR);
    int sounding() const;
    void snap();                  // smoothed values jump to their targets
private:
    void release(Voice& v, bool fast);
    void updateFilter(Voice& v, float detuneCents);
    float sr = 48000;
    Voice voices[kVoicePool];
    uint32_t ageCounter = 0;
    float lastFreq = 0;
    float lfoPhase = 0;
    int modValue = 0, cc7 = 100, bendRaw = 0;
    bool sustainDown = false;
    Smooth level, pan, revSend, delSend, lfoPitchDepth, brightness, trem, lfoFilt;
    float res = 5;
    void applyLevel();
    void applyMod();
};

struct DrumLayer {
    enum Src : uint8_t { NONE, SINE, TRI, NOISE };
    Src src = NONE;
    float start = 0, stop = 0;   // voice time
    float phase = 0;
    Automation freq, gain;
    Biquad f1, f2;
    int filters = 0;             // 0..2
    float drive = 0, driveNorm = 1, driveComp = 1;
    Noise noise;
};

struct DrumVoice {
    bool active = false;
    int drum = 0;
    float t = 0;
    DrumLayer layer[3];
    int layers = 0;
};

class DrumKit {
public:
    float p[kDrums][kDrumParams];
    void init(float sr);
    void setParam(int drum, int slot, float v);
    void noteOn(int drum, int vel);
    void render(int n, float* outL, float* outR);  // per-drum level and pan applied
    void snap();
private:
    DrumVoice& alloc();
    DrumLayer& addLayer(DrumVoice& v, DrumLayer::Src src, float start, float stop);
    void noiseBurst(DrumVoice& v, float dur, float level, int type, float freq, float q, float tau);
    float sr = 48000;
    DrumVoice voices[kDrumVoices];
    int openHat = -1;
    uint32_t seed = 1;
    Smooth level[kDrums], pan[kDrums];
};

// Freeverb (Jezar's public-domain design): 8 combs + 4 allpasses per side
class Reverb {
public:
    void init(float sr);
    void setSize(float seconds);   // decay time (RT60)
    void setDamp(float hz);
    void process(int n, const float* inL, const float* inR, float* outL, float* outR);
private:
    static constexpr int kCombs = 8, kAllpasses = 4;
    static constexpr int kMaxComb = 1640 * 2 + 23 * 2 + 8, kMaxAp = 560 * 2 + 23 * 2 + 8; // up to 96 kHz
    struct Comb { float buf[kMaxComb]; int len = 1, pos = 0; float store = 0, fb = 0.8f; };
    struct Allpass { float buf[kMaxAp]; int len = 1, pos = 0; };
    Comb combL[kCombs], combR[kCombs];
    Allpass apL[kAllpasses], apR[kAllpasses];
    float sr = 48000, damp = 0.2f, size = 2.5f;
};

class Delay {
public:
    void init(float sr);
    void process(int n, const float* inL, const float* inR, float* outL, float* outR);
    Smooth time, feedback, ret;
    float tone = 3500;
    bool pingPong = true;
private:
    static constexpr int kLen = kMaxSampleRate * 4 + 4;
    float lineL[kLen], lineR[kLen];
    int pos = 0;
    float sr = 48000, lpL = 0;
    float read(const float* line, float delaySamples) const;
};

// Stereo-linked compressor/limiter like the old DynamicsCompressorNode setup:
// threshold -10 dB, knee 6, ratio 12, attack 3 ms, release 150 ms, with the
// automatic makeup gain that node adds.
class Limiter {
public:
    void init(float sr);
    void process(int n, float* l, float* r);
    float makeupGain() const { return makeup; }
private:
    float sr = 48000, env = 0, attC = 0, relC = 0, makeup = 1;
};

class Rack {
public:
    void init(float sampleRate);
    void setSynthParam(int synth, int id, float v);
    void setRackParam(int id, float v);
    void setDrumParam(int drum, int slot, float v);
    void setVoiceParam(int id, float v) { voice.setParam(id, v); }
    void stageSyllable(const uint8_t* ph, int n) { voice.stagePhonemes(ph, n); }
    void midi(int status, int d1, int d2);
    void allOff();
    void snap();                                      // after loading settings: no glide from the defaults
    void render(int n, float* outL, float* outR);    // n <= kMaxBlock
    int sounding(int synth) const { return synth >= 0 && synth < kSynths ? synths[synth].sounding() : synth == 3 ? voice.sounding() : 0; }  // 3: the voice
    // Each source's own dry signal (mono) from the last render, for visuals:
    // 0-2 synths, 3 drums (after the kit volume, before effects and limiter), 4 voice.
    const float* source(int i) const { return src[i < 0 ? 0 : i >= kSources ? kSources - 1 : i]; }
    Synth synths[kSynths];
    DrumKit drums;
    VoiceSynth voice;              // MIDI channel 4
private:
    Reverb reverb;
    Delay delay;
    Limiter limiter;
    float sr = 48000;
    bool limiterOn = true;
    Smooth revReturn, master, kitVolume, kitReverb, kitDelay;
    float busL[kMaxBlock], busR[kMaxBlock], revL[kMaxBlock], revR[kMaxBlock], delL[kMaxBlock], delR[kMaxBlock];
    float kitL[kMaxBlock], kitR[kMaxBlock], wetL[kMaxBlock], wetR[kMaxBlock];
    float tmpL[kMaxBlock], tmpR[kMaxBlock];
    float src[kSources][kMaxBlock];
};

} // namespace hexdsp
