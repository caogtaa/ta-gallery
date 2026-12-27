precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vLocalPos;
in vec3 vWorldNormal;
in vec3 vWorldTangent;
in vec2 vUv;
in float vPart;

layout(location = 0) out vec4 outDiffuseSss;  // RGB = Direct diffuse irradiance (enters 5S blur on skin), A = skinMask
layout(location = 1) out vec4 outSpecHair;    // RGB = Unblurred Dual-Lobe GGX Pores + Kajiya-Kay Hair + Eyes, A = hairMask

uniform vec3 uCamPos;
uniform vec3 uKeyLightDir;   // Warm golden-amber front-left key (interactive LMB orbit!)
uniform vec3 uRimLightDir;   // Cool sapphire right rim/fill
uniform float uPoreStrength;
uniform float uSkinRoughness;
uniform float uHairShift1;
uniform float uHairShift2;
uniform float uHairSpecGain;
uniform int uViewMode;

const float PI = 3.14159265;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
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

// Trowbridge-Reitz GGX Microfacet Specular BRDF (Dual-Lobe for oily pores + dry stratum corneum!)
float evalGgxSpec(vec3 N, vec3 V, vec3 L, float rough, float F0) {
  float ndl = max(0.0, dot(N, L));
  float ndv = max(1e-4, dot(N, V));
  if (ndl <= 0.0) return 0.0;
  vec3 H = normalize(L + V);
  float ndh = max(0.0, dot(N, H));
  float vdh = max(0.0, dot(V, H));
  float a = max(0.04, rough * rough);
  float a2 = a * a;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * denom * denom);
  float k = (rough + 1.0);
  k = (k * k) / 8.0;
  float G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
  float F = F0 + (1.0 - F0) * pow(1.0 - vdh, 5.0);
  return (D * G * F) / (4.0 * ndv * ndl + 1e-4) * ndl;
}

// Kajiya-Kay / Marschner Shifted Tangent Strand Specular Lobe
float evalHairStrandSpec(vec3 T, vec3 N, vec3 V, vec3 L, float shift, float exponent) {
  vec3 Ts = normalize(T + N * shift);
  vec3 H = normalize(L + V);
  float dotTH = dot(Ts, H);
  float sinTH = sqrt(max(0.0, 1.0 - dotTH * dotTH));
  float dirAtten = smoothstep(-1.0, 0.0, dotTH);
  return dirAtten * pow(sinTH, exponent);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 Tstrand = normalize(vWorldTangent - N * dot(vWorldTangent, N) + vec3(1e-5, 0.0, 0.0));
  vec3 B = normalize(cross(N, Tstrand));
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 Lkey = normalize(uKeyLightDir);
  vec3 Lrim = normalize(uRimLightDir);

  // Split-temperature studio lighting matching #57 (warm golden-amber left key + cool sapphire right rim!)
  vec3 keyCol = vec3(1.52, 1.16, 0.86);
  vec3 rimCol = vec3(0.32, 0.60, 1.32);
  vec3 ambCol = mix(vec3(0.07, 0.08, 0.14), vec3(0.18, 0.14, 0.15), N.y * 0.5 + 0.5);

  int part = int(floor(vPart + 0.5));

  // === PART 2: Glossy Realistic Emerald-Hazel Eyes (protected from 5S skin blur!) ===
  if (part == 2) {
    float side = (vLocalPos.x < 0.0) ? -1.0 : 1.0;
    vec2 e = (vLocalPos.xy - vec2(side * 0.075, 0.184)) / 0.022;
    float r = length(e);
    vec3 sclera = vec3(0.84, 0.80, 0.78);
    vec3 iris = mix(vec3(0.12, 0.44, 0.28), vec3(0.04, 0.14, 0.10), smoothstep(0.15, 0.65, r));
    iris = mix(iris, vec3(0.015, 0.02, 0.02), 1.0 - smoothstep(0.22, 0.34, r));
    vec3 eyeCol = mix(sclera, iris, 1.0 - smoothstep(0.56, 0.66, r));
    float spec = evalGgxSpec(N, V, Lkey, 0.08, 0.05) * 2.2 + evalGgxSpec(N, V, Lrim, 0.10, 0.05) * 1.1;
    outDiffuseSss = vec4(eyeCol * (ambCol + keyCol * max(0.0, dot(N, Lkey)) * 0.8), 0.0);
    outSpecHair   = vec4(vec3(1.0, 0.96, 0.90) * spec, 0.0);
    return;
  }

  // === PART 3: Dark Charcoal Velvet Studio Collar ===
  if (part == 3) {
    float ndl = max(0.0, dot(N, Lkey));
    float ndr = max(0.0, dot(N, Lrim));
    outDiffuseSss = vec4(vec3(0.035, 0.038, 0.048) * (ambCol + keyCol * ndl + rimCol * ndr * 0.6), 0.0);
    outSpecHair   = vec4(vec3(0.0), 0.0);
    return;
  }

  // === PART 1: Flowing Wavy Blonde Hair Locks (Kajiya-Kay / Marschner Dual-Lobe R + TRT!) ===
  if (part == 1) {
    // High-frequency individual strand breakup along ribbon width vUv.y
    float strandWave = sin(vUv.y * 125.0 + noise2(vUv * vec2(12.0, 55.0)) * 4.5);
    float strandNoise = (noise2(vec2(vUv.y * 85.0, vUv.x * 10.0)) - 0.5) * 0.24;
    float strandVar = 0.72 + 0.28 * strandWave;

    // Warm golden-blonde hair albedo darkened slightly near roots & shadow folds
    vec3 hairAlbedo = mix(vec3(0.28, 0.16, 0.06), vec3(0.66, 0.44, 0.19), clamp(vUv.x * 0.65 + 0.30, 0.0, 1.0)) * strandVar;

    // Kajiya-Kay diffuse (sin(T, L)) + soft wrap
    float sinTL_k = sqrt(max(0.0, 1.0 - pow(dot(Tstrand, Lkey), 2.0)));
    float sinTL_r = sqrt(max(0.0, 1.0 - pow(dot(Tstrand, Lrim), 2.0)));
    float ndlVis = clamp(dot(N, Lkey) * 0.7 + 0.35, 0.0, 1.0);
    vec3 hairDiff = hairAlbedo * (ambCol * 0.85 + keyCol * sinTL_k * ndlVis * 0.78 + rimCol * sinTL_r * 0.38);

    // Primary R-lobe: sharp white-gold band shifted toward root (uHairShift1)
    float specR_k = evalHairStrandSpec(Tstrand, N, V, Lkey, uHairShift1 + strandNoise, 92.0) * ndlVis;
    float specR_r = evalHairStrandSpec(Tstrand, N, V, Lrim, uHairShift1 + strandNoise, 64.0);
    // Secondary TRT-lobe: broader warm honey-gold colored sheen shifted toward tip (uHairShift2)
    float specTRT_k = evalHairStrandSpec(Tstrand, N, V, Lkey, uHairShift2 + strandNoise * 1.3, 24.0) * ndlVis;
    float specTRT_r = evalHairStrandSpec(Tstrand, N, V, Lrim, uHairShift2 + strandNoise * 1.3, 20.0);
    float hairFres = pow(1.0 - max(0.0, dot(N, V)), 3.2);

    vec3 hairSpec = (
      vec3(1.12, 1.04, 0.90) * (specR_k * 1.05 + specR_r * 0.38) +
      vec3(1.05, 0.68, 0.24) * (specTRT_k * 1.35 + specTRT_r * 0.62) +
      mix(rimCol, keyCol, 0.45) * hairFres * 0.38
    ) * strandVar * uHairSpecGain;

    if (uViewMode == 3) {
      // Diagnostic View 3: Hair Strand Tangents + Separated R (Cyan) & TRT (Gold) Specular Lobes!
      vec3 viz = (Tstrand * 0.5 + 0.5) * 0.32
               + vec3(0.18, 0.94, 1.0) * specR_k * 1.75
               + vec3(1.0, 0.64, 0.16) * specTRT_k * 1.75;
      outDiffuseSss = vec4(viz, 0.0);
      outSpecHair   = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    if (uViewMode == 4) {
      outDiffuseSss = vec4(hairSpec * 1.35, 0.0);
      outSpecHair   = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }

    outDiffuseSss = vec4(hairDiff, 0.0);
    outSpecHair   = vec4(hairSpec, 1.0);
    return;
  }

  // === PART 0: Realistic Human Skin Shaderball (Micro-Pores + Dual-Lobe GGX + Jimenez 5S Mask = 1.0!) ===
  vec3 skinAlbedo = vec3(0.74, 0.48, 0.36); // Natural warm linear human skin tone
  // Subtle micro-mottling & vascular tone variation across skin dermis
  float mottle = noise2(vLocalPos.xy * 18.0 + vLocalPos.z * 11.0);
  skinAlbedo = mix(skinAlbedo, vec3(0.76, 0.38, 0.30), smoothstep(0.45, 0.85, mottle) * 0.25);

  // Procedural multi-scale skin micro-pores & fine skin grain normal perturbation
  vec2 poreUv = vLocalPos.xy * 65.0 + vec2(vLocalPos.z * 28.0, 0.0);
  float pe = 0.08;
  float p0 = noise2(poreUv) * 0.62 + noise2(poreUv * 2.4) * 0.38;
  float px = noise2(poreUv + vec2(pe, 0.0)) * 0.62 + noise2((poreUv + vec2(pe, 0.0)) * 2.4) * 0.38;
  float py = noise2(poreUv + vec2(0.0, pe)) * 0.62 + noise2((poreUv + vec2(0.0, pe)) * 2.4) * 0.38;
  vec3 Nskin = normalize(N + (B * (p0 - px) + Tstrand * (p0 - py)) * (uPoreStrength * 0.42));

  float ndlKey = max(0.0, dot(Nskin, Lkey));
  float ndlRim = max(0.0, dot(Nskin, Lrim));

  // Thin-ridge backlit subsurface transmission glow (complementing screen-space 2-pass Jimenez 5S!)
  float thinRidge = smoothstep(0.47, 0.54, length(vLocalPos - vec3(-0.66, 0.04, 0.0)));
  float backLight = pow(clamp(dot(V, -(Lkey + N * 0.42)), 0.0, 1.0), 2.6) * (0.28 + thinRidge * 1.45);
  float backRim   = pow(clamp(dot(V, -(Lrim + N * 0.42)), 0.0, 1.0), 2.6) * (0.20 + thinRidge * 0.95);

  vec3 skinDiff = skinAlbedo * (ambCol + keyCol * ndlKey + rimCol * ndlRim * 0.46)
                + vec3(1.05, 0.16, 0.06) * (backLight * 0.58 + backRim * 0.24);

  // Dual-Lobe GGX Skin Specular (oily pore tight lobe + dry stratum corneum broad lobe — NEVER blurred by 5S!)
  float r1 = clamp(uSkinRoughness * 0.54, 0.12, 0.65);
  float r2 = clamp(uSkinRoughness * 1.38, 0.32, 0.90);
  float ggxKey = (evalGgxSpec(Nskin, V, Lkey, r1, 0.028) * 0.72 + evalGgxSpec(Nskin, V, Lkey, r2, 0.028) * 0.28) * (0.72 + 0.56 * p0);
  float ggxRim = evalGgxSpec(Nskin, V, Lrim, r1 * 1.1, 0.028) * 0.78;
  vec3 skinSpec = (keyCol * ggxKey + rimCol * ggxRim) * 0.95;

  if (uViewMode == 3) {
    outDiffuseSss = vec4(vec3(0.07, 0.07, 0.10) * (0.4 + 0.6 * ndlKey), 0.0);
    outSpecHair   = vec4(0.0);
    return;
  }
  if (uViewMode == 4) {
    outDiffuseSss = vec4(vec3(p0 * 0.22) + skinSpec * 2.8, 0.0);
    outSpecHair   = vec4(0.0);
    return;
  }

  // Write Skin Diffuse -> Attachment 0 (skinMask = 1.0 enters Jimenez 5S 2-pass blur!),
  // Write Sharp Dual-Lobe GGX Pores -> Attachment 1 (bypasses 5S blur completely!)
  outDiffuseSss = vec4(skinDiff, 1.0);
  outSpecHair   = vec4(skinSpec, 0.0);
}
