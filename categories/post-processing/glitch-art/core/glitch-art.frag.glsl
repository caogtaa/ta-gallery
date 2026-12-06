#version 300 es
/*
 * Technique: Glitch Art Post-Processing Suite (10 Cyberpunk Algorithms)
 * References:
 *   - QianMo (浅墨), "高品质后处理：十种故障艺术 (Glitch Art) 算法的总结与实现" (zhuanlan.zhihu.com/p/148256756)
 *   - QianMo/X-PostProcessing-Library (Effects/Glitch/*)
 * Modes (uGlitchMode):
 *   0 = RGB Split Glitch (RGB 颜色分离故障)
 *   1 = Image Block Glitch (错位图块故障)
 *   2 = Line Block Glitch (错位线条故障)
 *   3 = Tile Jitter Glitch (图块抖动故障)
 *   4 = Scan Line Jitter Glitch (扫描线抖动故障)
 *   5 = Digital Stripe Glitch (数字条纹故障)
 *   6 = Analog Noise Glitch (模拟噪点故障)
 *   7 = Screen Jump Glitch (屏幕跳跃故障)
 *   8 = Screen Shake Glitch (屏幕震动故障)
 *   9 = Wave Jitter Glitch (波动抖动故障)
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform vec2 uTexelSize;
uniform int uGlitchMode;
uniform float uTime;
uniform float uIntensity;
uniform float uSpeed;
uniform float uBlockDensity;
uniform float uRgbShift;

out vec4 fragColor;

float hash11(float n) {
  return fract(sin(n * 127.1) * 43758.5453123);
}

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 43.21);
  return fract(p.x * p.y);
}

vec3 hash23(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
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

vec3 sampleSrgb(vec2 uv) {
  return tonemapAgxSrgb(texture(uSceneColor, clamp(uv, vec2(0.001), vec2(0.999))).rgb);
}

void main() {
  float t = floor(uTime * max(uSpeed, 0.1) * 14.0) * 0.17;
  float tSmooth = uTime * max(uSpeed, 0.1);
  vec2 uv = vUv;
  vec3 col = sampleSrgb(uv);

  if (uGlitchMode == 0) {
    // 1. RGB Split Glitch (multi-directional chromatic channel separation)
    float jitter = (0.5 + 0.5 * sin(tSmooth * 17.0) * cos(tSmooth * 9.3));
    float amp = (0.008 + 0.022 * uIntensity) * uRgbShift * (0.45 + 0.55 * jitter);
    vec2 dir = vec2(cos(tSmooth * 2.3), sin(tSmooth * 1.7) * 0.45);
    float r = sampleSrgb(uv + dir * amp).r;
    float g = sampleSrgb(uv).g;
    float b = sampleSrgb(uv - dir * amp).b;
    col = vec3(r, g, b);
  } else if (uGlitchMode == 1) {
    // 2. Image Block Glitch (two-layer staggered rectangular macro-block RGB displacement)
    float b1 = hash21(floor(uv * vec2(uBlockDensity, uBlockDensity * 0.65)) + t);
    float b2 = hash21(floor(uv * vec2(uBlockDensity * 2.2, uBlockDensity * 1.4)) + t * 1.7);
    float thresh = mix(0.92, 0.48, uIntensity);
    float mask = step(thresh, b1 * b2 * 1.6);
    float shift = (b1 - 0.5) * 0.14 * uIntensity * mask;
    float r = sampleSrgb(uv + vec2(shift, 0.0)).r;
    float g = sampleSrgb(uv + vec2(shift * 0.45, (b2 - 0.5) * 0.04 * uIntensity * mask)).g;
    float b = sampleSrgb(uv - vec2(shift * 0.85 * uRgbShift, 0.0)).b;
    col = vec3(r, g, b);
  } else if (uGlitchMode == 2) {
    // 3. Line Block Glitch (horizontal thin strip block tearing + RGB split)
    float lineY = floor(uv.y * uBlockDensity * 4.5);
    float rndLine = hash11(lineY + t * 13.7);
    float subBlock = floor(uv.x * (2.0 + uBlockDensity * 0.35) + rndLine * 3.0);
    float rndSeg = hash21(vec2(subBlock, lineY) + t);
    float activeMask = step(mix(0.94, 0.58, uIntensity), rndLine * 0.6 + rndSeg * 0.65);
    float offset = (rndSeg - 0.5) * 0.22 * uIntensity * activeMask;
    float r = sampleSrgb(vec2(fract(uv.x + offset), uv.y)).r;
    float g = sampleSrgb(vec2(fract(uv.x + offset * 0.55), uv.y)).g;
    float b = sampleSrgb(vec2(fract(uv.x + offset * (1.0 - 0.35 * uRgbShift)), uv.y)).b;
    col = vec3(r, g, b);
  } else if (uGlitchMode == 3) {
    // 4. Tile Jitter Glitch (periodic alternating horizontal tile band jitter)
    float band = floor(uv.y * uBlockDensity * 2.4);
    float oddBand = mod(band, 2.0);
    float freqGate = step(0.35, hash11(band + t * 5.3));
    float disp = sin(tSmooth * 22.0 + band * 1.9) * 0.045 * uIntensity * oddBand * freqGate;
    vec2 jUv = vec2(fract(uv.x + disp), uv.y);
    float split = abs(disp) * 0.65 * uRgbShift;
    col = vec3(
      sampleSrgb(jUv + vec2(split, 0.0)).r,
      sampleSrgb(jUv).g,
      sampleSrgb(jUv - vec2(split, 0.0)).b
    );
  } else if (uGlitchMode == 4) {
    // 5. Scan Line Jitter Glitch (per-scanline thresholded horizontal tear)
    float scanRow = floor(uv.y / max(uTexelSize.y * 2.0, 0.0015));
    float jitter = hash11(scanRow + t * 29.1) * 2.0 - 1.0;
    float thresh = mix(0.92, 0.35, uIntensity);
    jitter *= step(thresh, abs(jitter));
    float disp = jitter * 0.08 * uIntensity;
    vec2 sUv = vec2(fract(uv.x + disp), uv.y);
    col = vec3(
      sampleSrgb(sUv + vec2(disp * 0.35 * uRgbShift, 0.0)).r,
      sampleSrgb(sUv).g,
      sampleSrgb(sUv - vec2(disp * 0.35 * uRgbShift, 0.0)).b
    );
  } else if (uGlitchMode == 5) {
    // 6. Digital Stripe Glitch (corrupted digital buffer strips with false-color tint)
    vec2 stripeCell = floor(uv * vec2(uBlockDensity * 0.75, uBlockDensity * 3.8));
    vec3 rnd = hash23(stripeCell + t * 2.3);
    float thresh = mix(0.94, 0.66, uIntensity);
    float isCorrupt = step(thresh, rnd.x);
    vec2 displacedUv = uv + vec2((rnd.y - 0.5) * 0.12 * uIntensity * isCorrupt, 0.0);
    vec3 baseCol = sampleSrgb(displacedUv);
    vec3 neonCorrupt = mix(vec3(0.05, 0.92, 0.96), vec3(0.98, 0.14, 0.58), step(0.5, rnd.z));
    col = mix(baseCol, mix(baseCol, neonCorrupt, 0.65), isCorrupt);
  } else if (uGlitchMode == 6) {
    // 7. Analog Noise Glitch (CRT TV static snow + rolling dark sync bar)
    float grain = hash21(uv * vec2(640.0, 360.0) + vec2(t * 71.0, t * 37.0));
    float rollingBar = smoothstep(0.0, 0.12, abs(fract(uv.y - tSmooth * 0.28) - 0.5));
    float scanline = 0.88 + 0.12 * sin(uv.y * 540.0);
    float noiseMix = uIntensity * (0.38 + 0.28 * (1.0 - rollingBar));
    vec3 rgbStatic = vec3(grain, hash21(uv * 430.0 + t * 19.0), hash21(uv * 520.0 - t * 23.0));
    col = mix(col, mix(vec3(grain), rgbStatic, 0.35 * uRgbShift), noiseMix) * scanline;
  } else if (uGlitchMode == 7) {
    // 8. Screen Jump Glitch (vertical V-Sync roll jump wrap)
    float jumpBurst = step(mix(0.72, 0.22, uIntensity), hash11(floor(tSmooth * 6.0)));
    float jumpOffset = fract(tSmooth * 1.45 * uIntensity) * jumpBurst;
    vec2 jUv = vec2(uv.x, fract(uv.y + jumpOffset));
    float split = 0.008 * uIntensity * uRgbShift * jumpBurst;
    col = vec3(
      sampleSrgb(jUv + vec2(split, 0.0)).r,
      sampleSrgb(jUv).g,
      sampleSrgb(jUv - vec2(split, 0.0)).b
    );
  } else if (uGlitchMode == 8) {
    // 9. Screen Shake Glitch (high-frequency camera trauma shake + edge chromatic split)
    vec2 shake = (vec2(hash11(t * 41.3), hash11(t * 67.9)) - 0.5) * 0.055 * uIntensity;
    vec2 sUv = uv + shake;
    float split = length(shake) * 0.55 * uRgbShift;
    col = vec3(
      sampleSrgb(sUv + vec2(split, 0.0)).r,
      sampleSrgb(sUv).g,
      sampleSrgb(sUv - vec2(split, 0.0)).b
    );
  } else {
    // 10. Wave Jitter Glitch (analog VHS sinusoidal horizontal distortion + RGB phase shift)
    float freq = 14.0 + uBlockDensity * 2.2;
    float wave = sin(uv.y * freq + tSmooth * 11.0) * sin(uv.y * 4.5 - tSmooth * 4.3);
    float noiseMod = 0.65 + 0.35 * hash11(floor(uv.y * 120.0) + t);
    float disp = wave * 0.032 * uIntensity * noiseMod;
    vec2 wUv = vec2(fract(uv.x + disp), uv.y);
    float split = abs(disp) * 0.8 * uRgbShift;
    col = vec3(
      sampleSrgb(wUv + vec2(split, 0.0)).r,
      sampleSrgb(wUv).g,
      sampleSrgb(wUv - vec2(split, 0.0)).b
    );
  }

  fragColor = vec4(col, 1.0);
}
