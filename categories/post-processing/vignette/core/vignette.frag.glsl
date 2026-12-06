#version 300 es
/*
 * Technique: Vignette & Lens Framing Post-Processing Suite (5 Modes)
 * Reference: QianMo/X-PostProcessing-Library (Effects/Vignette*)
 * Modes (uVignetteMode):
 *   0 = Rapid Vignette (经典快速电影暗角)
 *   1 = Rapid Color Vignette (自定义彩色氛围渐晕)
 *   2 = Aurora Vignette (动态极光流动渐晕)
 *   3 = Rapid Old TV Vignette (复古 CRT 老电视圆角暗角 + 扫描线)
 *   4 = Chromatic Lens Vignette (镜头边缘色散暗角)
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform vec2 uResolution;
uniform int uVignetteMode;
uniform float uTime;
uniform float uIntensity;
uniform float uSharpness;
uniform float uFlowSpeed;
uniform float uTintHue;

out vec4 fragColor;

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

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

vec3 sampleSrgb(vec2 uv) {
  return tonemapAgxSrgb(texture(uSceneColor, clamp(uv, vec2(0.001), vec2(0.999))).rgb);
}

void main() {
  vec2 centered = (vUv - 0.5) * 2.0;
  float r2 = dot(centered, centered);
  float vigCurve = clamp(pow(r2 * 0.5, mix(0.85, 2.6, uSharpness)) * uIntensity * 1.45, 0.0, 1.0);
  vec3 col = sampleSrgb(vUv);

  if (uVignetteMode == 0) {
    // 1. Rapid Vignette (ultra-cheap dark lens framing)
    col *= (1.0 - vigCurve * 0.92);
  } else if (uVignetteMode == 1) {
    // 2. Rapid Color Vignette (stylized damage / frost / poison / warm film rim)
    vec3 tint = hsv2rgb(vec3(uTintHue, 0.78, 0.65));
    col = mix(col, tint * (0.35 + 0.65 * dot(col, vec3(0.299, 0.587, 0.114))), vigCurve * 0.88);
  } else if (uVignetteMode == 2) {
    // 3. Aurora Vignette (flowing iridescent aurora gradient along viewport border)
    float t = uTime * uFlowSpeed;
    float wave = 0.5 + 0.5 * sin(vUv.x * 4.2 + t * 1.3 + sin(vUv.y * 3.1 - t * 0.8));
    vec3 auroraA = hsv2rgb(vec3(fract(uTintHue + wave * 0.28), 0.82, 0.92));
    vec3 auroraB = hsv2rgb(vec3(fract(uTintHue + 0.42 - wave * 0.22), 0.75, 0.78));
    vec3 auroraCol = mix(auroraA, auroraB, smoothstep(0.15, 0.85, vUv.y));
    float border = clamp(pow(r2 * 0.52, mix(1.0, 2.8, uSharpness)) * uIntensity * 1.35, 0.0, 1.0);
    col = mix(col, auroraCol * 0.72 + col * 0.35, border * 0.85);
  } else if (uVignetteMode == 3) {
    // 4. Rapid Old TV Vignette (CRT barrel curvature + rounded corner mask + scanlines)
    float k = 0.14 * uIntensity;
    vec2 crtUv = vUv - 0.5;
    crtUv *= 1.0 + k * dot(crtUv, crtUv) * 2.2;
    crtUv += 0.5;
    vec3 tvCol = sampleSrgb(crtUv);
    // Rounded CRT tube frame mask
    vec2 edge = abs(crtUv * 2.0 - 1.0);
    float corner = pow(edge.x, 4.0) + pow(edge.y, 4.0);
    float frameMask = 1.0 - smoothstep(0.88 - uIntensity * 0.18, 1.04, corner);
    float scan = 1.0 - (0.16 * uIntensity) * (0.5 + 0.5 * sin(crtUv.y * uResolution.y * 1.35 + uTime * uFlowSpeed * 6.0));
    float innerVig = 1.0 - vigCurve * 0.45;
    col = tvCol * scan * innerVig * frameMask;
  } else {
    // 5. Chromatic Lens Vignette (radial chromatic aberration + corner darkening)
    vec2 radialDir = (vUv - 0.5) * vigCurve * 0.028;
    float r = sampleSrgb(vUv + radialDir).r;
    float g = col.g;
    float b = sampleSrgb(vUv - radialDir).b;
    col = vec3(r, g, b) * (1.0 - vigCurve * 0.78);
  }

  fragColor = vec4(col, 1.0);
}
