#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uTransmittanceLut;
uniform float uOzoneScale;
uniform float uMieScale;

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
const vec3 GROUND_ALBEDO = vec3(0.16, 0.18, 0.21);

vec2 raySphereIntersect(vec3 ro, vec3 rd, float rad) {
  float b = dot(ro, rd);
  float r = length(ro);
  float c = (r - rad) * (r + rad);
  float d = b * b - c;
  if (d < 0.0) return vec2(-1.0);
  float s = sqrt(d);
  return vec2(-b - s, -b + s);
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

// Pass 2: Hillaire (EGSR 2020) 32x32 Multiple-Scattering LUT (Psi_ms)
// Integrates isotropic 2nd-order in-scattering L_2nd and multi-scatter transfer factor f_ms
// over 64 spherical Fibonacci directions, then sums infinite scattering orders via geometric series:
//   Psi_ms = L_2nd / (1 - f_ms)
void main() {
  float cosSunZenith = clamp(vUv.x * 2.0 - 1.0, -1.0, 1.0);
  float altitude = clamp(vUv.y, 0.0, 1.0) * (R_ATMO - R_EARTH);
  float r0 = R_EARTH + max(altitude, 0.01);

  vec3 ro = vec3(0.0, r0, 0.0);
  vec3 sunDir = vec3(sqrt(max(1.0 - cosSunZenith * cosSunZenith, 0.0)), cosSunZenith, 0.0);

  const int SPHERE_SAMPLES = 64;
  const int RAY_STEPS = 14;
  const float GOLDEN_ANGLE = 2.39996322973;
  const float ISO_PHASE = 1.0 / (4.0 * PI);

  vec3 l2Sum = vec3(0.0);
  vec3 fmsSum = vec3(0.0);

  for (int s = 0; s < SPHERE_SAMPLES; ++s) {
    float y = 1.0 - (float(s) + 0.5) * (2.0 / float(SPHERE_SAMPLES));
    float rad = sqrt(max(1.0 - y * y, 0.0));
    float phi = GOLDEN_ANGLE * float(s);
    vec3 rd = vec3(cos(phi) * rad, y, sin(phi) * rad);

    vec2 atmoHit = raySphereIntersect(ro, rd, R_ATMO);
    vec2 earthHit = raySphereIntersect(ro, rd, R_EARTH);
    float tMax = atmoHit.y;
    bool hitGround = (earthHit.x > 0.0);
    if (hitGround) tMax = min(tMax, earthHit.x);

    float dt = tMax / float(RAY_STEPS);
    vec3 throughput = vec3(1.0);
    vec3 l2 = vec3(0.0);
    vec3 fms = vec3(0.0);

    for (int i = 0; i < RAY_STEPS; ++i) {
      vec3 sp = ro + rd * ((float(i) + 0.5) * dt);
      float r = length(sp);
      float h = max(r - R_EARTH, 0.0);
      vec3 up = sp / r;

      float dR = exp(-h / H_RAYLEIGH);
      float dM = exp(-h / H_MIE);
      float dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0) * uOzoneScale;

      vec3 sigmaS = BETA_R * dR + vec3(BETA_M_SC * uMieScale * dM);
      vec3 sigmaT = BETA_R * dR + vec3(BETA_M_EX * uMieScale * dM) + BETA_OZONE * dO;

      vec3 stepT = exp(-sigmaT * dt);
      vec3 sInt = (sigmaS - sigmaS * stepT) / max(sigmaT, vec3(1e-7));
      fms += throughput * sInt;

      // Check planetary shadow before adding sun transmittance contribution
      vec2 sunGroundHit = raySphereIntersect(sp, sunDir, R_EARTH - 0.05);
      if (sunGroundHit.x < 0.0) {
        float muS = dot(up, sunDir);
        vec3 sunT = sampleTransmittance(r, muS);
        l2 += throughput * sInt * sunT * ISO_PHASE;
      }

      throughput *= stepT;
    }

    // Add Lambertian planetary ground bounce into multi-scattering energy
    if (hitGround) {
      vec3 hitP = ro + rd * tMax;
      vec3 hitUp = normalize(hitP);
      float sunNoL = max(dot(hitUp, sunDir), 0.0);
      vec3 sunT = sampleTransmittance(R_EARTH + 0.01, dot(hitUp, sunDir));
      l2 += throughput * sunT * (GROUND_ALBEDO / PI) * sunNoL;
    }

    l2Sum += l2;
    fmsSum += fms;
  }

  // Average over sphere (integral of dOmega / 4*PI)
  vec3 l2Avg = l2Sum / float(SPHERE_SAMPLES);
  vec3 fmsAvg = fmsSum / float(SPHERE_SAMPLES);

  // Geometric series infinite-order multi-scattering factor Psi_ms
  vec3 psiMS = l2Avg / max(vec3(1.0) - fmsAvg, vec3(0.05));
  fragColor = vec4(psiMS, 1.0);
}
