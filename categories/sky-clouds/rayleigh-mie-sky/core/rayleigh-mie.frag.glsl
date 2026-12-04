#version 300 es
precision highp float;

in vec3 vRayDir;

uniform vec3 uSunDir;
uniform float uRayleighScale;
uniform float uMieScale;
uniform float uMieG;
uniform int uOzoneEnabled;
uniform int uViewSteps;

out vec4 fragColor;

const float PI = 3.14159265359;
const float R_EARTH = 6360.0; // km
const float R_ATMO  = 6460.0; // km (100 km atmosphere shell)
const float H_RAYLEIGH = 8.0; // km
const float H_MIE      = 1.2; // km

// Physical scattering/absorption coefficients at sea level (km^-1, Hillaire EGSR 2020 / Bruneton 2008)
const vec3 BETA_R = vec3(5.802e-3, 13.558e-3, 33.100e-3);
const float BETA_M_SCAT = 3.996e-3;
const float BETA_M_EXT  = 4.440e-3;
const vec3 BETA_OZONE   = vec3(0.650e-3, 1.881e-3, 0.085e-3);

vec2 raySphereIntersect(vec3 ro, vec3 rd, float rad) {
  float b = dot(ro, rd);
  // Factored (r - rad)*(r + rad) avoids FP32 catastrophic cancellation near R_EARTH = 6360 km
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

// Cornette-Shanks / Henyey-Greenstein Mie forward-scattering phase
float miePhaseHG(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return (1.0 - g2) / (4.0 * PI * denom * sqrt(denom));
}

// Returns (rayleighDensity, mieDensity, ozoneDensity) at altitude h (km)
vec3 atmosphereDensity(float h) {
  float dR = exp(-max(h, 0.0) / H_RAYLEIGH);
  float dM = exp(-max(h, 0.0) / H_MIE);
  float dO = (uOzoneEnabled == 1) ? max(0.0, 1.0 - abs(h - 25.0) / 15.0) : 0.0;
  return vec3(dR, dM, dO);
}

// Compute transmittance along ray from p toward sunDir using 4 midpoint quadrature steps
vec3 computeSunTransmittance(vec3 p, vec3 sunDir) {
  // Check planet shadow occlusion
  vec2 earthHit = raySphereIntersect(p, sunDir, R_EARTH - 0.05);
  if (earthHit.x > 0.0) return vec3(0.0);

  vec2 atmoHit = raySphereIntersect(p, sunDir, R_ATMO);
  float tMax = max(atmoHit.y, 0.0);
  float dt = tMax * 0.25;

  vec3 optDepth = vec3(0.0);
  for (int i = 0; i < 4; ++i) {
    vec3 sp = p + sunDir * ((float(i) + 0.5) * dt);
    float h = length(sp) - R_EARTH;
    optDepth += atmosphereDensity(h) * dt;
  }
  vec3 tau = BETA_R * uRayleighScale * optDepth.x
           + vec3(BETA_M_EXT * uMieScale) * optDepth.y
           + BETA_OZONE * optDepth.z;
  return exp(-tau);
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

vec3 acesLite(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 rd = normalize(vRayDir);
  vec3 sunDir = normalize(uSunDir);

  // Camera perched at alpine overlook altitude 0.8 km above Earth surface
  vec3 ro = vec3(0.0, R_EARTH + 0.8, 0.0);

  vec2 atmoHit = raySphereIntersect(ro, rd, R_ATMO);
  vec2 earthHit = raySphereIntersect(ro, rd, R_EARTH);
  float tMax = atmoHit.y;
  bool hitEarth = (earthHit.x > 0.0);
  if (hitEarth) tMax = min(tMax, earthHit.x);

  int steps = clamp(uViewSteps, 6, 16);
  float dt = tMax / float(steps);

  float cosTheta = dot(rd, sunDir);
  float pR = rayleighPhase(cosTheta);
  float pM = miePhaseHG(cosTheta, clamp(uMieG, 0.3, 0.96));

  vec3 totalInscatter = vec3(0.0);
  vec3 viewTransmittance = vec3(1.0);

  for (int i = 0; i < 16; ++i) {
    if (i >= steps) break;
    float t = (float(i) + 0.5) * dt;
    vec3 sp = ro + rd * t;
    float h = length(sp) - R_EARTH;

    vec3 dens = atmosphereDensity(h);
    vec3 sigmaR = BETA_R * uRayleighScale * dens.x;
    vec3 sigmaM = vec3(BETA_M_SCAT * uMieScale * dens.y);
    vec3 sigmaExt = sigmaR + vec3(BETA_M_EXT * uMieScale * dens.y) + BETA_OZONE * dens.z;

    vec3 sunT = computeSunTransmittance(sp, sunDir);
    vec3 S = (sigmaR * pR + sigmaM * pM) * sunT;

    // Exact analytical step integration (Hillaire 2020): (S - S * exp(-sigma*dt)) / sigma
    // Prevents banding and energy error on coarse step counts!
    vec3 stepT = exp(-sigmaExt * dt);
    vec3 stepInt = (S - S * stepT) / max(sigmaExt, vec3(1e-7));

    totalInscatter += viewTransmittance * stepInt;
    viewTransmittance *= stepT;
  }

  // Solar extraterrestrial illuminance scaled for linear HDR
  vec3 sky = totalInscatter * 24.0;

  // Artistic sun disk (~1.6 deg diameter for clear comparison; physical solar diameter = 0.53 deg / 0.0046 rad half-angle)
  if (!hitEarth) {
    float sunCosHalfAngle = cos(0.0145);
    float disk = smoothstep(sunCosHalfAngle - 0.0004, sunCosHalfAngle + 0.00015, cosTheta);
    sky += viewTransmittance * disk * 55.0;

    // Faint night stars attenuated by upper atmosphere when sun dips below horizon
    float nightT = 1.0 - smoothstep(-0.12, 0.04, sunDir.y);
    if (nightT > 0.01 && rd.y > 0.02) {
      vec3 cell = floor(rd * 260.0);
      float rnd = hash31(cell);
      float star = smoothstep(0.9965, 0.9998, rnd);
      sky += vec3(0.78, 0.88, 1.0) * star * viewTransmittance * nightT * 1.4;
    }
  } else {
    // Ground nadir scatter floor
    sky += viewTransmittance * vec3(0.03, 0.035, 0.045) * max(sunDir.y, 0.05);
  }

  // ACES tonemap + sRGB encode for WebGL2 default framebuffer (OMIT in Unity URP Linear HDR pipeline!)
  vec3 mapped = acesLite(sky);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
