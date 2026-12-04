#version 300 es
precision highp float;

in vec2 vUv;

uniform float uOzoneScale;
uniform float uMieScale;

out vec4 fragColor;

const float R_EARTH = 6360.0; // km
const float R_ATMO  = 6460.0; // km
const float H_RAYLEIGH = 8.0;
const float H_MIE      = 1.2;

const vec3 BETA_R     = vec3(5.802e-3, 13.558e-3, 33.100e-3);
const float BETA_M_EX = 4.440e-3;
const vec3 BETA_OZONE = vec3(0.650e-3, 1.881e-3, 0.085e-3);

// Pass 1: Bruneton (2008) / Hillaire (EGSR 2020) 256x64 Transmittance LUT
// Parameterizes (altitude r, sun/view zenith cosTheta) with horizon-dense mapping so optical depth
// near the planetary horizon retains high precision at only 256x64 texels.
void main() {
  float H = sqrt((R_ATMO - R_EARTH) * (R_ATMO + R_EARTH));
  float rho = H * vUv.y;
  float r = sqrt(rho * rho + R_EARTH * R_EARTH);

  float dMin = R_ATMO - r;
  float dMax = rho + H;
  float d = dMin + vUv.x * (dMax - dMin);
  float cosZenith = (d <= 1e-5) ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);

  vec3 ro = vec3(0.0, r, 0.0);
  vec3 rd = vec3(sqrt(max(1.0 - cosZenith * cosZenith, 0.0)), cosZenith, 0.0);

  // Midpoint quadrature integration (40 steps -> exact smooth optical depth)
  const int STEPS = 40;
  float dt = d / float(STEPS);
  vec3 optDepth = vec3(0.0);

  for (int i = 0; i < STEPS; ++i) {
    vec3 p = ro + rd * ((float(i) + 0.5) * dt);
    float h = max(length(p) - R_EARTH, 0.0);
    float dR = exp(-h / H_RAYLEIGH);
    float dM = exp(-h / H_MIE);
    float dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0) * uOzoneScale;
    optDepth += vec3(dR, dM, dO) * dt;
  }

  vec3 tau = BETA_R * optDepth.x
           + vec3(BETA_M_EX * uMieScale) * optDepth.y
           + BETA_OZONE * optDepth.z;
  fragColor = vec4(exp(-tau), 1.0);
}
