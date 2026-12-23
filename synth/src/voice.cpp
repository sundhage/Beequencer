// The singing voice. See hexseq/voice.h for the overview.
#include "hexseq/voice.h"

// Tuning of the human voice's timbre, measured against singing spectra (the
// level of 2-4, 4-6 and 6-10 kHz relative to the whole, in held vowels)
constexpr float AIR_G = 0.05f;       // the breathy highs above the formants (pulsed noise, not harmonics)
constexpr float AIR_F = 4800.f;      // ...centred here
// the singer's formant: F4 and F5 cluster just above F3 (human), narrower, so the
// voice rings near 3 kHz the way each vowel shapes it (not as a separate layer)
constexpr float RING_BW = 150.f;     // how much narrower F4 gets
constexpr float RING_BW5 = 0.f;      // ...and F5 (left as is: a tight F5 whistles on high female vowels)
constexpr float RING_GAP = 200.f;    // F4 at least this far above F3
constexpr float RING_GAP5 = 600.f;   // F5 this far above F4
constexpr float TA_SOFT = 0.00014f;  // the pulse's return phase (s): soft notes darker...
constexpr float TA_LOUD = 0.00004f;  // ...loud notes brighter

namespace hexdsp {

namespace {

constexpr int kCtrl = 32;

enum Kind : uint8_t { K_VOWEL, K_DIPH, K_GLIDE, K_NASAL, K_FRIC, K_STOP, K_AFFRIC, K_ASP, K_SIL };

// A phoneme: its kind, formants (male), sources, a second vowel for diphthongs,
// and for stops/affricates the burst band and whether they're voiced.
struct Ph {
    Kind kind;
    float f1, f2, f3;
    float av, af, fc, fbw;
    float dur;           // consonant length (s)
    float g1, g2, g3;    // diphthong end / stop: unused
    bool voiced;
};

// Formant values after Peterson & Barney and Klatt (1980), rounded.
const Ph kPh[PH_COUNT] = {
    /* SIL */ { K_SIL, 500, 1500, 2500, 0, 0, 0, 0, 0.05f, 0, 0, 0, false },
    /* AA  */ { K_VOWEL, 730, 1090, 2440, 1, 0, 0, 0, 0, 0, 0, 0, true },
    /* AE  */ { K_VOWEL, 660, 1720, 2410, 1, 0, 0, 0, 0, 0, 0, 0, true },
    /* AH  */ { K_VOWEL, 620, 1220, 2550, 1, 0, 0, 0, 0, 0, 0, 0, true },
    /* AO  */ { K_VOWEL, 570, 840, 2410, 1, 0, 0, 0, 0, 0, 0, 0, true },
    /* AW  */ { K_DIPH, 730, 1090, 2440, 1, 0, 0, 0, 0, 420, 940, 2350, true },
    /* AY  */ { K_DIPH, 700, 1220, 2600, 1, 0, 0, 0, 0, 330, 2200, 2950, true },
    /* EH  */ { K_VOWEL, 530, 1840, 2480, 1, 0, 0, 0, 0, 0, 0, 0, true },
    /* ER  */ { K_VOWEL, 490, 1350, 1690, 1, 0, 0, 0, 0, 0, 0, 0, true },
    /* EY  */ { K_DIPH, 480, 1720, 2520, 1, 0, 0, 0, 0, 330, 2200, 2960, true },
    /* IH  */ { K_VOWEL, 400, 1920, 2560, 1, 0, 0, 0, 0, 0, 0, 0, true },
    /* IY  */ { K_VOWEL, 310, 2200, 2960, 1, 0, 0, 0, 0, 0, 0, 0, true },
    /* OW  */ { K_DIPH, 540, 1000, 2400, 1, 0, 0, 0, 0, 380, 880, 2300, true },
    /* OY  */ { K_DIPH, 550, 960, 2400, 1, 0, 0, 0, 0, 360, 1820, 2450, true },
    /* UH  */ { K_VOWEL, 450, 1100, 2350, 1, 0, 0, 0, 0, 0, 0, 0, true },
    /* UW  */ { K_VOWEL, 300, 870, 2240, 1, 0, 0, 0, 0, 0, 0, 0, true },
    /* AX  */ { K_VOWEL, 500, 1400, 2300, 1, 0, 0, 0, 0, 0, 0, 0, true },
    /* B   */ { K_STOP, 200, 1100, 2150, 0, 0.45f, 1100, 1600, 0.05f, 0, 0, 0, true },
    /* CH  */ { K_AFFRIC, 350, 1800, 2820, 0, 1, 2900, 1800, 0.09f, 0, 0, 0, false },
    /* D   */ { K_STOP, 200, 1600, 2600, 0, 0.8f, 4200, 2600, 0.05f, 0, 0, 0, true },
    /* DH  */ { K_FRIC, 270, 1290, 2540, 0.6f, 0.25f, 4500, 6000, 0.06f, 0, 0, 0, true },
    /* F   */ { K_FRIC, 340, 1100, 2080, 0, 0.35f, 5200, 6000, 0.1f, 0, 0, 0, false },
    /* G   */ { K_STOP, 200, 1990, 2850, 0, 0.75f, 2100, 1300, 0.05f, 0, 0, 0, true },
    /* HH  */ { K_ASP, 0, 0, 0, 0, 0, 0, 0, 0.07f, 0, 0, 0, false },
    /* JH  */ { K_AFFRIC, 260, 1800, 2820, 0.5f, 0.8f, 2900, 1800, 0.08f, 0, 0, 0, true },
    /* K   */ { K_STOP, 350, 1800, 2900, 0, 0.9f, 2200, 1300, 0.06f, 0, 0, 0, false },
    /* L   */ { K_GLIDE, 310, 1050, 2880, 0.85f, 0, 0, 0, 0.07f, 0, 0, 0, true },
    /* M   */ { K_NASAL, 480, 1270, 2130, 0.75f, 0, 0, 0, 0.08f, 0, 0, 0, true },
    /* N   */ { K_NASAL, 480, 1340, 2470, 0.75f, 0, 0, 0, 0.08f, 0, 0, 0, true },
    /* NG  */ { K_NASAL, 480, 2000, 2900, 0.75f, 0, 0, 0, 0.08f, 0, 0, 0, true },
    /* P   */ { K_STOP, 400, 1100, 2150, 0, 0.5f, 1100, 1600, 0.06f, 0, 0, 0, false },
    /* R   */ { K_GLIDE, 310, 1060, 1380, 0.85f, 0, 0, 0, 0.07f, 0, 0, 0, true },
    /* S   */ { K_FRIC, 320, 1390, 2530, 0, 1, 6000, 2600, 0.1f, 0, 0, 0, false },
    /* SH  */ { K_FRIC, 300, 1840, 2750, 0, 1, 2900, 1800, 0.1f, 0, 0, 0, false },
    /* T   */ { K_STOP, 400, 1600, 2600, 0, 1, 4500, 2600, 0.06f, 0, 0, 0, false },
    /* TH  */ { K_FRIC, 320, 1290, 2540, 0, 0.3f, 4800, 6000, 0.09f, 0, 0, 0, false },
    /* V   */ { K_FRIC, 220, 1100, 2080, 0.65f, 0.25f, 5000, 6000, 0.06f, 0, 0, 0, true },
    /* W   */ { K_GLIDE, 290, 610, 2150, 0.85f, 0, 0, 0, 0.06f, 0, 0, 0, true },
    /* Y   */ { K_GLIDE, 260, 2070, 3020, 0.85f, 0, 0, 0, 0.06f, 0, 0, 0, true },
    /* Z   */ { K_FRIC, 240, 1390, 2530, 0.55f, 0.8f, 6000, 2600, 0.08f, 0, 0, 0, true },
    /* ZH  */ { K_FRIC, 240, 1840, 2750, 0.55f, 0.8f, 2900, 1800, 0.08f, 0, 0, 0, true },
};

inline bool isVowel(int ph) { return ph >= PH_AA && ph <= PH_AX; }

inline Target vowelTarget(float f1, float f2, float f3)
{
    return Target{ f1, f2, f3, 70, 100, 150, 1, 0, 4000, 2000, 0, 0 };
}

inline float wrap1(float ph) { return ph >= 1.f ? ph - floor_(ph) : ph; }

inline float blep(float t, float dt)
{
    if (t < dt) { t /= dt; return t + t - t * t - 1.f; }
    if (t > 1.f - dt) { t = (t - 1.f) / dt; return t * t + t + t + 1.f; }
    return 0.f;
}

} // namespace

void Resonator::set(float f, float bw, float sr)
{
    f = clamp_(f, 40.f, sr * 0.45f);
    const float T = 1.f / sr;
    c = -exp_(-2.f * kPi * bw * T);
    b = 2.f * exp_(-kPi * bw * T) * cos_(2.f * kPi * f * T);
    a = 1.f - b - c;
}

void BandPass::set(float f, float bw, float sr)
{
    f = clamp_(f, 60.f, sr * 0.45f);
    const float w = 2.f * kPi * f / sr, q = clamp_(f / max_(bw, 1.f), 0.3f, 30.f);
    const float alpha = sin_(w) / (2.f * q), a0 = 1.f + alpha;
    b0 = alpha / a0; a1 = -2.f * cos_(w) / a0; a2 = (1.f - alpha) / a0;
}

static const float kVoiceDefaults[V_COUNT] = {
    0.75f, 0.0f, 0.15f, 25, 5.2f, 1, 12,
    0.03f, 0.25f, 0.0f, 1.0f, 0.7f,
    1, 0, 0.15f, 0, 1, 6,
    1.0f, 1.0f, 1.0f, 0.55f, 1.0f,
};

void VoiceSynth::init(float sampleRate)
{
    sr = sampleRate;
    for (int i = 0; i < V_COUNT; ++i) p[i] = kVoiceDefaults[i];
    for (int i = 0; i < kVoiceVoices; ++i) { voices[i] = SungVoice{}; voices[i].noise.s = 0x9E3779B9u * (uint32_t) (i + 7); }
    nStaged = 0; ageCounter = 0; lastFreq = 0; vibPhase = 0; modValue = 0; cc7 = 100; bendRaw = 0;
    level.coef = pan.coef = revSend.coef = delSend.coef = tauCoef(0.02f, sr);
    for (int i = 0; i < V_COUNT; ++i) setParam(i, p[i]);
    snap();
}

void VoiceSynth::snap()
{
    Smooth* all[] = { &level, &pan, &revSend, &delSend };
    for (Smooth* s : all) s->v = s->target;
}

void VoiceSynth::applyLevel()
{
    const float x = (float) cc7 / 127.f;
    level.to(x * x * p[V_LEVEL]);
}

void VoiceSynth::setParam(int id, float v)
{
    if (id < 0 || id >= V_COUNT) return;
    p[id] = v;
    switch (id) {
        case V_LEVEL: applyLevel(); break;
        case V_PAN: pan.to(clamp_(v, -1.f, 1.f)); break;
        case V_REVSEND: revSend.to(v); break;
        case V_DELSEND: delSend.to(v); break;
        default: break;
    }
}

void VoiceSynth::stagePhonemes(const uint8_t* ph, int n)
{
    nStaged = 0;
    for (int i = 0; i < n && nStaged < kMaxSyllable; ++i) if (ph[i] < PH_COUNT && ph[i] != PH_SIL) staged[nStaged++] = ph[i];
}

int VoiceSynth::sounding() const
{
    int n = 0;
    for (const SungVoice& v : voices) if (v.active && !v.released) ++n;
    return n;
}

// The syllable as timed segments: onset consonants, the vowel (held), then,
// after note-off, the diphthong's second half and the coda consonants.
void VoiceSynth::buildTimeline(SungVoice& v)
{
    uint8_t ph[kMaxSyllable];
    int n = nStaged;
    for (int i = 0; i < n; ++i) ph[i] = staged[i];
    if (n == 0) { ph[0] = PH_AH; n = 1; }   // no syllable: "ah"
    int nuc = -1;
    for (int i = 0; i < n; ++i) if (isVowel(ph[i])) { nuc = i; break; }
    // no vowel ("mm", "shh"): the last voiced (or any) sound is held
    if (nuc < 0) { nuc = n - 1; for (int i = n - 1; i >= 0; --i) if (kPh[ph[i]].voiced) { nuc = i; break; } }
    const Ph& V = kPh[ph[nuc]];
    const float hard = clamp_(p[V_CONSONANTS], 0.f, 2.f), soft = clamp_(p[V_SOFTCONS], 0.f, 2.f);
    // the held sound; without a vowel ("shh", "mm") a consonant, at its kind's level
    const Target vow = isVowel(ph[nuc]) ? vowelTarget(V.f1, V.f2, V.f3)
        : Target{ V.f1, V.f2, V.f3, 80, 110, 160, V.av * (V.voiced && V.kind == K_FRIC ? min_(1.f, soft) : 1.f), V.af * hard, V.fc, V.fbw,
                  V.kind == K_ASP ? 0.8f * hard : 0.f, V.kind == K_NASAL ? 1.f : 0.f };
    const float hardTr = clamp_(p[V_HARDTRANS], 0.f, 2.f), softTr = clamp_(p[V_SOFTTRANS], 0.f, 2.f);
    const float len = clamp_(p[V_CONSLEN], 0.5f, 2.f);
    v.nSeg = 0;
    auto add = [&](const Target& t, float dur, float glide, float burst = 0.f, float burstTau = 0.f) {
        if (v.nSeg < kMaxSegments) v.seg[v.nSeg++] = Segment{ t, dur >= 0.f ? dur * len : dur, glide, burst, burstTau };
    };
    // a consonant; `next` is the vowel it leads into or comes out of (for HH and aspiration)
    auto consonant = [&](int id, const Target& next, bool onset, int prev) {
        const Ph& c = kPh[id];
        const float lvl = c.voiced ? soft : hard;              // b d g v z... or p t k s f...
        Target t{ c.f1, c.f2, c.f3, 90, 120, 180, c.av, c.af * lvl, c.fc, c.fbw, 0, 0 };
        switch (c.kind) {
            case K_ASP: { Target h = next; h.av = 0; h.ah = 0.8f * hard; add(h, c.dur, 0.012f); break; }
            case K_GLIDE: add(t, c.dur, 0.035f); break;
            case K_NASAL: t.nasal = 1; add(t, c.dur, 0.02f); break;
            case K_FRIC:
                // the hiss of every fricative follows the hard consonants; in the voiced
                // ones (z v zh dh) the hum follows the soft ones
                t.af = c.af * hard;
                if (c.voiced) t.av = min_(1.f, c.av * (0.6f + 0.5f * soft));
                add(t, c.dur, 0.02f);
                break;
            case K_STOP:
            case K_AFFRIC: {
                Target closure = t; closure.af = 0; closure.ah = 0;
                closure.av = c.voiced ? 0.3f * soft : 0.f;     // a voiced stop hums through the closure (the voice bar)
                closure.f1 = 200;
                add(closure, onset ? 0.025f : 0.045f, 0.008f);
                // the release: a short noise transient (decaying, through its band and the
                // formants), with the formants moving from the consonant towards the vowel
                Target rel = t; rel.af = 0; rel.av = c.voiced ? 0.55f * min_(1.f, soft) : 0.f;
                const float tr = (c.voiced ? softTr * 0.75f : hardTr) * c.af * lvl;
                add(rel, 0.015f, 0.004f, tr, c.voiced ? 0.005f : 0.008f);
                if (c.kind == K_AFFRIC) {                      // ch = t + sh, jh = d + zh
                    // its hiss follows the hard consonants, also in the voiced jh (its hum and burst stay soft)
                    Target fr = t; fr.af = 0.9f * hard; fr.av = c.voiced ? 0.5f * min_(1.f, soft) : 0.f;
                    add(fr, c.dur - 0.03f, 0.012f);
                } else if (!c.voiced && onset && prev != PH_S) { // p t k: a breath before the vowel (not after s)
                    Target asp = next; asp.av = 0; asp.ah = 0.6f * hard;
                    add(asp, 0.035f, 0.006f);
                }
                break;
            }
            case K_VOWEL:
            case K_DIPH:                                       // a later vowel ("hel-lo" in one cell): sung briefly
                add(vowelTarget(c.f1, c.f2, c.f3), 0.13f, 0.04f);
                if (c.kind == K_DIPH) add(vowelTarget(c.g1, c.g2, c.g3), 0.1f, 0.07f);
                break;
            case K_SIL: break;
            default: add(t, c.dur, 0.02f); break;
        }
    };
    for (int i = 0; i < nuc; ++i) consonant(ph[i], vow, true, i > 0 ? ph[i - 1] : -1);
    add(vow, -1.f, 0.04f);                       // the held vowel
    v.codaFrom = v.nSeg;
    if (V.kind == K_DIPH) add(vowelTarget(V.g1, V.g2, V.g3), 0.14f, 0.09f);
    for (int i = nuc + 1; i < n; ++i) consonant(ph[i], vow, false, ph[i - 1]);
    Target end = vow; end.av = 0; end.af = 0; end.ah = 0;
    add(end, 0.02f, 0.01f);
    nStaged = 0;                                 // a syllable is sung once
}

void VoiceSynth::noteOn(int note, int vel)
{
    // Legato: a voice released this very moment (100% gate: its note-off and
    // this note-on share a sample) sings on. Its remaining coda consonants come
    // first, then this syllable; formants, filters, phase and level carry on,
    // and the pitch glides over.
    if (p[V_LEGATO] >= 0.5f) {
        SungVoice* prev = nullptr;
        for (SungVoice& v : voices)
            if (v.active && v.released && v.cur < v.nSeg && v.t - v.relAt <= 0.004f && (!prev || v.age > prev->age)) prev = &v;
        if (prev) { legatoOn(*prev, note, vel); return; }
    }
    for (SungVoice& v : voices) if (v.active && v.note == note && !v.released) release(v, true);
    const int maxV = (int) clamp_(p[V_MAXVOICES], 1.f, (float) kVoiceVoices);
    if (sounding() >= maxV) {
        SungVoice* oldest = nullptr;
        for (SungVoice& v : voices) if (v.active && !v.released && (!oldest || v.age < oldest->age)) oldest = &v;
        if (oldest) release(*oldest, true);
    }
    SungVoice* slot = nullptr;
    for (SungVoice& v : voices) if (!v.active) { slot = &v; break; }
    if (!slot) for (SungVoice& v : voices) if (!slot || v.age < slot->age) slot = &v;
    SungVoice& v = *slot;
    const uint32_t ns = v.noise.s;
    v = SungVoice{};
    v.noise.s = ns;
    v.active = true;
    v.note = note;
    v.age = ++ageCounter;
    v.freq = 440.f * exp2_(((float) note - 69.f) / 12.f);
    const float human = clamp_(p[V_HUMAN], 0.f, 1.f);
    // the pitch starts off the note and springs onto it: from the previous note
    // with Glide, else (human) a small scoop from below, with a little overshoot
    const bool glide = p[V_GLIDE] > 0.f && lastFreq > 0.f;
    v.pc = glide ? 1200.f * log2_(lastFreq / v.freq) : -45.f * human;
    v.pv = 0;
    setSpring(v, glide ? p[V_GLIDE] : 0.07f, human);
    lastFreq = v.freq;
    v.ampTarget = pow_((float) vel / 127.f, 1.2f);
    buildTimeline(v);
    v.p = v.seg[0].t;
    v.p.av = 0; v.p.af = 0; v.p.ah = 0;
    v.q = v.p;
    for (int c = 0; c < kChoirMax; ++c) {
        v.ph[c] = (float) c * 0.31f;
        // a choir doesn't move as one: each voice has its own vibrato phase and enters a moment apart
        v.vibPh[c] = human * (0.5f + 0.5f * v.noise.next());
        v.enter[c] = c == 0 ? 0.f : human * (0.008f * (float) c + 0.006f * (1.f + v.noise.next()));
    }
}

// The pitch offset settles in about `time` seconds; a human overshoots a little.
void VoiceSynth::setSpring(SungVoice& v, float time, float human)
{
    v.springZ = 1.f - 0.45f * human;
    v.springW = 4.f / (v.springZ * max_(0.004f, time));
}

void VoiceSynth::legatoOn(SungVoice& v, int note, int vel)
{
    // what is left of the old syllable, without its closing fade
    Segment rest[kMaxSegments];
    int nRest = 0;
    const float restT = v.segT;
    for (int i = v.cur; i < v.nSeg - 1 && nRest < kMaxSegments; ++i) if (v.seg[i].dur >= 0.f) rest[nRest++] = v.seg[i];
    buildTimeline(v);
    const int nNew = v.nSeg;
    const int room = kMaxSegments - nNew;
    const int keep = nRest < room ? nRest : room;
    for (int i = nNew - 1; i >= 0; --i) v.seg[i + keep] = v.seg[i];
    for (int i = 0; i < keep; ++i) v.seg[i] = rest[i];
    v.nSeg = nNew + keep;
    v.codaFrom += keep;
    v.cur = 0;
    v.segT = keep > 0 ? restT : 0.f;
    const float oldFreq = v.freq;
    v.note = note;
    v.age = ++ageCounter;
    v.freq = 440.f * exp2_(((float) note - 69.f) / 12.f);
    // the pitch carries on from where it is (offset and its motion), springing onto the new note
    const float human = clamp_(p[V_HUMAN], 0.f, 1.f);
    v.pc += 1200.f * log2_(oldFreq / v.freq);
    setSpring(v, max_(p[V_GLIDE], 0.03f + 0.08f * human), human);
    lastFreq = v.freq;
    v.ampTarget = pow_((float) vel / 127.f, 1.2f);
    v.released = false;
    v.relAt = -1;
    v.relT = 0;
    v.noteT = 0;
    v.legato = true;
    v.burstSeg = -1;
}

void VoiceSynth::release(SungVoice& v, bool fast)
{
    if (!v.active || v.released) return;
    v.released = true;
    v.relAt = v.t;
    v.relT = 0;
    if (fast) { v.cur = v.nSeg; return; }        // straight to the fade
    // leave the vowel for the coda (if the vowel was reached; otherwise the
    // onset finishes first and the vowel is passed through briefly)
    if (v.cur >= v.codaFrom - 1) { v.cur = v.codaFrom; v.segT = 0; }
}

void VoiceSynth::noteOff(int note)
{
    for (SungVoice& v : voices) if (v.active && v.note == note && !v.released) release(v, false);
}

void VoiceSynth::controlChange(int cc, int value)
{
    switch (cc) {
        case 1: modValue = value; break;
        case 7: cc7 = value; applyLevel(); break;
        case 120: allOff(true); break;
        case 123: for (SungVoice& v : voices) release(v, false); break;
        default: break;
    }
}

void VoiceSynth::allOff(bool fast) { for (SungVoice& v : voices) release(v, fast); }

void VoiceSynth::render(int n, float* outL, float* outR, float* revL, float* revR, float* delL, float* delR, float* mono)
{
    const float dt = 1.f / sr;
    const float human = clamp_(p[V_HUMAN], 0.f, 1.f), robot = 1.f - human;
    const float gender = clamp_(p[V_GENDER], 0.f, 1.f);
    const float fscale = 1.f + 0.18f * gender;                    // female formants sit higher
    const float bwScale = (0.55f + 0.45f * human) * (1.f + 0.15f * gender); // robot: narrow, ringing formants
    const float glideScale = 0.2f + 0.8f * human;                 // robot: sounds snap from one to the next
    const float breath = clamp_(p[V_BREATH] + 0.04f * human + 0.06f * gender, 0.f, 1.f);
    const float oq = 0.5f + 0.15f * gender + 0.12f * p[V_BREATH]; // open quotient of the glottal pulse
    const float tp = oq * 0.66f, tn = oq - tp;
    const int choir = (int) clamp_(p[V_CHOIR] + 0.5f, 1.f, (float) kChoirMax);
    const float det = p[V_DETUNE];
    const float detCents[kChoirMax] = { 0.f, det, -det, det * 0.45f };
    const float choirNorm = 1.f / sqrt_((float) choir);
    const float bendNorm = bendRaw >= 0 ? (float) bendRaw / 8191.f : (float) bendRaw / 8192.f;
    const float bendMul = exp2_(bendNorm * 2.f / 12.f);
    const float tiltC = 1.f - exp_(-kTwoPi * (900.f + 9000.f * clamp_(p[V_BRIGHT], 0.f, 1.f)) / sr);
    const float atk = max_(p[V_ATTACK], 0.002f), relTau = max_(p[V_RELEASE], 0.01f) / 4.f;
    // the noise's tone: a low-pass before the fricative bands (dark tames the "hi-hat" sizzle)
    const float hiss = clamp_(p[V_HISS], 0.f, 1.f);
    const float hissC = 1.f - exp_(-kTwoPi * (1800.f + 12000.f * hiss * hiss) / sr);
    const float hissGain = 1.6f - 0.6f * hiss;

    // slow wanders (drift, vibrato rate and depth, loudness): low-passed noise at ~1.5 Hz
    const float wanderA = 1.f - exp_(-kTwoPi * 1.5f * (float) kCtrl * dt);

    for (int start = 0; start < n; start += kCtrl) {
        const int len = (int) min_((float) kCtrl, (float) (n - start));
        const float blockDt = (float) len * dt;
        float mixBuf[kCtrl];
        for (int i = 0; i < len; ++i) mixBuf[i] = 0.f;

        for (SungVoice& v : voices) {
            if (!v.active) continue;
            // ---- the timeline: move through the segments
            if (v.cur < v.nSeg) {
                const Segment& s = v.seg[v.cur];
                v.segT += blockDt;
                if (s.dur >= 0.f && v.segT >= s.dur) {
                    ++v.cur; v.segT = 0;
                    // a short note: the onset ended after note-off, pass the vowel briefly
                    if (v.released && v.cur == v.codaFrom - 1) { /* the vowel: sung for a moment below */ }
                } else if (s.dur < 0.f && v.released && v.segT > 0.03f) {
                    v.cur = v.codaFrom; v.segT = 0;
                }
            }
            const bool done = v.cur >= v.nSeg;
            // ---- glide the parameters towards the segment's target; noise fades in and
            // out over at least 12 ms (no switched-on hiss, even for the robot)
            if (!done) {
                const Segment& s = v.seg[v.cur];
                const float g = max_(0.001f, s.glide * glideScale);
                const float k = 1.f - exp_(-blockDt / g);
                const float k2 = 1.f - exp_(-blockDt / (g * 0.5f));   // two half-steps: an S-shaped move
                const float kn = 1.f - exp_(-blockDt / max_(0.012f, g));
                float* cur = &v.p.f1; float* mid = &v.q.f1; const float* tgt = &s.t.f1;
                for (int i = 0; i < 12; ++i) {
                    if (i < 6) { mid[i] += (tgt[i] - mid[i]) * k2; cur[i] += (mid[i] - cur[i]) * k2; } // formants, bandwidths
                    else cur[i] += (tgt[i] - cur[i]) * (i == 7 || i == 10 ? kn : k);
                }
                if (s.burst > 0.f && v.burstSeg != v.cur) {     // a stop's release: fire its transient
                    v.burstSeg = v.cur;
                    v.burstEnv = s.burst;
                    v.burstCoef = exp_(-dt / max_(0.001f, s.burstTau));
                }
            }
            // ---- amplitude: attack, hold, fade after the coda
            if (done) { v.relT += blockDt; v.amp *= exp_(-blockDt / relTau); if (v.amp < 1e-4f || v.relT > 3.f) { v.active = false; continue; } }
            // ---- pitch: the spring-damped offset (glides, scoops, overshoot), slow
            // drift, a small fall as a note is let go, bend; vibrato per choir voice
            {
                const float w = v.springW, z = v.springZ;
                v.pv += (-w * w * v.pc - 2.f * z * w * v.pv) * blockDt;
                v.pc += v.pv * blockDt;
                v.drift1 += (v.noise.next() * 250.f * human - v.drift1) * wanderA;
                v.drift2 += (v.drift1 - v.drift2) * wanderA;
                v.ampWander1 += (v.noise.next() * 3.f * human - v.ampWander1) * wanderA;
                v.ampWander2 += (v.ampWander1 - v.ampWander2) * wanderA;
            }
            const float fall = v.released ? -35.f * human * min_(1.f, (v.t - v.relAt) / 0.2f) : 0.f;
            const float cents = v.pc + v.drift2 + fall;
            const float f0n = v.freq * bendMul;                           // the note, for the formant tuning
            const float vibOnset = human > 0.f ? clamp_((v.t - 0.15f * human) / (0.35f * human + 0.001f), 0.f, 1.f) : 1.f;
            const float inTransition = 1.f - min_(1.f, fabs_(v.pc) / 150.f); // no vibrato while moving between notes
            const float vibDepth = (p[V_VIBDEPTH] * (0.35f + 0.65f * human) * vibOnset * inTransition) + (float) modValue / 127.f * 60.f;
            float inc[kChoirMax], cg[kChoirMax];
            for (int c = 0; c < choir; ++c) {
                v.vibRate[c] = clamp_(v.vibRate[c] + v.noise.next() * 0.05f, -1.f, 1.f);
                v.vibDepthW[c] = clamp_(v.vibDepthW[c] + v.noise.next() * 0.04f, -1.f, 1.f);
                v.vibPh[c] = wrap1(v.vibPh[c] + p[V_VIBRATE] * (1.f + 0.08f * human * v.vibRate[c]) * blockDt);
                const float vib = sin_(kTwoPi * v.vibPh[c]) * vibDepth * (1.f + 0.3f * human * v.vibDepthW[c]);
                inc[c] = f0n * exp2_((cents + detCents[c] + vib) / 1200.f) * dt;
                cg[c] = v.legato || v.enter[c] <= 0.f ? 1.f : clamp_((v.noteT - v.enter[c]) / 0.025f, 0.f, 1.f);
            }
            // ---- filters at control rate. F1 rises to stay above a high note (as sopranos
            // tune it), F4-F5 cluster into the singer's ring near 3 kHz, the glottis'
            // leak widens F1 with breath; "air" adds the voice's highs above the formants
            const float bw = bwScale;
            const float f1 = max_(v.p.f1 * fscale, 1.12f * f0n);
            const float f2 = max_(v.p.f2 * fscale, f1 + 250.f);
            const float f3 = max_(v.p.f3 * fscale, f2 + 250.f);
            const float f4 = max_(f3 + RING_GAP, (2900.f + 150.f * human) * fscale);
            v.r[0].set(f1, v.p.b1 * bw * (1.f + 0.6f * breath), sr);
            v.r[1].set(f2, v.p.b2 * bw, sr);
            v.r[2].set(f3, v.p.b3 * bw, sr);
            v.r[3].set(f4, (250.f - RING_BW * human) * bw, sr);
            v.r[4].set(f4 + RING_GAP5, (300.f - RING_BW5 * human) * bw, sr);
            v.fric.set(v.p.fc * (1.f + 0.1f * gender), max_(200.f, v.p.fbw), sr);
            v.nasalR.set(270.f * (1.f + 0.1f * gender), 100.f, sr);
            v.air.set(AIR_F * fscale, 3000.f, sr);
            const float airG = AIR_G * human;

            // ---- effort: louder notes are brighter (a shorter return phase of the pulse)
            const float effort = clamp_(v.ampTarget, 0.f, 1.f);
            const float ta = TA_SOFT - (TA_SOFT - TA_LOUD) * effort;
            const float taC = 1.f - exp_(-dt / ta);
            // ---- dynamics: a held note swells a little and breathes in loudness (human)
            // level: the same loudness at any pitch and character (the pulse and the
            // formants make high notes and the human source ~3.4 dB/octave and ~12 dB
            // louder); kept well below the master limiter, near the synths' level
            const float levelDb = -0.3f - 11.7f * human - 3.4f * log2_(max_(40.f, f0n) / 220.f);
            const float dyn = dbToGain(levelDb) * (1.f + human * (0.12f * (1.f - exp_(-v.noteT / 0.35f)) + v.ampWander2));
            const float onsetBreath = v.legato ? 0.f : human * 0.35f * exp_(-v.noteT / 0.05f);
            const float ampInc = v.ampTarget * dt / atk;
            const float av = v.p.av, af = v.p.af, ah = v.p.ah, nasal = clamp_(v.p.nasal, 0.f, 1.f);

            for (int i = 0; i < len; ++i) {
                // ---- source: a mix of a glottal pulse (human) and a buzzy saw (robot)
                float src = 0.f;
                for (int c = 0; c < choir; ++c) {
                    const float ph = v.ph[c];
                    float flow;
                    if (ph < tp) flow = 0.5f * (1.f - cos_(kPi * ph / tp));
                    else if (ph < oq) flow = cos_(kPi * (ph - tp) / (2.f * tn));
                    else flow = 0.f;
                    const float glot = (flow - v.prevFlow[c]) / (inc[c] * 3.f);   // the flow's slope: the glottal pulse
                    v.prevFlow[c] = flow;
                    v.rp[c] += (glot - v.rp[c]) * taC;                    // the return phase: softer closure, darker
                    float saw = 0.f;
                    if (robot > 0.f) { float s2 = ph + 0.5f; if (s2 >= 1.f) s2 -= 1.f; saw = (2.f * s2 - 1.f - blep(s2, inc[c])) * 0.6f; }
                    src += (v.rp[c] * (1.f + v.cycA[c]) * human * 1.4f + saw * robot) * cg[c];
                    // a new cycle: cycle-to-cycle jitter (period) and shimmer (amplitude)
                    float nph = ph + inc[c] * (1.f + v.cycJ[c]);
                    if (nph >= 1.f) {
                        nph -= floor_(nph);
                        v.cycJ[c] = human * 0.003f * v.noise.next();
                        v.cycA[c] = human * 0.025f * v.noise.next();
                    }
                    v.ph[c] = nph;
                }
                src *= choirNorm;
                v.lp += (src - v.lp) * tiltC;              // brightness
                src = v.lp;
                const float nz = v.noise.next();
                const float be = v.burstEnv; v.burstEnv *= v.burstCoef;
                // voicing + breath, aspiration and part of a burst, through the formant cascade.
                // A human's breath noise pulses with the opening of the vocal folds.
                const float pulse = 1.f + human * (1.4f * v.prevFlow[0] - 0.7f);
                float x = src * av + nz * ((breath * 0.25f * pulse + onsetBreath) * max_(av, 0.3f * (onsetBreath > 0.01f)) + ah * 0.5f + be * 0.35f);
                float y = v.r[0].run(x);
                y = v.r[1].run(y); y = v.r[2].run(y); y = v.r[3].run(y); y = v.r[4].run(y);
                // the highs above the formants: breath noise that pulses with the folds
                // (a real voice's top end is mostly air)
                if (airG > 0.f) y += v.air.run(nz * pulse * av) * airG;
                if (nasal > 0.f) y = y * (1.f - 0.65f * nasal) + v.nasalR.run(src * av) * nasal * 0.9f;
                // frication: toned noise through its own band; in a voiced fricative the
                // noise pulses with the vocal folds (Klatt), so z and v buzz rather than hiss
                v.hissLp += (nz - v.hissLp) * hissC;
                float fz = v.hissLp * hissGain;
                if (av > 0.05f) fz *= 1.f - min_(1.f, av) * 0.6f * (1.f - v.prevFlow[0]);
                y += v.fric.run(fz) * (af * 3.0f + be * 2.2f);
                if (!done) v.amp = min_(v.ampTarget, v.amp + ampInc);
                mixBuf[i] += y * v.amp * dyn;
                v.t += dt;
                v.noteT += dt;
            }
        }
        // level -> pan -> buses
        float gl, gr;
        {
            const float pn = pan.v; const float xx = (clamp_(pn, -1.f, 1.f) + 1.f) * 0.5f;
            gl = cos_(xx * kPi * 0.5f); gr = sin_(xx * kPi * 0.5f);
        }
        for (int i = 0; i < len; ++i) {
            const float x = mixBuf[i] * 0.22f * level.step();
            pan.step();
            const int j = start + i;
            const float L = x * gl, R = x * gr;
            outL[j] += L; outR[j] += R;
            if (mono) mono[j] = x;
            const float rs = revSend.step(), ds = delSend.step();
            revL[j] += L * rs; revR[j] += R * rs;
            delL[j] += L * ds; delR[j] += R * ds;
        }
    }
}

} // namespace hexdsp
