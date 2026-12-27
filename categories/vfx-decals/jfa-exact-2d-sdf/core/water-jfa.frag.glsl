precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec2 vGridUv;

out vec4 fragColor;

uniform sampler2D uJfaTex;
uniform sampler2D uMaskTex;
uniform vec2 uRes;
uniform vec2 uVpOrigin;
uniform float uTime;
uniform float uWorldHalfExtent;
uniform float uRippleRange;
uniform float uWaveFreq;
uniform float uWaveSpeed;
uniform float uNoiseWarp;
uniform int uPalette;     // 0: Turquoise Aqua (0:49), 1: Electric Ice-Blue (0:00), 2: Warm Gold (0:35), 3: Neon Magenta (0:39)
uniform int uViewMode;    // 0: Full JFA Ripples, 1: Split JFA Exact vs Mip Approx, 2: Exact SDF Isolines, 3: Voronoi Seeds & Gradients, 4: JFA Step Convergence

const float GRID_N = 256.0;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * noise2(p);
    p = rot * p * 2.07 + vec2(11.3, 5.7);
    a *= 0.5;
  }
  return v;
}

// High-frequency pinpoint sparkle dots (1-2px crisp glints inside ripple band, zero blurry polka dots!)
float sparkleDots(vec2 p, float t) {
  vec2 i = floor(p);
  vec2 f = fract(p) - 0.5;
  vec2 rnd = hash22(i);
  if (rnd.x < 0.58) return 0.0;
  vec2 center = (rnd - 0.5) * 0.68;
  center += vec2(sin(t * 2.1 + rnd.y * 12.0), cos(t * 1.7 + rnd.x * 10.0)) * 0.12;
  float d = length(f - center);
  float twinkle = 0.55 + 0.45 * sin(t * 4.5 + rnd.x * 31.4);
  return smoothstep(0.11, 0.02, d) * twinkle;
}

// Evaluate exact signed distance at an integer JFA grid texel (never interpolates raw seed coordinates!)
float evalTexelSignedDistUv(ivec2 tc) {
  ivec2 c = clamp(tc, ivec2(0), ivec2(255));
  vec4 jfa = texelFetch(uJfaTex, c, 0);
  vec2 centerUv = (vec2(c) + 0.5) / GRID_N;
  float dOut = (jfa.x >= 0.0) ? length(centerUv - jfa.xy) : 1.0;
  float dIn  = (jfa.z >= 0.0) ? length(centerUv - jfa.zw) : 0.0;
  return dOut - dIn;
}

// Bilinearly interpolate the SCALAR Euclidean distance across 2x2 JFA texels + compute smooth C1 gradient!
float sampleSmoothJfaSdf(vec2 uv, out vec2 outSmoothGrad) {
  vec2 p = uv * GRID_N - 0.5;
  ivec2 i0 = ivec2(floor(p));
  vec2 f = fract(p);

  float d00 = evalTexelSignedDistUv(i0);
  float d10 = evalTexelSignedDistUv(i0 + ivec2(1, 0));
  float d01 = evalTexelSignedDistUv(i0 + ivec2(0, 1));
  float d11 = evalTexelSignedDistUv(i0 + ivec2(1, 1));

  float dx0 = mix(d00, d10, f.x);
  float dx1 = mix(d01, d11, f.x);
  float d = mix(dx0, dx1, f.y);

  float gx = mix(d10 - d00, d11 - d01, f.y);
  float gy = mix(d01 - d00, d11 - d10, f.x);
  vec2 g = vec2(gx, gy);
  float glen = length(g);
  outSmoothGrad = (glen > 1e-6) ? (g / glen) : vec2(0.0, 1.0);
  return d;
}

// Fast 9-tap binomial filter on coarse Mipmap levels for direct A/B comparison in View 1
float sampleBinomialMip(vec2 uv, float lod) {
  float texel = exp2(lod) / GRID_N;
  float c  = textureLod(uMaskTex, uv, lod).r * 0.25;
  float l  = textureLod(uMaskTex, uv + vec2(-texel, 0.0), lod).r * 0.125;
  float r  = textureLod(uMaskTex, uv + vec2( texel, 0.0), lod).r * 0.125;
  float u  = textureLod(uMaskTex, uv + vec2(0.0,  texel), lod).r * 0.125;
  float d  = textureLod(uMaskTex, uv + vec2(0.0, -texel), lod).r * 0.125;
  float lu = textureLod(uMaskTex, uv + vec2(-texel,  texel), lod).r * 0.0625;
  float ru = textureLod(uMaskTex, uv + vec2( texel,  texel), lod).r * 0.0625;
  float ld = textureLod(uMaskTex, uv + vec2(-texel, -texel), lod).r * 0.0625;
  float rd = textureLod(uMaskTex, uv + vec2( texel, -texel), lod).r * 0.0625;
  return c + l + r + u + d + lu + ru + ld + rd;
}

float evalMipApproxDist(vec2 uv) {
  float m = sampleBinomialMip(uv, 2.0) * 0.28
          + sampleBinomialMip(uv, 3.2) * 0.30
          + sampleBinomialMip(uv, 4.4) * 0.24
          + sampleBinomialMip(uv, 5.4) * 0.18;
  float mask0 = textureLod(uMaskTex, uv, 0.0).r;
  if (mask0 > 0.5) return 0.0;
  float norm = 1.0 - clamp(pow(clamp(m * 1.65, 0.0, 1.0), 0.58), 0.0, 1.0);
  return norm * uRippleRange * 1.18;
}

void getPalette(int p, out vec3 waterBg, out vec3 glowMid, out vec3 filamentCore) {
  // Clean uniform deep royal-navy cobalt water plane matching BV1xwgp6iE4k (#031976)
  waterBg = vec3(0.012, 0.098, 0.462);
  if (p == 1) {
    // Electric Ice-Blue (0:00 - 0:31 of BV1xwgp6iE4k)
    glowMid = vec3(0.08, 0.72, 1.0);
    filamentCore = vec3(0.84, 0.98, 1.0);
  } else if (p == 2) {
    // Warm Amber Gold (0:35 of BV1xwgp6iE4k)
    glowMid = vec3(1.0, 0.76, 0.18);
    filamentCore = vec3(1.0, 0.98, 0.82);
  } else if (p == 3) {
    // Neon Magenta (0:39 of BV1xwgp6iE4k)
    glowMid = vec3(1.0, 0.24, 0.82);
    filamentCore = vec3(1.0, 0.88, 0.98);
  } else {
    // Default 0: Luminous Turquoise Aqua (0:49 final_step_92.png of BV1xwgp6iE4k!)
    glowMid = vec3(0.05, 0.95, 0.72);
    filamentCore = vec3(0.84, 1.0, 0.94);
  }
}

void main() {
  vec2 screenUv = (gl_FragCoord.xy - uVpOrigin) / max(vec2(1.0), uRes);
  vec2 uv = vGridUv;
  float worldSpan = 2.0 * uWorldHalfExtent;
  vec2 clampedUv = clamp(uv, 0.002, 0.998);

  vec2 smoothGrad;
  float signedDistUv = sampleSmoothJfaSdf(clampedUv, smoothGrad);
  float signedWorldDist = signedDistUv * worldSpan;
  float distOutWorld = max(0.0, signedWorldDist);

  vec4 jfaRaw = texture(uJfaTex, clampedUv);
  float inBounds = step(0.004, uv.x) * step(uv.x, 0.996) * step(0.004, uv.y) * step(uv.y, 0.996);

  // Diagnostic View 2: Exact Signed Euclidean SDF Isolines
  if (uViewMode == 2) {
    float d = signedWorldDist;
    vec3 col = (d > 0.0)
      ? mix(vec3(0.08, 0.84, 0.88), vec3(0.015, 0.095, 0.42), clamp(d / max(0.5, uRippleRange * 1.6), 0.0, 1.0))
      : mix(vec3(1.0, 0.56, 0.18), vec3(0.52, 0.12, 0.08), clamp(-d / 1.2, 0.0, 1.0));
    float fw = max(0.008, fwidth(d));
    float iso = 1.0 - smoothstep(0.0, fw * 2.2 + 0.016, abs(fract(d * 2.8 - 0.5) - 0.5) / 2.8);
    float zeroLine = 1.0 - smoothstep(0.0, fw * 2.4 + 0.014, abs(d));
    col = mix(col, vec3(0.95, 0.99, 1.0), iso * 0.65);
    col = mix(col, vec3(1.0, 0.96, 0.35), zeroLine);
    fragColor = vec4(col * mix(0.45, 1.0, inBounds), 1.0);
    return;
  }

  // Diagnostic View 3: JFA Nearest-Seed Voronoi Partition + Outward Smooth Gradient Field
  if (uViewMode == 3) {
    vec2 seed = (jfaRaw.x >= 0.0) ? jfaRaw.xy : vec2(0.0);
    vec3 seedCol = vec3(seed.x, seed.y, 0.5 + 0.5 * sin((seed.x + seed.y) * 18.0));
    float seam = clamp(length(fwidth(seed)) * 18.0, 0.0, 1.0);
    vec3 gradViz = vec3(smoothGrad * 0.5 + 0.5, 0.65);
    vec3 col = mix(seedCol * 0.55 + gradViz * 0.45, vec3(1.0, 0.92, 0.35), seam);
    if (signedWorldDist < 0.0) col = vec3(0.14, 0.16, 0.22);
    fragColor = vec4(col * mix(0.35, 1.0, inBounds), 1.0);
    return;
  }

  // Diagnostic View 4: JFA Convergence View
  if (uViewMode == 4) {
    bool validSeed = (jfaRaw.x >= 0.0);
    float d = validSeed ? distOutWorld : 99.0;
    float rings = smoothstep(0.35, 0.92, sin(d * 10.0 - uTime * 2.5) * 0.5 + 0.5);
    float falloff = exp(-d * 0.75);
    vec3 col = validSeed
      ? mix(vec3(0.015, 0.10, 0.42), vec3(0.10, 0.95, 0.88), rings * falloff)
      : vec3(0.20, 0.03, 0.08);
    if (signedWorldDist < 0.0) col = vec3(0.85, 0.88, 0.94);
    fragColor = vec4(col, 1.0);
    return;
  }

  bool rightMipApprox = (uViewMode == 1 && screenUv.x > 0.5);
  float activeDist = rightMipApprox ? evalMipApproxDist(clampedUv) : distOutWorld;

  vec3 waterCol, glowMid, filamentCore;
  getPalette(uPalette, waterCol, glowMid, filamentCore);

  if (inBounds > 0.5) {
    float dNorm = activeDist / max(0.20, uRippleRange);
    if (dNorm < 1.35) {
      // Two counter-drifting domain-warp FBM fields create silky, intertwined electric-water tendrils ("磁暴线圈" look!)
      vec2 p = vWorldPos.xz;
      vec2 tang = vec2(-smoothGrad.y, smoothGrad.x);

      float nA = fbm2(p * 1.95 + vec2(uTime * 0.42, -uTime * 0.31) + tang * 0.28);
      float nB = fbm2(p * 3.15 + vec2(-uTime * 0.52, uTime * 0.38) + vec2(nA * 1.35, -nA * 1.10));
      float nC = fbm2(p * 5.20 - vec2(uTime * 0.65, uTime * 0.48));

      // Warp distance differently for 3 overlapping filamentous silk ribbons so threads braid & pinch cleanly!
      float warpScale = uNoiseWarp * smoothstep(0.0, 0.14, dNorm);
      float d1 = activeDist + (nA - 0.5) * warpScale * 0.88 + (nB - 0.5) * warpScale * 0.45;
      float d2 = activeDist + (nB - 0.5) * warpScale * 1.15 - (nA - 0.5) * warpScale * 0.35;
      float d3 = activeDist + (nC - 0.5) * warpScale * 0.72 + (nA - 0.5) * warpScale * 0.55;

      float env = smoothstep(1.12, 0.06, dNorm) * smoothstep(0.0, 0.025, dNorm);
      float speedPhase = uTime * uWaveSpeed * 3.2;

      // Razor-sharp filamentous ridge lines: 1.0 - abs(sin(...)) raised to crisp powers -> silky glowing threads!
      float ph1 = d1 * uWaveFreq * 6.28318 - speedPhase;
      float r1 = 1.0 - abs(sin(ph1 * 0.5));
      float thread1Glow = pow(r1, 5.5) * smoothstep(0.18, 0.72, nA * 0.8 + 0.22);
      float thread1Core = pow(r1, 22.0) * smoothstep(0.32, 0.78, nB * 0.7 + 0.32);

      // Intertwined secondary thinner caustic silk strand (different frequency & phase)
      float ph2 = d2 * (uWaveFreq * 1.42) * 6.28318 - speedPhase * 1.18 + 1.4;
      float r2 = 1.0 - abs(sin(ph2 * 0.5));
      float thread2Glow = pow(r2, 7.0) * smoothstep(0.28, 0.78, nB * 0.85 + 0.18);
      float thread2Core = pow(r2, 26.0) * smoothstep(0.42, 0.84, nC * 0.75 + 0.25);

      // Outer wispy electric tendril thread fading softly at outer perimeter
      float ph3 = d3 * (uWaveFreq * 0.88) * 6.28318 - speedPhase * 0.85 + 2.6;
      float r3 = 1.0 - abs(sin(ph3 * 0.5));
      float thread3Glow = pow(r3, 8.5) * smoothstep(0.34, 0.82, nC) * smoothstep(0.12, 0.45, dNorm);

      // Delicate tight contact filament hugging d == 0 (crisp & thin, NO fat blown-out white block!)
      float contactLine = exp(-activeDist * (16.0 / max(0.35, uRippleRange * 0.75))) * (0.42 + 0.58 * nB);
      // Soft translucent turquoise sheen strictly inside the ripple band
      float aura = smoothstep(0.95, 0.02, dNorm) * (0.14 + 0.22 * nA) * smoothstep(0.22, 0.78, nB * 0.65 + 0.35);

      // Pinpoint crisp glowing sparkles dancing along the filamentous band (1-2px glints!)
      float sp1 = sparkleDots(p * 4.8 + vec2(uTime * 0.25, -uTime * 0.18), uTime);
      float sp2 = sparkleDots(p * 8.2 + vec2(-uTime * 0.32, uTime * 0.24) + 19.4, uTime * 1.3);
      float sparks = (sp1 + sp2 * 0.75) * smoothstep(1.05, 0.08, dNorm) * (0.35 + 0.65 * (thread1Glow + thread2Glow));

      // Combine: clean deep royal cobalt + crisp turquoise filaments + white-hot filament cores + pinpoint glints!
      vec3 midGlow = glowMid * (
        aura * 0.84 +
        contactLine * 0.68 +
        (thread1Glow * 0.92 + thread2Glow * 0.66 + thread3Glow * 0.48) * env
      );
      vec3 hotCore = filamentCore * (
        contactLine * 0.32 +
        (thread1Core * 1.05 + thread2Core * 0.78) * env +
        sparks * 1.15
      );

      waterCol += midGlow + hotCore;
    }
  }

  if (uViewMode == 1 && abs(screenUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) {
    waterCol = vec3(0.95, 0.98, 1.0);
  }

  // Gentle saturation-safe shoulder so thin white-hot filaments sparkle crisply over deep cobalt
  waterCol = waterCol / (1.0 + max(vec3(0.0), waterCol - 1.05) * 0.42);
  fragColor = vec4(waterCol, 1.0);
}
