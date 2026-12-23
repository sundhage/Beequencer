// Native tests for the sound engine (synth/src/dsp.cpp).
#include "hexseq/dsp.h"
#include <cmath>
#include <initializer_list>
#include <cstdio>
#include <cstdlib>
#include <chrono>

using namespace hexdsp;

static int g_failures = 0;
#define CHECK(cond) do { if (!(cond)) { ++g_failures; std::printf("  FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); } } while (0)

static Rack g_rack; // large: keep off the stack
constexpr float SR = 48000.f;

struct Stats { double rms = 0, peak = 0; bool finite = true; };

static Stats render(Rack& r, float seconds)
{
    float l[kMaxBlock], rr[kMaxBlock];
    const int total = (int) (seconds * SR);
    double sum = 0; Stats s;
    for (int done = 0; done < total; done += kMaxBlock) {
        const int n = total - done < kMaxBlock ? total - done : kMaxBlock;
        r.render(n, l, rr);
        for (int i = 0; i < n; ++i) {
            if (!std::isfinite(l[i]) || !std::isfinite(rr[i])) s.finite = false;
            sum += l[i] * l[i] + rr[i] * rr[i];
            s.peak = std::fmax(s.peak, std::fmax(std::fabs(l[i]), std::fabs(rr[i])));
        }
    }
    s.rms = std::sqrt(sum / (2.0 * total));
    return s;
}

static void dry(Rack& r)
{
    r.init(SR);
    r.setRackParam(R_REVRETURN, 0); r.setRackParam(R_DELAYRETURN, 0); r.setRackParam(R_KITREVERB, 0);
    r.snap();
}

static void testMath()
{
    std::printf("math helpers match libm\n");
    double worst[6] = {};
    for (int i = -2000; i <= 2000; ++i) {
        const float x = (float) i * 0.01f;
        worst[0] = std::fmax(worst[0], std::fabs(sin_(x) - std::sin(x)));
        worst[1] = std::fmax(worst[1], std::fabs(tanh_(x) - std::tanh(x)));
        if (x > -20 && x < 20) worst[2] = std::fmax(worst[2], std::fabs(exp2_(x) / std::exp2(x) - 1));
        if (x > 0) worst[3] = std::fmax(worst[3], std::fabs(log2_(x) - std::log2(x)));
        if (x > 0 && x < 8) worst[4] = std::fmax(worst[4], std::fabs(pow_(x, 1.6f) / std::pow(x, 1.6) - 1));
        if (std::fabs(x) < 1.5f) worst[5] = std::fmax(worst[5], std::fabs(tan_(x) / std::tan(x) - 1) * (std::fabs(x) > 1e-3));
    }
    std::printf("  sin %.2g tanh %.2g exp2 %.2g log2 %.2g pow %.2g tan %.2g\n", worst[0], worst[1], worst[2], worst[3], worst[4], worst[5]);
    CHECK(worst[0] < 1e-5); CHECK(worst[1] < 1e-5); CHECK(worst[2] < 1e-5);
    CHECK(worst[3] < 1e-5); CHECK(worst[4] < 1e-4); CHECK(worst[5] < 1e-4);
}

static void testNoteAndRelease()
{
    std::printf("a note sounds, then ends after its release\n");
    Rack& r = g_rack; dry(r);
    r.midi(0x90, 60, 100);
    Stats on = render(r, 0.5f);
    CHECK(on.finite); CHECK(on.rms > 0.01); CHECK(on.peak < 1.5);
    CHECK(r.sounding(0) == 1);
    r.midi(0x80, 60, 0);
    render(r, 0.3f * 1.5f + 0.1f);
    CHECK(r.sounding(0) == 0);
    Stats after = render(r, 0.1f);
    CHECK(after.rms < 1e-5);
    std::printf("  rms on %.3f, after %.2g\n", on.rms, after.rms);
}

static void testVoiceLimitAndSustain()
{
    std::printf("voice limit and sustain pedal\n");
    Rack& r = g_rack; dry(r);
    for (int n = 40; n < 60; ++n) r.midi(0x90, n, 90);
    render(r, 0.05f);
    CHECK(r.sounding(0) == 16);
    r.midi(0xB0, 123, 0);
    render(r, 0.6f);
    CHECK(r.sounding(0) == 0);
    r.midi(0xB1, 64, 127);
    r.midi(0x91, 64, 100);
    r.midi(0x81, 64, 0);
    render(r, 0.2f);
    CHECK(r.sounding(1) == 1);       // held by the pedal
    r.midi(0xB1, 64, 0);
    render(r, 0.6f);
    CHECK(r.sounding(1) == 0);
}

static void testEveryWaveAndFilter()
{
    std::printf("every wave, filter type and extreme setting stays finite and bounded\n");
    Rack& r = g_rack;
    std::srand(7);
    for (int trial = 0; trial < 40; ++trial) {
        dry(r);
        Synth& s = r.synths[0];
        const float rnd[][2] = {
            {0,3},{0,3},{-24,24},{0,50},{0,1},{0,1},{0,1},{0,1},{0,2},{40,16000},{0.1f,20},{1,10},{0,1},{0,1},
            {0.001f,0.5f},{0.01f,1},{0,1},{0.01f,1},{0.001f,0.5f},{0.01f,1},{0,1},{0.01f,1},{0,1},
            {0,3},{0.05f,20},{0,200},{0,100},{0,4800},{0,1},{0,1},{0,1},{1,12},{0,1.5f},{-1,1},{0,1},{0,1},{16,16}};
        for (int i = 0; i < P_COUNT; ++i) {
            float v = rnd[i][0] + (rnd[i][1] - rnd[i][0]) * (float) std::rand() / RAND_MAX;
            if (i == P_WAVE || i == P_WAVE2 || i == P_FTYPE || i == P_LFOSHAPE) v = std::floor(v + 0.5f);
            s.setParam(i, v);
        }
        r.setRackParam(R_REVRETURN, 1.5f); r.setRackParam(R_DELAYRETURN, 1.5f); r.setRackParam(R_DELAYFB, 0.9f);
        r.midi(0xB0, 1, 127); r.midi(0xB0, 74, 127); r.midi(0xE0, 0, 127);
        for (int n = 30; n < 100; n += 7) r.midi(0x90, n, 127);
        Stats st = render(r, 0.4f);
        CHECK(st.finite);
        CHECK(st.peak < 4.0);
        if (!st.finite || st.peak >= 4.0) { std::printf("  trial %d peak %.2f\n", trial, st.peak); break; }
    }
}

static void testDrums()
{
    std::printf("every drum sounds and its voice ends; a closed hat chokes the open hat\n");
    Rack& r = g_rack;
    const int notes[7] = { 36, 38, 39, 42, 46, 37, 49 };
    for (int i = 0; i < 7; ++i) {
        dry(r);
        r.midi(0x99, notes[i], 120);
        Stats s = render(r, 0.1f);
        CHECK(s.finite); CHECK(s.rms > 0.003);
        render(r, 3.0f);
        Stats tail = render(r, 0.1f);
        CHECK(tail.rms < 1e-4);
        std::printf("  drum %d rms %.3f peak %.3f\n", i, s.rms, s.peak);
    }
    dry(r);
    r.midi(0x99, 46, 120);
    render(r, 0.05f);
    r.midi(0x99, 42, 1);              // a very quiet closed hat
    render(r, 0.06f);
    Stats choked = render(r, 0.1f);
    dry(r);
    r.midi(0x99, 46, 120);
    render(r, 0.11f);
    Stats open = render(r, 0.1f);
    CHECK(choked.rms < open.rms * 0.1);
    // drum parameters: a longer decay rings longer
    dry(r);
    r.setDrumParam(D_KICK, DS_DECAY, 4.f);
    r.midi(0x99, 36, 120);
    render(r, 0.5f);
    Stats longKick = render(r, 0.2f);
    CHECK(longKick.rms > 0.01);
}

static void testReverbAndDelay()
{
    std::printf("reverb decays at the set time; the delay repeats at the set time\n");
    Rack& r = g_rack;
    r.init(SR);
    r.setRackParam(R_DELAYRETURN, 0);
    r.setRackParam(R_REVSIZE, 2.f);
    r.synths[0].setParam(P_REVSEND, 1.f);
    r.synths[0].setParam(P_LEVEL, 0.f);            // reverb only
    r.snap();
    r.synths[0].setParam(P_LEVEL, 1.f);
    r.snap();
    r.synths[0].setParam(P_ATTACK, 0.001f);
    r.midi(0x90, 72, 127);
    render(r, 0.05f);
    r.midi(0x80, 72, 0);
    render(r, 0.3f);
    Stats a = render(r, 0.2f);
    render(r, 0.8f);
    Stats b = render(r, 0.2f);
    const double dropDb = 20 * std::log10(a.rms / b.rms);
    std::printf("  drop over 1 s: %.1f dB (2 s RT60 -> ~30 dB)\n", dropDb);
    CHECK(dropDb > 20 && dropDb < 42);

    r.init(SR);
    r.setRackParam(R_REVRETURN, 0);
    r.setRackParam(R_DELAYTIME, 0.25f);
    r.setRackParam(R_DELAYFB, 0.f);
    r.setRackParam(R_DELAYRETURN, 1.f);
    r.synths[0].setParam(P_DELSEND, 1.f);
    r.synths[0].setParam(P_LEVEL, 1.f);
    r.synths[0].setParam(P_RELEASE, 0.01f);
    r.snap();
    r.midi(0x90, 72, 127);
    render(r, 0.02f);
    r.midi(0x80, 72, 0);
    Stats gap = render(r, 0.2f);     // 0.02 .. 0.22: dry tail over, echo not yet
    Stats echo = render(r, 0.1f);    // 0.22 .. 0.32: the echo
    std::printf("  gap rms %.4f echo rms %.4f\n", gap.rms, echo.rms);
    CHECK(echo.rms > gap.rms * 3);
}

static void testPerformance()
{
    std::printf("performance: 3 synths x 8 voices + drums, 10 s\n");
    Rack& r = g_rack;
    r.init(SR);
    for (int s = 0; s < 3; ++s) {
        r.synths[s].setParam(P_SUB, 0.5f); r.synths[s].setParam(P_NOISE, 0.2f);
        r.synths[s].setParam(P_REVSEND, 0.3f); r.synths[s].setParam(P_DELSEND, 0.3f);
        for (int n = 0; n < 8; ++n) r.midi(0x90 | s, 48 + n * 3, 100);
    }
    r.setVoiceParam(V_CHOIR, 4);
    for (int n = 0; n < 6; ++n) r.midi(0x93, 55 + n * 2, 100);  // six sung voices, a 4-part choir each
    const auto t0 = std::chrono::steady_clock::now();
    float l[kMaxBlock], rr[kMaxBlock];
    for (int b = 0; b < (int) (10 * SR / kMaxBlock); ++b) {
        if (b % 40 == 0) { r.midi(0x99, 36, 100); r.midi(0x99, 42, 80); }
        r.render(kMaxBlock, l, rr);
    }
    const double sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    std::printf("  %.3f s for 10 s of audio (%.0fx realtime)\n", sec, 10.0 / sec);
}

// Energy near f (Hz) in the source-4 (voice) signal over `seconds`
static double voiceBand(Rack& r, float seconds, float f)
{
    float l[kMaxBlock], rr[kMaxBlock];
    const int total = (int) (seconds * SR);
    double s1 = 0, s2 = 0; const double k = 2.0 * std::cos(2.0 * M_PI * f / SR);
    for (int done = 0; done < total; done += kMaxBlock) {
        r.render(kMaxBlock, l, rr);
        const float* v = r.source(4);
        for (int i = 0; i < kMaxBlock; ++i) { const double s0 = v[i] + k * s1 - s2; s2 = s1; s1 = s0; }
    }
    return s1 * s1 + s2 * s2 - k * s1 * s2;
}

static void testVoice()
{
    std::printf("voice\n");
    Rack& r = g_rack;
    // a vowel's formants: "ee" is strong near 2.2 kHz, "oo" is not
    auto vowel = [&](uint8_t ph, float f) {
        dry(r); r.setVoiceParam(V_HUMAN, 0.f); r.setVoiceParam(V_VIBDEPTH, 0.f); r.snap();
        r.stageSyllable(&ph, 1); r.midi(0x93, 45, 100);  // A2: harmonics every 110 Hz
        render(r, 0.3f);
        return voiceBand(r, 0.3f, f);
    };
    const double iy = vowel(PH_IY, 2200), uw = vowel(PH_UW, 2200);
    CHECK(iy > uw * 30);
    const double aaLow = vowel(PH_AA, 770), iyLow = vowel(PH_IY, 770);
    CHECK(aaLow > iyLow * 10);  // "ah" has F1 near 730 Hz, "ee" near 310
    // every phoneme in a syllable, at both ends of both character sliders, with a choir
    for (float human : { 0.f, 1.f }) for (float gender : { 0.f, 1.f }) for (int ph = 1; ph < PH_COUNT; ++ph) {
        dry(r);
        r.setVoiceParam(V_HUMAN, human); r.setVoiceParam(V_GENDER, gender); r.setVoiceParam(V_CHOIR, 4);
        const uint8_t syl[3] = { (uint8_t) ph, PH_AA, (uint8_t) ph };
        r.stageSyllable(syl, 3); r.midi(0x93, 60, 127);
        const Stats on = render(r, 0.3f);
        r.midi(0x83, 60, 0);
        render(r, 1.0f);   // the coda (up to two more vowels here) and the release
        const Stats after = render(r, 0.5f);
        CHECK(on.finite); CHECK(on.rms > 0.005); CHECK(on.peak < 1.5);
        CHECK(r.voice.sounding() == 0); CHECK(after.rms < 1e-4);
    }
    // a syllable without a vowel ("mm", "shh") is still sung; no syllable sings "ah"
    dry(r);
    const uint8_t mm[1] = { PH_M };
    r.stageSyllable(mm, 1); r.midi(0x93, 60, 100);
    CHECK(render(r, 0.3f).rms > 0.005);
    r.midi(0x93, 64, 100);
    CHECK(render(r, 0.3f).rms > 0.005);
    CHECK(r.voice.sounding() == 2);
    r.allOff(); render(r, 0.3f);
    CHECK(r.voice.sounding() == 0);
    // legato: a note-on right at the previous note-off (100% gate) sings on in the same voice
    for (int leg = 0; leg < 2; ++leg) {
        dry(r); r.setVoiceParam(V_LEGATO, (float) leg); r.snap();
        const uint8_t hel[3] = { PH_HH, PH_EH, PH_L }, lo[2] = { PH_L, PH_OW };
        r.stageSyllable(hel, 3); r.midi(0x93, 57, 100);
        render(r, 0.4f);
        r.midi(0x83, 57, 0);
        r.stageSyllable(lo, 2); r.midi(0x93, 60, 100);
        const Stats s2 = render(r, 0.05f);
        CHECK(s2.finite);
        CHECK(r.voice.active() == (leg ? 1 : 2));   // without legato the old one rings out beside it
        CHECK(r.voice.sounding() == 1);
        r.midi(0x83, 60, 0); render(r, 1.0f);
        CHECK(r.voice.active() == 0);
    }
}

int main()
{
    testMath();
    testNoteAndRelease();
    testVoiceLimitAndSustain();
    testEveryWaveAndFilter();
    testDrums();
    testReverbAndDelay();
    testVoice();
    testPerformance();
    if (g_failures == 0) std::printf("\nAll DSP tests passed.\n");
    else std::printf("\n%d check(s) failed.\n", g_failures);
    return g_failures == 0 ? 0 : 1;
}
