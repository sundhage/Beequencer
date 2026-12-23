// Small math library for the DSP: the wasm build has no libc/libm, so these
// replace sinf, expf, powf, tanhf... Accurate to roughly 1e-6 relative, which is
// plenty for audio. Everything is inline and branch-light.
#pragma once
#include <stdint.h>

namespace hexdsp {

constexpr float kPi = 3.14159265358979f;
constexpr float kTwoPi = 6.28318530717959f;

inline float fabs_(float x) { return __builtin_fabsf(x); }
inline float floor_(float x) { return __builtin_floorf(x); }
inline float sqrt_(float x) { return __builtin_sqrtf(x); }
inline float min_(float a, float b) { return a < b ? a : b; }
inline float max_(float a, float b) { return a > b ? a : b; }
inline float clamp_(float x, float lo, float hi) { return x < lo ? lo : x > hi ? hi : x; }

inline float bitsToFloat(uint32_t u) { union { uint32_t u; float f; } c{ u }; return c.f; }
inline uint32_t floatToBits(float f) { union { float f; uint32_t u; } c{ f }; return c.u; }

// 2^x
inline float exp2_(float x)
{
    if (x < -126.f) return 0.f;
    if (x > 127.f) x = 127.f;
    const float fi = floor_(x);
    const float f = x - fi; // 0..1
    // minimax-ish polynomial for 2^f on [0,1)
    const float p = 1.f + f * (0.693147180f + f * (0.240226507f + f * (0.0555041087f
                  + f * (0.00961812911f + f * (0.00133335581f + f * 0.000154035304f)))));
    return p * bitsToFloat((uint32_t) ((int32_t) fi + 127) << 23);
}

// log2(x), x > 0
inline float log2_(float x)
{
    if (x <= 0.f) return -150.f;
    const uint32_t u = floatToBits(x);
    const int e = (int) ((u >> 23) & 0xFF) - 127;
    float m = bitsToFloat((u & 0x007FFFFF) | 0x3F800000); // 1..2
    // ln(m) via atanh series: ln(m) = 2*atanh((m-1)/(m+1))
    const float t = (m - 1.f) / (m + 1.f), t2 = t * t;
    const float ln = 2.f * t * (1.f + t2 * (0.333333333f + t2 * (0.2f + t2 * (0.142857143f + t2 * 0.111111111f))));
    return (float) e + ln * 1.44269504f;
}

inline float exp_(float x) { return exp2_(x * 1.44269504f); }
inline float pow_(float a, float b) { return a <= 0.f ? 0.f : exp2_(b * log2_(a)); }
inline float log10_(float x) { return log2_(x) * 0.301029996f; }
inline float dbToGain(float db) { return exp2_(db * 0.166096405f); } // 10^(db/20)
inline float gainToDb(float g) { return 6.02059991f * log2_(g); }

// sin(x) for any x
inline float sin_(float x)
{
    // reduce to [-pi, pi]
    x -= kTwoPi * floor_(x * (1.f / kTwoPi) + 0.5f);
    // to [-pi/2, pi/2]
    if (x > kPi * 0.5f) x = kPi - x;
    else if (x < -kPi * 0.5f) x = -kPi - x;
    const float x2 = x * x;
    return x * (1.f + x2 * (-0.166666667f + x2 * (0.00833333333f + x2 * (-0.000198412698f
             + x2 * (2.75573192e-6f + x2 * -2.50521084e-8f)))));
}
inline float cos_(float x) { return sin_(x + kPi * 0.5f); }
inline float tan_(float x) { return sin_(x) / cos_(x); }

inline float tanh_(float x)
{
    if (x > 9.f) return 1.f;
    if (x < -9.f) return -1.f;
    const float e = exp_(2.f * x);
    return (e - 1.f) / (e + 1.f);
}

// One-pole coefficient for an exponential approach with time constant tau
// (like AudioParam.setTargetAtTime): v += (target - v) * (1 - c)
inline float tauCoef(float tau, float sampleRate)
{
    if (tau <= 0.f) return 0.f;
    return exp_(-1.f / (tau * sampleRate));
}

// Small fast PRNG for noise: uniform -1..1
struct Noise {
    uint32_t s = 0x12345678u;
    float next()
    {
        s ^= s << 13; s ^= s >> 17; s ^= s << 5;
        return (float) (int32_t) s * (1.f / 2147483648.f);
    }
};

// A value that glides to its target (like setTargetAtTime with a short tau)
struct Smooth {
    float v = 0, target = 0, coef = 0;
    void set(float x) { v = target = x; }
    void to(float x) { target = x; }
    float step() { v = target + (v - target) * coef; return v; }
};

} // namespace hexdsp
