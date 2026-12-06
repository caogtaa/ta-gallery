#version 300 es
/*
 * Technique: Multi-Pass Blur Filter Kernels (Gaussian / Box / Kawase / Dual Kawase)
 * Reference: QianMo/X-PostProcessing-Library (Blur/*) & "十种图像模糊算法的总结与实现"
 * Modes (uKernelMode):
 *   0 = Separable 9-tap Gaussian (along uDirection)
 *   1 = 4-tap Diagonal Box Filter
 *   2 = 4-tap Progressive Kawase Blur
 *   3 = 5-tap Dual Kawase Downsample
 *   4 = 8-tap Dual Kawase Upsample
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSrcTex;
uniform vec2 uTexelSize;
uniform vec2 uDirection;
uniform float uOffset;
uniform int uKernelMode;

out vec4 fragColor;

vec3 sampleClamped(vec2 uv) {
  return texture(uSrcTex, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
}

void main() {
  vec3 col = vec3(0.0);

  if (uKernelMode == 0) {
    // 1. Separable 9-tap Gaussian (hardware bilinear tap-optimized weights)
    vec2 stepUv = uDirection * uTexelSize * uOffset;
    col  = sampleClamped(vUv) * 0.22702703;
    col += (sampleClamped(vUv + stepUv * 1.38461538) + sampleClamped(vUv - stepUv * 1.38461538)) * 0.31621622;
    col += (sampleClamped(vUv + stepUv * 3.23076923) + sampleClamped(vUv - stepUv * 3.23076923)) * 0.07027027;
  } else if (uKernelMode == 1) {
    // 2. 4-tap Diagonal Box Blur (exploits bilinear hardware filtering for 4x4 footprint)
    vec2 d = uTexelSize * uOffset;
    col  = sampleClamped(vUv + vec2( d.x,  d.y));
    col += sampleClamped(vUv + vec2(-d.x,  d.y));
    col += sampleClamped(vUv + vec2( d.x, -d.y));
    col += sampleClamped(vUv + vec2(-d.x, -d.y));
    col *= 0.25;
  } else if (uKernelMode == 2) {
    // 3. Kawase Blur (4 diagonal taps with progressive pixel offset i + 0.5)
    vec2 d = uTexelSize * (uOffset + 0.5);
    col  = sampleClamped(vUv + vec2( d.x,  d.y));
    col += sampleClamped(vUv + vec2(-d.x,  d.y));
    col += sampleClamped(vUv + vec2( d.x, -d.y));
    col += sampleClamped(vUv + vec2(-d.x, -d.y));
    col *= 0.25;
  } else if (uKernelMode == 3) {
    // 4a. Dual Kawase Downsample (5 taps: center weight 4, 4 corners weight 1)
    vec2 d = uTexelSize * max(uOffset, 0.5);
    col  = sampleClamped(vUv) * 4.0;
    col += sampleClamped(vUv + vec2( d.x,  d.y));
    col += sampleClamped(vUv + vec2(-d.x,  d.y));
    col += sampleClamped(vUv + vec2( d.x, -d.y));
    col += sampleClamped(vUv + vec2(-d.x, -d.y));
    col *= 0.125;
  } else {
    // 4b. Dual Kawase Upsample (8-tap tent filter: 4 diagonals w=2, 4 cardinals w=1)
    vec2 d = uTexelSize * max(uOffset, 0.5);
    col  = sampleClamped(vUv + vec2(-d.x * 2.0, 0.0));
    col += sampleClamped(vUv + vec2(-d.x,  d.y)) * 2.0;
    col += sampleClamped(vUv + vec2( 0.0,  d.y * 2.0));
    col += sampleClamped(vUv + vec2( d.x,  d.y)) * 2.0;
    col += sampleClamped(vUv + vec2( d.x * 2.0, 0.0));
    col += sampleClamped(vUv + vec2( d.x, -d.y)) * 2.0;
    col += sampleClamped(vUv + vec2( 0.0, -d.y * 2.0));
    col += sampleClamped(vUv + vec2(-d.x, -d.y)) * 2.0;
    col *= (1.0 / 12.0);
  }

  fragColor = vec4(col, 1.0);
}
