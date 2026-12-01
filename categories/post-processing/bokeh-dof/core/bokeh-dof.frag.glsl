#version 300 es
// ============================================================================
// TA Gallery — Rotated Vogel-Disk Bokeh Depth of Field Gather + AgX Tonemap
//
// Features:
//   - Single-tap RGB+CoC fetch per Vogel disk sample (halves memory bandwidth)
//   - Per-pixel Interleaved Gradient Noise (IGN) rotation to break spiral rings
//   - Background-over-Sharp Bleed Guard (prevents far bokeh leaking onto focused hero)
//   - Specular HDR Bokeh Highlight Preservation (crisp circular discs on far orbs)
// ============================================================================
precision highp float;

in vec2 vUv;

uniform sampler2D uColorCocTex;  // RGB = Linear HDR, A = signedCoC * 0.5 + 0.5
uniform vec2 uTexelSize;         // 1.0 / RT dimensions
uniform float uMaxBlurRadius;    // Max disc radius in pixels, default 15.0
uniform int uSampleCount;        // 16 (Low), 32 (Med), 48 (High)
uniform float uBokehHighlight;   // HDR bokeh disc highlight boost, default 1.8
uniform float uDebugCoC;         // 1.0 = Near(Cyan) / Focus(Green) / Far(Amber)

out vec4 fragColor;

const float GOLDEN_ANGLE = 2.39996323;
const float TWO_PI = 6.28318531;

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

vec3 tonemapAgX(vec3 val) {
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
  v = clamp(log2(v), -12.47393, 4.026069);
  v = (v - (-12.47393)) / (4.026069 - (-12.47393));
  v = agxDefaultContrastApprox(v);
  v = agxMatInv * v;
  return clamp(v, 0.0, 1.0);
}

void main() {
  vec4 center = texture(uColorCocTex, vUv);
  float centerCoc = center.a * 2.0 - 1.0;

  if (uDebugCoC > 0.5) {
    vec3 nearCol = vec3(0.08, 0.82, 0.96);  // Cyan = Near Foreground
    vec3 focusCol = vec3(0.14, 0.84, 0.42); // Green = Sharp Focus Plane
    vec3 farCol = vec3(0.98, 0.58, 0.12);   // Amber = Far Background
    float absCoc = abs(centerCoc);
    vec3 col = centerCoc < 0.0
      ? mix(focusCol, nearCol, smoothstep(0.06, 0.85, absCoc))
      : mix(focusCol, farCol,  smoothstep(0.06, 0.85, absCoc));
    fragColor = vec4(col, 1.0);
    return;
  }

  float maxRad = max(uMaxBlurRadius, 1.0);
  float centerRad = abs(centerCoc) * maxRad;
  int samples = clamp(uSampleCount, 8, 48);

  float rot = ign(gl_FragCoord.xy) * TWO_PI;

  // Separate background/focus accumulation and near-foreground overlay for clean silhouettes
  vec3 bgColor = center.rgb;
  float bgWeight = 1.0;

  vec3 fgColor = vec3(0.0);
  float fgWeight = 0.0;
  float fgAlphaAccum = 0.0;

  for (int i = 0; i < 48; i++) {
    if (i >= samples) break;

    float t = (float(i) + 0.5) / float(samples);
    float distPx = sqrt(t) * maxRad;
    float angle = float(i) * GOLDEN_ANGLE + rot;
    vec2 offsetUv = vec2(cos(angle), sin(angle)) * distPx * uTexelSize;

    vec4 s = texture(uColorCocTex, clamp(vUv + offsetUv, vec2(0.001), vec2(0.999)));
    float sCoc = s.a * 2.0 - 1.0;
    float sRad = abs(sCoc) * maxRad;

    float luma = dot(s.rgb, vec3(0.2126, 0.7152, 0.0722));
    float bokehBoost = 1.0 + uBokehHighlight * smoothstep(1.4, 7.5, luma);

    if (sCoc < -0.05) {
      // Near-field foreground: allowed to bleed softly over sharp midground
      float overlap = smoothstep(distPx - 1.1, distPx + 1.1, sRad);
      float w = overlap * bokehBoost;
      fgColor += s.rgb * w;
      fgWeight += w;
      fgAlphaAccum += overlap;
    } else {
      // Far / Midground: strictly clamp radius if sample is behind center pixel (Bleed Guard!)
      float effectiveRad = (sCoc > centerCoc) ? min(sRad, centerRad) : sRad;
      float overlap = smoothstep(distPx - 1.1, distPx + 1.1, effectiveRad);
      float w = overlap * bokehBoost;
      bgColor += s.rgb * w;
      bgWeight += w;
    }
  }

  vec3 resolvedBg = bgColor / max(bgWeight, 1e-4);
  vec3 resolvedFg = fgWeight > 1e-4 ? (fgColor / fgWeight) : resolvedBg;

  // Blend near-foreground bokeh gently over background according to disc coverage
  float fgBlend = clamp(fgAlphaAccum / max(float(samples) * 0.35, 1.0), 0.0, 1.0);
  if (centerCoc < -0.1) {
    fgBlend = max(fgBlend, smoothstep(-0.1, -0.5, centerCoc));
  }
  vec3 finalHdr = mix(resolvedBg, resolvedFg, fgBlend);

  vec3 ldr = tonemapAgX(finalHdr);
  vec3 srgb = pow(clamp(ldr, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, 1.0);
}
