#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec2 vUv;

uniform vec3 uCameraPos;
uniform float uTime;
uniform float uStudioYaw;
uniform float uStudioPitch;
uniform float uFilmThickness;   // nanometers, e.g. 460.0
uniform float uFilmIor;         // dielectric coating IOR, e.g. 1.38
uniform float uRoughness;       // surface roughness 0..0.45
uniform float uDispersion;      // RGB chromatic reflection shift 0..0.05
uniform float uThicknessVar;    // organic coating thickness variation 0..1
uniform float uFilmStrength;    // coating mix 0..1
uniform int uModelMode;         // 0 = Physical Airy (Belcour-Barla), 1 = Stylized Cosine (awesome-ai-art), 2 = Pure Chrome
uniform int uDebugMode;         // 0 = Final, 1 = Iridescence F, 2 = OPD nm, 3 = Studio Env Only, 4 = Fresnel, 5 = Split Physical|Cosine
uniform vec4 uViewportRect;     // x, y, width, height in physical pixels (for split compare)
uniform vec2 uRippleCenter;     // interactive thickness ripple center in world XZ
uniform float uRippleTime;      // seconds since last LMB interaction

out vec4 fragColor;

const float PI = 3.14159265359;

// 3D smooth value noise for uneven vapor-deposited / oil coating thickness
float hash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i + vec3(0, 0, 0)), hash31(i + vec3(1, 0, 0)), f.x),
        mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x),
        mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z
  );
}

float fbm3(vec3 p) {
  return 0.56 * vnoise3(p) + 0.30 * vnoise3(p * 2.07 + 13.1) + 0.14 * vnoise3(p * 4.13 + 27.4);
}

vec3 rotateStudio(vec3 d) {
  float cy = cos(uStudioYaw), sy = sin(uStudioYaw);
  vec3 r1 = vec3(cy * d.x + sy * d.z, d.y, -sy * d.x + cy * d.z);
  float cp = cos(uStudioPitch), sp = sin(uStudioPitch);
  return vec3(r1.x, cp * r1.y - sp * r1.z, sp * r1.y + cp * r1.z);
}

// Zero-texture procedural photography studio (overhead softbox, dual vertical strip diffusers,
// undulating horizon cyclorama accent & dark studio floor) with analytical roughness softening.
vec3 evalStudioEnv(vec3 dirWorld, float rough) {
  vec3 r = normalize(rotateStudio(dirWorld));
  float blur = 0.015 + rough * 0.52;
  float energy = 1.0 / (1.0 + rough * 1.45);

  // Dark studio ambient dome gradient
  vec3 col = mix(vec3(0.025, 0.026, 0.042), vec3(0.18, 0.20, 0.28), smoothstep(-0.35, 0.95, r.y));

  // 1. Overhead main rectangular softbox (warm studio white)
  float topY = smoothstep(0.58 - blur, 0.72 + blur, r.y);
  float topX = smoothstep(0.76 + blur, 0.44 - blur, abs(r.x + 0.08));
  float topZ = smoothstep(0.78 + blur, 0.38 - blur, abs(r.z - 0.12));
  col += vec3(2.35, 2.30, 2.24) * topY * topX * topZ * energy;

  // 2. Left tall vertical strip softbox (cool studio cyan-white)
  float leftStrip = smoothstep(0.11 + blur * 0.75, 0.025, abs(r.x + 0.76))
                  * smoothstep(-0.48 - blur, 0.12 + blur, r.y)
                  * smoothstep(0.85 + blur, 0.45, r.y);
  col += vec3(1.42, 1.60, 1.92) * leftStrip * energy;

  // 3. Right slim accent strip softbox (crisp neutral-warm)
  float rightStrip = smoothstep(0.08 + blur * 0.7, 0.018, abs(r.x - 0.82))
                   * smoothstep(-0.42 - blur, 0.25 + blur, r.y);
  col += vec3(1.18, 1.08, 0.98) * rightStrip * energy;

  // 4. Undulating horizon cyclorama rim band (echoes awesome-ai-art webgl-shaders-3d.glsl)
  float az = atan(r.z, r.x);
  float wave = 0.035 * sin(az * 5.0 + 0.8) + 0.018 * cos(az * 9.0);
  float horizonBand = smoothstep(0.045 + blur * 0.65, 0.0, abs(r.y + 0.06 + wave));
  col += vec3(0.58, 0.66, 0.84) * horizonBand * energy;

  // 5. Rear rim softbox behind teapot so grazing silhouettes always catch bright studio light
  float backSoft = smoothstep(0.42 - blur, 0.72 + blur, -r.z)
                 * smoothstep(0.18 - blur, 0.52 + blur, r.y)
                 * smoothstep(0.86 + blur, 0.50, r.y);
  col += vec3(0.95, 1.02, 1.24) * backSoft * energy;

  // 6. Dark glossy floor hemisphere attenuation
  float floorMask = smoothstep(0.04, -0.35, r.y);
  col = mix(col, vec3(0.018, 0.020, 0.034) + col * 0.16, floorMask);
  return col;
}

// =========================================================================
// Model A: Physical Thin-Film Interference (Belcour & Barla 2017 / KHR_materials_iridescence)
// Exact multi-bounce Airy summation convolved analytically with CIE XYZ -> Linear sRGB
// =========================================================================
vec3 evalSensitivity(float opd, vec3 shift) {
  float phase = 2.0 * PI * opd * 1.0e-9;
  vec3 val = vec3(5.4856e-13, 4.4201e-13, 5.2481e-13);
  vec3 pos = vec3(1.6810e+06, 1.7953e+06, 2.2084e+06);
  vec3 var = vec3(4.3278e+09, 9.3046e+09, 6.6121e+09);

  vec3 xyz = val * sqrt(2.0 * PI * var) * cos(pos * phase + shift) * exp(-var * phase * phase);
  xyz.x += 9.7470e-14 * sqrt(2.0 * PI * 4.5282e+09) * cos(2.2399e+06 * phase + shift.x) * exp(-4.5282e+09 * phase * phase);
  xyz /= 1.0685e-7;

  const mat3 XYZ_TO_REC709 = mat3(
     3.2404542, -0.9692660,  0.0556434,
    -1.5371385,  1.8760108, -0.2040259,
    -0.4985314,  0.0415560,  1.0572252
  );
  return XYZ_TO_REC709 * xyz;
}

float fresnelDielectric(float cosTheta1, float n1, float n2) {
  float sinTheta1Sq = max(0.0, 1.0 - cosTheta1 * cosTheta1);
  float sinTheta2Sq = (n1 / n2) * (n1 / n2) * sinTheta1Sq;
  if (sinTheta2Sq >= 1.0) return 1.0;
  float cosTheta2 = sqrt(max(0.0, 1.0 - sinTheta2Sq));
  float rs = (n1 * cosTheta1 - n2 * cosTheta2) / max(n1 * cosTheta1 + n2 * cosTheta2, 1e-5);
  float rp = (n1 * cosTheta2 - n2 * cosTheta1) / max(n1 * cosTheta2 + n2 * cosTheta1, 1e-5);
  return 0.5 * (rs * rs + rp * rp);
}

// Exact Khronos KHR_materials_iridescence dielectric-to-conductor thin-film Airy model
vec3 fresnel0ToIor(vec3 f0) {
  vec3 sqrtF0 = sqrt(clamp(f0, vec3(0.0), vec3(0.99)));
  return (vec3(1.0) + sqrtF0) / max(vec3(1.0) - sqrtF0, vec3(1e-4));
}

vec3 iorToFresnel0(vec3 transmittedIor, float incidentIor) {
  vec3 r = (transmittedIor - vec3(incidentIor)) / max(transmittedIor + vec3(incidentIor), vec3(1e-4));
  return r * r;
}

vec3 evalIridescencePhysical(float outsideIor, float eta2, float cosTheta1, float thicknessNm, vec3 baseF0, out float opdOut) {
  // Snell's law inside the dielectric thin film
  float sinTheta2Sq = (outsideIor / eta2) * (outsideIor / eta2) * max(0.0, 1.0 - cosTheta1 * cosTheta1);
  float cosTheta2 = sqrt(max(1e-5, 1.0 - sinTheta2Sq));

  // Optical Path Difference (nm)
  float opd = 2.0 * eta2 * thicknessNm * cosTheta2;
  opdOut = opd;

  // Interface 1: air -> dielectric thin film
  float R12 = fresnelDielectric(cosTheta1, outsideIor, eta2);
  float T121 = 1.0 - R12;
  float phi12 = (eta2 < outsideIor) ? 0.0 : PI;
  float phi21 = PI - phi12;

  // Interface 2: dielectric thin film -> metallic substrate (properly accounts for film IOR eta2!)
  vec3 baseIor = fresnel0ToIor(baseF0);
  vec3 R23_f0 = iorToFresnel0(baseIor, eta2);
  vec3 R23 = R23_f0 + (vec3(1.0) - R23_f0) * pow(1.0 - cosTheta2, 5.0);
  vec3 phi23 = mix(vec3(0.0), vec3(PI), step(vec3(eta2), baseIor));

  vec3 phi = vec3(phi21) + phi23;

  // Airy multi-bounce geometric series
  vec3 R123 = clamp(R12 * R23, vec3(1e-5), vec3(0.9999));
  vec3 r123 = sqrt(R123);
  vec3 Rs = (T121 * T121) * R23 / (vec3(1.0) - R123);

  // DC term (m = 0)
  vec3 C0 = vec3(R12) + Rs;
  vec3 I = C0;

  // Harmonic interference orders (m = 1, 2)
  vec3 Cm = Rs - vec3(T121);
  for (int m = 1; m <= 2; m++) {
    Cm *= r123;
    vec3 Sm = 2.0 * evalSensitivity(float(m) * opd, float(m) * phi);
    I += Cm * Sm;
  }

  return max(I, vec3(0.0));
}

// =========================================================================
// Model B: Artistic Cosine Phase Shift (Faithful to awesome-ai-art webgl-shaders-3d.glsl)
// =========================================================================
vec3 filmCosine(float t) {
  return 0.5 + 0.5 * cos(6.2831853 * (t + vec3(0.0, 0.33, 0.67)));
}

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// Thermal false-color ramp for OPD (0..1600 nm)
vec3 turboRamp(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.11, 0.12, 0.38);
  vec3 c1 = vec3(0.08, 0.65, 0.78);
  vec3 c2 = vec3(0.95, 0.85, 0.22);
  vec3 c3 = vec3(0.92, 0.22, 0.14);
  if (t < 0.33) return mix(c0, c1, t / 0.33);
  if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
  return mix(c2, c3, (t - 0.66) / 0.34);
}

void main() {
  vec3 N = normalize(vWorldNorm);
  vec3 V = normalize(uCameraPos - vWorldPos);
  if (dot(N, V) < 0.0) N = -N;
  float NoV = clamp(dot(N, V), 0.001, 1.0);
  vec3 R = reflect(-V, N);

  // Subtle organic coating thickness variation + LMB interactive ripple wave
  float nVar = (fbm3(vWorldPos * 1.15 + vec3(0.0, uTime * 0.06, 0.0)) - 0.5) * 2.0;
  float distR = length(vWorldPos.xz - uRippleCenter);
  float rippleEnv = exp(-uRippleTime * 1.35) * exp(-distR * 0.55);
  float ripple = sin(distR * 6.5 - uRippleTime * 9.0) * rippleEnv * 95.0;
  float localThickness = max(20.0, uFilmThickness + nVar * uThicknessVar * 190.0 + ripple);

  // Determine effective model (Debug Mode 5 splits screen: Left = Physical Airy, Right = Stylized Cosine)
  int activeModel = uModelMode;
  float splitX = (gl_FragCoord.x - uViewportRect.x) / max(uViewportRect.z, 1.0);
  bool onSplitLine = false;
  if (uDebugMode == 5) {
    activeModel = splitX < 0.5 ? 0 : 1;
    onSplitLine = abs(gl_FragCoord.x - (uViewportRect.x + uViewportRect.z * 0.5)) < 1.5;
  }

  // Chromatic reflection lookup across procedural studio softboxes
  vec3 dispAxis = normalize(cross(R, vec3(0.0, 1.0, 0.01)));
  float dShift = uDispersion * (activeModel == 2 ? 0.0 : (0.55 + 0.45 * (1.0 - NoV)));
  vec3 envR = evalStudioEnv(normalize(R + dispAxis * dShift), uRoughness);
  vec3 envG = evalStudioEnv(R, uRoughness);
  vec3 envB = evalStudioEnv(normalize(R - dispAxis * dShift), uRoughness);
  vec3 studioCol = vec3(envR.r, envG.g, envB.b);

  // Subtle ambient occlusion near the studio table contact (y = 0)
  float groundAo = mix(0.42, 1.0, smoothstep(0.0, 0.55, vWorldPos.y));

  // PVD coated titanium-chrome metallic substrate F0 (realistic conductor reflectance for vivid Airy interference)
  vec3 chromeF0 = vec3(0.66, 0.68, 0.72);
  vec3 pureChromeF = vec3(0.92, 0.94, 0.97) + vec3(0.08, 0.06, 0.03) * pow(1.0 - NoV, 5.0);

  float opdNm = 0.0;
  vec3 physF = evalIridescencePhysical(1.0, uFilmIor, NoV, localThickness, chromeF0, opdNm);

  // Stylized cosine iridescence (awesome-ai-art webgl-shaders-3d.glsl)
  float fresStylized = pow(1.0 - NoV, 2.2);
  float phaseStylized = N.y * 0.55 + N.x * 0.35 + fresStylized * 0.85
                      + nVar * uThicknessVar * 0.38
                      + (uFilmThickness - 310.0) * 0.0014
                      + uTime * 0.035;
  vec3 cosTint = filmCosine(phaseStylized);
  vec3 cosRim = filmCosine(phaseStylized + 0.16) * fresStylized * 0.95;

  vec3 filmF = pureChromeF;
  vec3 finalHdr = vec3(0.0);

  if (activeModel == 0) {
    // Physical Belcour-Barla Airy thin film blended by filmStrength
    // Slight chromatic boost preserves spectral richness under ACES Filmic compression
    vec3 physBoost = mix(vec3(dot(physF, vec3(0.2126, 0.7152, 0.0722))), physF, 1.35) * 1.18;
    filmF = mix(pureChromeF, max(physBoost, vec3(0.0)), uFilmStrength);
    vec3 rimShimmer = max(physBoost, vec3(0.0)) * pow(1.0 - NoV, 2.6) * 0.52 * uFilmStrength;
    finalHdr = (studioCol * filmF + rimShimmer) * groundAo;
  } else if (activeModel == 1) {
    // Stylized awesome-ai-art cosine phase model
    filmF = mix(vec3(1.05), cosTint * 1.65, 0.65 * uFilmStrength);
    finalHdr = (studioCol * filmF + cosRim * uFilmStrength) * groundAo;
  } else {
    // Pure chrome baseline
    filmF = pureChromeF;
    finalHdr = studioCol * pureChromeF * groundAo;
  }

  // Diagnostic view outputs
  vec3 outColor = vec3(0.0);
  if (uDebugMode == 1) {
    outColor = activeModel == 1 ? cosTint : clamp(physF * 1.15, 0.0, 1.5);
  } else if (uDebugMode == 2) {
    // Contoured Optical Path Difference heatmap (200..1400 nm with 100 nm iso-contours)
    float iso = 1.0 - smoothstep(0.04, 0.10, abs(fract(opdNm / 100.0) - 0.5));
    outColor = mix(turboRamp((opdNm - 200.0) / 1100.0), vec3(1.0, 0.98, 0.92), iso * 0.45);
  } else if (uDebugMode == 3) {
    outColor = acesFilmic(envG * 0.95);
  } else if (uDebugMode == 4) {
    float fr = pow(1.0 - NoV, 2.5);
    outColor = mix(vec3(0.05, 0.08, 0.16), vec3(0.25, 0.92, 0.95), fr);
  } else {
    // Soft filmic compression preserving metallic highlight saturation
    outColor = acesFilmic(finalHdr * 0.92);
  }

  if (onSplitLine) {
    outColor = vec3(0.95, 0.82, 0.55);
  }

  fragColor = vec4(pow(max(outColor, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
}
