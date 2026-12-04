#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uTransmittanceLut;
uniform sampler2D uMultiScatterLut;
uniform vec3 uSunDir;
uniform float uOzoneScale;
uniform float uMieScale;
uniform float uMultiScatterWeight; // 1.0 = Full Hillaire Multi-Scattering, 0.0 = Single-Scatter Control

out vec4 fragColor;

const float PI = 3.14159265359;
const float R_EARTH = 6360.0;
const float R_ATMO  = 6460.0;
const float H_RAYLEIGH = 8.0;
const float H_MIE      = 1.2;

const vec3 BETA_R     = vec3(5.802e-3, 13.558e-3, 33.100e-3);
const float BETA_M_SC = 3.996e-3;
const float BETA_M_EX = 4.440e-3;
const vec3 BETA_OZONE = vec3(0.650e-3, 1.881e-3, 0.085e-3);

vec2 raySphereIntersect(vec3 ro, vec3 rd, float rad) {
  float b = dot(ro, rd);
  float r = length(ro);
  float c = (r - rad) * (r + rad);
  float d = b * b - c;
  if (d < 0.0) return vec2(-1.0);
  float s = sqrt(d);
  return vec2(-b - s, -b + s);
}

float rayleighPhase(float cosTheta) {
  return (3.0 / (16.0 * PI)) * (1.0 + cosTheta * cosTheta);
}

float miePhaseHG(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return (1.0 - g2) / (4.0 * PI * denom * sqrt(denom));
}

vec3 sampleTransmittance(float r, float cosZenith) {
  float H = sqrt((R_ATMO - R_EARTH) * (R_ATMO + R_EARTH));
  float rho = sqrt(max((r - R_EARTH) * (r + R_EARTH), 0.0));
  float disc = r * r * (cosZenith * cosZenith - 1.0) + R_ATMO * R_ATMO;
  float d = max(0.0, -r * cosZenith + sqrt(max(disc, 0.0)));
  float dMin = R_ATMO - r;
  float dMax = rho + H;
  float u = clamp((d - dMin) / max(dMax - dMin, 1e-5), 0.5 / 256.0, 1.0 - 0.5 / 256.0);
  float v = clamp(rho / H, 0.5 / 64.0, 1.0 - 0.5 / 64.0);
  return textureLod(uTransmittanceLut, vec2(u, v), 0.0).rgb;
}

vec3 sampleMultiScatter(float h, float cosSunZenith) {
  float u = clamp(cosSunZenith * 0.5 + 0.5, 0.5 / 32.0, 1.0 - 0.5 / 32.0);
  float v = clamp(h / (R_ATMO - R_EARTH), 0.5 / 32.0, 1.0 - 0.5 / 32.0);
  return textureLod(uMultiScatterLut, vec2(u, v), 0.0).rgb;
}

// Pass 3: Hillaire (EGSR 2020) 192x108 Sky-View LUT
// Non-linear latitude mapping (sign(v) * v^2) concentrates texel resolution tightly along the horizon!
// NOTE: Sun disk is intentionally NOT baked here (composited analytically in full-res pass to avoid blurring).
void main() {
  float lon = vUv.x * 2.0 * PI;
  // Non-linear horizon-concentrated latitude in [-PI/2, +PI/2]
  float adjV = (vUv.y < 0.5)
    ? -pow(1.0 - 2.0 * vUv.y, 2.0)
    :  pow(2.0 * vUv.y - 1.0, 2.0);
  float lat = adjV * (PI * 0.5);

  float cosLat = cos(lat);
  vec3 rd = normalize(vec3(cosLat * sin(lon), sin(lat), cosLat * cos(lon)));
  vec3 sunDir = normalize(uSunDir);

  vec3 ro = vec3(0.0, R_EARTH + 0.8, 0.0);
  vec2 atmoHit = raySphereIntersect(ro, rd, R_ATMO);
  vec2 earthHit = raySphereIntersect(ro, rd, R_EARTH);
  float tMax = atmoHit.y;
  if (earthHit.x > 0.0) tMax = min(tMax, earthHit.x);

  const int STEPS = 24;
  float cosTheta = dot(rd, sunDir);
  float pR = rayleighPhase(cosTheta);
  float pM = miePhaseHG(cosTheta, 0.80);

  vec3 totalScat = vec3(0.0);
  vec3 throughput = vec3(1.0);

  // Quadratic non-uniform step distribution gives extra density near camera / horizon
  float tPrev = 0.0;
  for (int i = 0; i < STEPS; ++i) {
    float tFrac = (float(i) + 1.0) / float(STEPS);
    float tNext = tMax * (tFrac * tFrac);
    float dt = max(tNext - tPrev, 1e-4);
    float tMid = 0.5 * (tPrev + tNext);
    tPrev = tNext;

    vec3 sp = ro + rd * tMid;
    float r = length(sp);
    float h = max(r - R_EARTH, 0.0);
    vec3 up = sp / r;

    float dR = exp(-h / H_RAYLEIGH);
    float dM = exp(-h / H_MIE);
    float dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0) * uOzoneScale;

    vec3 sigmaR = BETA_R * dR;
    vec3 sigmaM = vec3(BETA_M_SC * uMieScale * dM);
    vec3 sigmaS = sigmaR + sigmaM;
    vec3 sigmaT = sigmaR + vec3(BETA_M_EX * uMieScale * dM) + BETA_OZONE * dO;

    float muS = dot(up, sunDir);
    vec3 sunT = sampleTransmittance(r, muS);
    // Smooth planetary shadow test
    vec2 earthShadow = raySphereIntersect(sp, sunDir, R_EARTH - 0.05);
    float shadowVis = (earthShadow.x > 0.0) ? 0.0 : 1.0;

    vec3 singleS = (sigmaR * pR + sigmaM * pM) * sunT * shadowVis;
    // Infinite-order isotropic multi-scattering contribution from 32x32 Psi_ms LUT!
    vec3 multiS = sigmaS * sampleMultiScatter(h, muS) * uMultiScatterWeight;
    vec3 S = singleS + multiS;

    vec3 stepT = exp(-sigmaT * dt);
    vec3 stepInt = (S - S * stepT) / max(sigmaT, vec3(1e-7));
    totalScat += throughput * stepInt;
    throughput *= stepT;
  }

  // Solar extraterrestrial illuminance (linear HDR)
  fragColor = vec4(totalScat * 24.0, 1.0);
}
