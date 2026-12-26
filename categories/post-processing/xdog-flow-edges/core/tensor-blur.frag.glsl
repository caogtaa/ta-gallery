#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uSrc;
uniform vec2 uDir;      // (texel.x, 0) for H pass, (0, texel.y) for V pass
uniform float uSigma;   // structure tensor smoothing radius (sigma_c)

out vec4 fragColor;

void main() {
  float sigma = max(uSigma, 0.5);
  int halfK = clamp(int(ceil(sigma * 2.0)), 1, 7);
  float inv2s2 = 1.0 / (2.0 * sigma * sigma);

  vec4 sum = vec4(0.0);
  float wSum = 0.0;
  for (int i = -7; i <= 7; i++) {
    if (abs(i) > halfK) continue;
    float x = float(i);
    float w = exp(-x * x * inv2s2);
    sum += texture(uSrc, vUv + uDir * x) * w;
    wSum += w;
  }
  fragColor = sum / max(wSum, 1e-5);
}
