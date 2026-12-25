#version 300 es
precision highp float;
precision highp int;

in float vT;
in float vSide;
in float vCoverage;
in float vViewZ;
in float vSeed;
in float vTuftAo;
in vec4 vColorMask;
in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec3 vWorldTan;

uniform vec3 cameraPosition;
uniform vec3 uLightDir;
uniform vec2 uViewportPx;
uniform sampler2D uBaseDepthTex;
uniform float uHeadCenterZ;
uniform float uRimStrength;
uniform float uScatterStrength;
uniform int uViewMode; // 0: Full, 1: Albedo(STEP02), 2: AO(STEP03), 3: Mask, 4: Tangent
uniform float uFramePhase;

uniform vec3 uMainRoot;
uniform vec3 uMainMid;
uniform vec3 uMainTip;
uniform vec3 uAccentRoot;
uniform vec3 uAccentMid;
uniform vec3 uAccentTip;
uniform vec3 uDetailRoot;
uniform vec3 uDetailMid;
uniform vec3 uDetailTip;

#ifdef DITHER_MODE
layout(location = 0) out vec4 outColor;
#else
layout(location = 0) out vec4 outAccum;
layout(location = 1) out vec4 outOptical;
#endif

float interleavedGradientNoise(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec3 evalRegionGradient(vec3 cRoot, vec3 cMid, vec3 cTip, float t) {
  vec3 lo = mix(cRoot, cMid, smoothstep(0.0, 0.56, t));
  return mix(lo, cTip, smoothstep(0.42, 1.0, t));
}

void main() {
  // Early reject degenerate / invisible fragments BEFORE depth lookup and lighting!
  if (vCoverage <= 0.001) discard;

  // Unfiltered integer texelFetch on soft depth prepass (zero bilinear filter overhead)
  vec2 depthOcc = texelFetch(uBaseDepthTex, ivec2(gl_FragCoord.xy), 0).rg;

  // Soft depth occlusion against inner plush core (fades smoothly at grazing silhouettes)
  float softOcc = 1.0;
  if (depthOcc.x > 0.001) {
    float behind = smoothstep(-0.015, 0.09, vViewZ - depthOcc.x);
    softOcc = 1.0 - behind * depthOcc.y;
    if (softOcc < 0.005) discard;
  }

  vec3 N = normalize(vWorldNorm);
  vec3 V = normalize(cameraPosition - vWorldPos);
  // Smoothly match vertex back-hemisphere cull at -0.36 so 360-degree orbiting has zero popping
  float backFade = smoothstep(-0.36, -0.04, dot(N, V));
  float crossAlpha = 1.0 - smoothstep(0.34, 1.0, abs(vSide));
  float tipFade = 1.0 - smoothstep(0.84, 1.0, vT);
  float alpha = clamp(crossAlpha * tipFade * vCoverage * softOcc * backFade * 0.92, 0.0, 0.96);
  if (alpha < 0.005) discard;

#ifdef DITHER_MODE
  // Simulate 4x MSAA Alpha-to-Coverage quantized stochastic cutout (intentionally noisy at macro close-up!)
  float ign = interleavedGradientNoise(gl_FragCoord.xy + vec2(uFramePhase * 5.588238, uFramePhase * 3.17));
  float qAlpha = floor(alpha * 4.0 + ign) * 0.25;
  if (qAlpha < 0.24 || softOcc < 0.25) discard;
#endif

  // 1. 3-Region Root -> Mid -> Tip Albedo + per-strand micro hue/value jitter
  vec3 cMain = evalRegionGradient(uMainRoot, uMainMid, uMainTip, vT);
  vec3 cAcc = evalRegionGradient(uAccentRoot, uAccentMid, uAccentTip, vT);
  vec3 cDet = evalRegionGradient(uDetailRoot, uDetailMid, uDetailTip, vT);
  vec3 wMask = vColorMask.rgb / max(vColorMask.r + vColorMask.g + vColorMask.b, 1e-4);
  vec3 albedo = (cMain * wMask.r + cAcc * wMask.g + cDet * wMask.b) * (0.90 + 0.20 * vSeed);

  vec3 T = normalize(vWorldTan);
  vec3 L = normalize(uLightDir);

  // 2. Root, Clump/Tuft, and Eye/Feature Socket AO
  float rootAo = mix(0.20, 1.0, smoothstep(0.0, 0.62, vT));
  float tuftAo = mix(vTuftAo, 1.0, smoothstep(0.28, 0.94, vT));
  float featAo = 1.0 - vColorMask.a * 0.58 * (1.0 - vT * 0.42);
  float totalAo = rootAo * tuftAo * featAo;

  // 3. Wrap Diffuse + Cylindrical Kajiya-Kay Scatter + Saturated Multi-Scattering Fill
  // Single effective key light blends dynamic sun with subtle studio front fill when backlit -> keeps GPU at 32 regs (100% occupancy!)
  vec3 frontKey = vec3(-0.278, 0.556, 0.783);
  float wrapSun = clamp((dot(N, L) + 0.52) / 1.52, 0.0, 1.0);
  float wrapFront = clamp((dot(N, frontKey) + 0.55) / 1.55, 0.0, 1.0);
  vec3 Lkey = normalize(mix(L, frontKey, 0.44 * (1.0 - clamp(L.z, 0.0, 1.0))));
  float sinTL = sqrt(max(0.0, 1.0 - clamp(dot(T, Lkey) * dot(T, Lkey), 0.0, 1.0)));
  float effectiveWrap = max(wrapSun, wrapFront * 0.78);
  float cylDiff = mix(effectiveWrap, sinTL, 0.34);

  vec3 skyFill = mix(vec3(0.10, 0.08, 0.20), vec3(0.24, 0.22, 0.40), N.y * 0.5 + 0.5);
  vec3 bounceFill = vec3(0.10, 0.07, 0.20) * clamp(-N.y * 0.5 + 0.5, 0.0, 1.0);

  vec3 directDiff = albedo * vec3(0.96, 0.93, 1.08) * cylDiff * totalAo;
  vec3 ambientDiff = albedo * (skyFill + bounceFill) * (0.36 + 0.64 * totalAo);

  // Saturated multiple-scattering internal hair bounce (gives Pixar plush richness without washing out)
  vec3 multiScatter =
    pow(max(albedo, vec3(0.01)), vec3(1.62)) *
    0.96 *
    uScatterStrength *
    (0.32 + 0.68 * effectiveWrap) *
    (0.34 + 0.66 * totalAo) *
    vec3(1.05, 0.96, 1.10);

  // 4. Dual-Lobe Shifted Marschner / Kajiya-Kay Anisotropic Specular (R + TRT, single key half-vector for high occupancy)
  vec3 H = normalize(Lkey + V);
  vec3 T1 = normalize(T - 0.09 * N);
  vec3 T2 = normalize(T + 0.16 * N);
  float dotT1H = clamp(dot(T1, H), -1.0, 1.0);
  float dotT2H = clamp(dot(T2, H), -1.0, 1.0);
  float specR = pow(sqrt(max(0.0, 1.0 - dotT1H * dotT1H)), 88.0) * 0.24;
  float specTRT = pow(sqrt(max(0.0, 1.0 - dotT2H * dotT2H)), 20.0) * 0.36;
  float specMask = smoothstep(0.18, 0.84, vT) * (0.28 + 0.72 * effectiveWrap) * (0.42 + 0.58 * totalAo);
  vec3 specular = (vec3(1.0, 0.98, 0.97) * specR + albedo * specTRT) * specMask;

  // 5. Velvet Backlight Rim Transmission (tight grazing silhouette halo preserving rich crown saturation)
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(1.0 - ndotv, 3.2);
  float backLight = 0.45 + 0.55 * smoothstep(-0.35, 0.85, dot(-V, L));
  float upperBias = 0.62 + 0.38 * smoothstep(-0.30, 0.78, N.y);
  vec3 rimTint = mix(albedo * 1.18, vec3(1.0, 0.97, 1.0), 0.22);
  vec3 velvetRim = rimTint * fres * backLight * upperBias * smoothstep(0.28, 0.96, vT) * uRimStrength * 0.58;

  vec3 color = min(directDiff + ambientDiff + multiScatter + specular + velvetRim, vec3(6.0));

  // Diagnostic Views
  if (uViewMode == 1) {
    color = albedo * 1.02;
  } else if (uViewMode == 2) {
    color = mix(vec3(0.08, 0.05, 0.18), vec3(0.95, 0.96, 1.0), pow(totalAo, 1.15));
  } else if (uViewMode == 3) {
    color = wMask;
  } else if (uViewMode == 4) {
    color = T * 0.5 + 0.5;
  }

#ifdef DITHER_MODE
  outColor = vec4(color, 1.0);
#else
  // 2-MRT Logarithmic-Transmission Weighted Blended OIT (FP16-safe weight scale prevents 65504 overflow!)
  float zRel = clamp(vViewZ - uHeadCenterZ, -1.6, 1.6);
  float tipPrio = mix(0.84, 1.48, vT);
  float w = alpha * 0.015 * exp(clamp((0.28 - zRel) * 9.5, -8.0, 5.8)) * tipPrio;
  outAccum = vec4(color * w, w);
  outOptical = vec4(-log(max(1.0 - alpha * 0.95, 0.015)), 0.0, 0.0, 1.0);
#endif
}
