// Beequencer's singing voice (MIDI channel 4): a formant synthesizer in the
// spirit of Klatt's. A glottal pulse (the buzz, at the note's pitch) runs
// through a cascade of five formant resonators; filtered noise makes fricatives
// (s, sh, f...), short bursts make stops (p, t, k...), a nasal resonance makes
// m, n, ng. Each note sings one syllable: its onset consonants, then the vowel
// for as long as the note is held, then its coda consonants after note-off.
//
// Two continuous character controls:
//   human (0 robot .. 1 human): source (buzzy saw <-> soft glottal pulse),
//     jitter/shimmer, breath, vibrato onset, scoop into notes, how smoothly
//     sounds glide into each other, formant bandwidths.
//   gender (0 male .. 1 female): formant scale, open quotient, breathiness.
#pragma once
#include <stdint.h>
#include "hexseq/dspmath.h"

namespace hexdsp {

// Phonemes (ARPAbet), in the order of PHONEMES in web/js/g2p.js
enum Phoneme : uint8_t {
    PH_SIL,
    PH_AA, PH_AE, PH_AH, PH_AO, PH_AW, PH_AY, PH_EH, PH_ER, PH_EY, PH_IH, PH_IY, PH_OW, PH_OY, PH_UH, PH_UW, PH_AX,
    PH_B, PH_CH, PH_D, PH_DH, PH_F, PH_G, PH_HH, PH_JH, PH_K, PH_L, PH_M, PH_N, PH_NG, PH_P, PH_R, PH_S, PH_SH,
    PH_T, PH_TH, PH_V, PH_W, PH_Y, PH_Z, PH_ZH,
    PH_COUNT
};

enum VoiceParam : int {
    V_HUMAN, V_GENDER, V_BREATH, V_VIBDEPTH, V_VIBRATE, V_CHOIR, V_DETUNE,
    V_ATTACK, V_RELEASE, V_GLIDE, V_CONSONANTS, V_BRIGHT,
    V_LEVEL, V_PAN, V_REVSEND, V_DELSEND,
    V_LEGATO,      // 1: a note-on right as the previous note ends (100% gate) carries on from it
    V_MAXVOICES,
    // consonants (V_CONSONANTS above is the level of the hard ones: p t k s sh f h ch)
    V_SOFTCONS,    // level of the soft (voiced) ones: b d g v z zh dh jh
    V_HARDTRANS,   // strength of the burst of p t k ch
    V_SOFTTRANS,   // strength of the burst of b d g jh
    V_HISS,        // tone of the noise: 0 dark .. 1 bright
    V_CONSLEN,     // consonant length, x0.5 .. x2
    V_COUNT
};

constexpr int kVoiceVoices = 8;
constexpr int kMaxSyllable = 12;   // phonemes per syllable
constexpr int kMaxSegments = 40;   // a syllable expanded into timed segments
constexpr int kChoirMax = 4;

// The sound of one segment: formant targets, sources and how long it lasts.
struct Target {
    float f1, f2, f3, b1, b2, b3;
    float av;      // voicing
    float af;      // frication (noise through its own band)
    float fc, fbw; // frication band
    float ah;      // aspiration (noise through the formants)
    float nasal;   // 0..1
};

struct Segment {
    Target t;
    float dur;     // seconds; < 0: held until note-off (the vowel)
    float glide;   // seconds to reach this target
    float burst;   // > 0: a stop's release starts here, a noise transient of this strength
    float burstTau;// its decay (s)
};

struct Resonator {  // Klatt's two-pole resonator
    float a = 0, b = 0, c = 0, y1 = 0, y2 = 0;
    void set(float f, float bw, float sr);
    float run(float x) { const float y = a * x + b * y1 + c * y2; y2 = y1; y1 = y; return y; }
};

struct BandPass {   // RBJ band-pass, 0 dB peak: for the noise of fricatives
    float b0 = 0, a1 = 0, a2 = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    void set(float f, float bw, float sr);
    float run(float x) { const float y = b0 * (x - x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; }
};

struct SungVoice {
    bool active = false, released = false;
    int note = 0;
    uint32_t age = 0;
    float t = 0, segT = 0, relT = 0;
    float noteT = 0;          // time since this note's note-on (t keeps running through legato notes)
    float relAt = -1;         // t at note-off
    bool legato = false;      // this note carried on from the previous one
    // timeline
    Segment seg[kMaxSegments];
    int nSeg = 0, cur = 0, codaFrom = 0;     // codaFrom: first segment after the vowel
    // current (gliding) parameters
    Target p{}, q{};          // q: halfway between p and the target (S-shaped formant moves)
    float amp = 0, ampTarget = 1;
    // pitch: the note, plus a spring-damped offset in cents (glides, scoops and
    // overshoot between notes), slow drift, and per choir voice: phase, vibrato,
    // cycle-to-cycle jitter and shimmer, and a staggered entry
    float freq = 220;
    float pc = 0, pv = 0, springW = 200, springZ = 1;  // offset (cents), its velocity, the spring
    float drift1 = 0, drift2 = 0, ampWander1 = 0, ampWander2 = 0;
    float ph[kChoirMax] = {}, jitter[kChoirMax] = {};
    float vibPh[kChoirMax] = {}, vibRate[kChoirMax] = {}, vibDepthW[kChoirMax] = {};
    float cycJ[kChoirMax] = {}, cycA[kChoirMax] = {}, enter[kChoirMax] = {};
    float rp[kChoirMax] = {};                         // the source's return phase (a low-pass on the pulse)
    Noise noise;
    // filters
    Resonator r[5], nasalR;
    BandPass fric, air;       // air: the voice's breathy highs above the formants (4-8 kHz)
    float prevFlow[kChoirMax] = {};
    float lp = 0; // spectral tilt
    float hissLp = 0;               // the noise's tone
    float burstEnv = 0, burstCoef = 0;
    int burstSeg = -1;              // the segment whose burst has fired
};

class VoiceSynth {
public:
    float p[V_COUNT];
    void init(float sr);
    void setParam(int id, float v);
    void stagePhonemes(const uint8_t* ph, int n);  // the syllable for the next note-on
    void noteOn(int note, int vel);
    void noteOff(int note);
    void controlChange(int cc, int value);
    void pitchBend(int raw) { bendRaw = raw; }
    void allOff(bool fast);
    void render(int n, float* outL, float* outR, float* revL, float* revR, float* delL, float* delR, float* mono);
    int sounding() const;
    int active() const { int n = 0; for (const SungVoice& v : voices) n += v.active ? 1 : 0; return n; } // incl. releasing
    void snap();
private:
    void buildTimeline(SungVoice& v);
    void release(SungVoice& v, bool fast);
    void legatoOn(SungVoice& v, int note, int vel);
    void setSpring(SungVoice& v, float time, float human);
    float sr = 48000;
    SungVoice voices[kVoiceVoices];
    uint8_t staged[kMaxSyllable];
    int nStaged = 0;
    uint32_t ageCounter = 0;
    float lastFreq = 0, vibPhase = 0;
    int modValue = 0, cc7 = 100, bendRaw = 0;
    Smooth level, pan, revSend, delSend;
    void applyLevel();
};

} // namespace hexdsp
