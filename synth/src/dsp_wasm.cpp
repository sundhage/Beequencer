// WebAssembly exports for the AudioWorklet (web/js/dsp-worklet.js).
// Built with --export=__wasm_call_ctors: the host calls it once, then dsp_init.
#include "hexseq/dsp.h"

#define DSP_EXPORT(name) extern "C" __attribute__((export_name(#name)))

using namespace hexdsp;

// No libc in this build: the compiler still emits calls to these for struct copies.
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
    if ((((__SIZE_TYPE__) d | (__SIZE_TYPE__) s | n) & 3) == 0) { // word-aligned: copy words
        unsigned* dw = (unsigned*) d; const unsigned* sw = (const unsigned*) s;
        for (n >>= 2; n--;) *dw++ = *sw++;
        return dst;
    }
    while (n--) *d++ = *s++;
    return dst;
}
}

static Rack g_rack;
static float g_outL[kMaxBlock], g_outR[kMaxBlock];
static uint8_t g_syl[kMaxSyllable];

DSP_EXPORT(dsp_version) int dsp_version() { return kDspVersion; }
DSP_EXPORT(dsp_init) void dsp_init(float sampleRate) { g_rack.init(sampleRate); }
DSP_EXPORT(dsp_midi) void dsp_midi(int status, int d1, int d2) { g_rack.midi(status, d1, d2); }
DSP_EXPORT(dsp_synth_param) void dsp_synth_param(int synth, int id, float v) { g_rack.setSynthParam(synth, id, v); }
DSP_EXPORT(dsp_rack_param) void dsp_rack_param(int id, float v) { g_rack.setRackParam(id, v); }
DSP_EXPORT(dsp_drum_param) void dsp_drum_param(int drum, int slot, float v) { g_rack.setDrumParam(drum, slot, v); }
DSP_EXPORT(dsp_snap) void dsp_snap() { g_rack.snap(); }
DSP_EXPORT(dsp_all_off) void dsp_all_off() { g_rack.allOff(); }
DSP_EXPORT(dsp_sounding) int dsp_sounding(int synth) { return g_rack.sounding(synth); }
DSP_EXPORT(dsp_render) void dsp_render(int n) { g_rack.render(n, g_outL, g_outR); }
DSP_EXPORT(dsp_out_l) float* dsp_out_l() { return g_outL; }
DSP_EXPORT(dsp_out_r) float* dsp_out_r() { return g_outR; }
// a source's own signal from the last dsp_render (0-2 synths, 3 drums, 4 voice), for visuals
DSP_EXPORT(dsp_source) const float* dsp_source(int i) { return g_rack.source(i); }
// the singing voice: its parameters, and the syllable for its next note-on
// (the host writes phoneme ids into dsp_syl_buf, then calls dsp_syllable(n))
DSP_EXPORT(dsp_voice_param) void dsp_voice_param(int id, float v) { g_rack.setVoiceParam(id, v); }
DSP_EXPORT(dsp_syl_buf) uint8_t* dsp_syl_buf() { return g_syl; }
DSP_EXPORT(dsp_syllable) void dsp_syllable(int n) { g_rack.stageSyllable(g_syl, n < 0 ? 0 : n > kMaxSyllable ? kMaxSyllable : n); }
