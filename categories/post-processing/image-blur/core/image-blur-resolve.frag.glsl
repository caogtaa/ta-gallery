#version 300 es
/*
 * Technique: Unified Image Blur Suite — Single-Pass & Final Resolve Shader
 * Reference: QianMo/X-PostProcessing-Library (Blur/*) & "十种图像模糊算法的总结与实现"
 * Modes (uResolveMode):
 *   0 = Multi-Pass Pyramid Resolve (Gaussian / Box / Kawase / Dual Kawase) + AgX
 *   1 = Full-Screen Bokeh Blur (Golden-Angle Vogel Disk + HDR highlight preserve)
 *   2 = Tilt Shift Blur (Horizontal miniature focus band)
 *   3 = Iris Blur (Elliptical center focus)
 *   4 = Grainy Blur (Stochastic filmic stipple disk)
 *   5 = Radial Blur (Center-outward speed lines)
 *   6 = Directional Blur (Arbitrary-angle linear motion/glare blur)
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSrcTex;
uniform vec2 uTexelSize;
uniform int uResolveMode;
uniform float uBlurRadius;
uniform int uSampleCount;
uniform float uFocusCenter;
uniform float uFocusArea;
uniform float uBlurAngleRad;
uniform float uDebugMask;

out vec4 fragColor;

const float GOLDEN_ANGLE = 2.39996323;
const float TWO_PI = 6.28318531;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 43.21);
  return fract(p.x * p.y);
}

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         - 6.868    * x2 * x
         + 0.4298   * x2
         + 0.1191   * x
         - 0.00232;
}

vec3 tonemapAgxSrgb(vec3 val) {
  const mat3 agxMat = mat3(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agxMatInv = mat3(
     1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433,  1.15107367264116
  );
  vec3 v = max(val, vec3(1e-6));
  v = agxMat * v;
  v = clamp((log2(v) - (-12.47393)) / (4.026069 - (-12.47393)), 0.0, 1.0);
  v = agxDefaultContrastApprox(v);
  v = agxMatInv * v;
  return clamp(v, 0.0, 1.0);
}

vec3 sampleHdr(vec2 uv) {
  return texture(uSrcTex, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
}

vec3 runVogelBokeh(float radiusPx, int samples, float highlightBoost) {
  float rot = ign(gl_FragCoord.xy) * TWO_PI;
  vec3 accum = vec3(0.0);
  float wSum = 0.0;
  for (int i = 0; i < 48; i++) {
    if (i >= samples) break;
    float t = (float(i) + 0.5) / float(samples);
    float r = sqrt(t) * radiusPx;
    float a = float(i) * GOLDEN_ANGLE + rot;
    vec3 s = sampleHdr(vUv + vec2(cos(a), sin(a)) * r * uTexelSize);
    float luma = dot(s, vec3(0.2126, 0.7152, 0.0722));
    float w = 1.0 + highlightBoost * smoothstep(1.5, 8.0, luma);
    accum += s * w;
    wSum += w;
  }
  return accum / max(wSum, 1e-4);
}

void main() {
  int samples = clamp(uSampleCount, 8, 48);
  vec3 hdr = sampleHdr(vUv);

  if (uResolveMode == 0) {
    // Pass-through resolve for multi-pass Gaussian / Box / Kawase / Dual Kawase
    fragColor = vec4(tonemapAgxSrgb(hdr), 1.0);
    return;
  }

  if (uResolveMode == 1) {
    // 5. Full-Screen Bokeh Blur (Vogel Disk + HDR specular preservation)
    hdr = runVogelBokeh(uBlurRadius, samples, 1.6);
  } else if (uResolveMode == 2) {
    // 6. Tilt Shift Blur (horizontal miniature sharp band)
    float distY = abs(vUv.y - uFocusCenter);
    float mask = smoothstep(uFocusArea * 0.25, uFocusArea * 0.25 + 0.22, distY);
    if (uDebugMask > 0.5) {
      fragColor = vec4(mix(vec3(0.14, 0.84, 0.42), vec3(0.98, 0.52, 0.14), mask), 1.0);
      return;
    }
    hdr = mask > 0.01 ? runVogelBokeh(uBlurRadius * mask, samples, 1.2) : hdr;
  } else if (uResolveMode == 3) {
    // 7. Iris Blur (radial center focus, outer bokeh blur)
    vec2 centered = (vUv - vec2(0.5, uFocusCenter)) * vec2(uTexelSize.y / max(uTexelSize.x, 1e-5), 1.0);
    float mask = smoothstep(uFocusArea * 0.38, uFocusArea * 0.38 + 0.32, length(centered));
    if (uDebugMask > 0.5) {
      fragColor = vec4(mix(vec3(0.14, 0.84, 0.42), vec3(0.22, 0.72, 0.98), mask), 1.0);
      return;
    }
    hdr = mask > 0.01 ? runVogelBokeh(uBlurRadius * mask, samples, 1.1) : hdr;
  } else if (uResolveMode == 4) {
    // 8. Grainy Blur (high-frequency stochastic jitter disk)
    vec3 accum = vec3(0.0);
    int gSamples = clamp(samples / 2, 6, 24);
    float seed = hash21(gl_FragCoord.xy) * TWO_PI;
    for (int i = 0; i < 24; i++) {
      if (i >= gSamples) break;
      float r1 = hash21(gl_FragCoord.xy + float(i) * vec2(17.3, 31.7));
      float r2 = hash21(gl_FragCoord.xy + float(i) * vec2(53.1, 11.9));
      float ang = seed + r1 * TWO_PI;
      float rad = sqrt(r2) * uBlurRadius;
      accum += sampleHdr(vUv + vec2(cos(ang), sin(ang)) * rad * uTexelSize);
    }
    hdr = accum / float(gSamples);
  } else if (uResolveMode == 5) {
    // 9. Radial Blur (center-outward motion burst)
    vec2 dir = vec2(0.5, 0.5) - vUv;
    float dist = length(dir);
    vec2 stepVec = dir * (uBlurRadius * 0.0085) / float(samples);
    vec3 accum = vec3(0.0);
    for (int i = 0; i < 48; i++) {
      if (i >= samples) break;
      accum += sampleHdr(vUv + stepVec * float(i));
    }
    hdr = mix(hdr, accum / float(samples), smoothstep(0.03, 0.25, dist));
  } else {
    // 10. Directional Blur (linear motion / lens glare streak)
    vec2 dir = vec2(cos(uBlurAngleRad), sin(uBlurAngleRad)) * uTexelSize * uBlurRadius;
    vec3 accum = vec3(0.0);
    for (int i = 0; i < 48; i++) {
      if (i >= samples) break;
      float t = (float(i) / max(float(samples - 1), 1.0)) * 2.0 - 1.0;
      accum += sampleHdr(vUv + dir * t);
    }
    hdr = accum / float(samples);
  }

  fragColor = vec4(tonemapAgxSrgb(hdr), 1.0);
}
