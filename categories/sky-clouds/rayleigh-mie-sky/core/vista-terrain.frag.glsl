#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vColor;

uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform float uRayleighScale;
uniform float uMieScale;
uniform float uTime;
uniform int uIsLake;

out vec4 fragColor;

const float R_EARTH = 6360.0;
const float R_ATMO  = 6460.0;
const vec3 BETA_R   = vec3(5.802e-3, 13.558e-3, 33.100e-3);
const float BETA_M  = 4.440e-3;
const vec3 BETA_OZ  = vec3(0.650e-3, 1.881e-3, 0.085e-3);

vec3 approxSunTransmittance(vec3 sunDir) {
  float mu = max(sunDir.y, 0.015);
  // Kasten-Young optical airmass approximation
  float airmass = 1.0 / (mu + 0.15 * pow(max(mu * 57.2958 + 3.885, 0.5), -1.253));
  vec3 tau = (BETA_R * uRayleighScale * 8.0 + vec3(BETA_M * uMieScale * 1.2) + BETA_OZ * 15.0) * airmass;
  return exp(-tau) * smoothstep(-0.04, 0.03, sunDir.y);
}

vec3 acesLite(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  float distWorld = length(uCameraPos - vWorldPos);

  vec3 sunT = approxSunTransmittance(L);
  vec3 sunRadiance = sunT * 3.8;
  float dayT = smoothstep(-0.08, 0.25, L.y);
  vec3 skyAmb = mix(vec3(0.015, 0.025, 0.055), vec3(0.18, 0.30, 0.54), dayT) * (0.4 + 0.6 * uRayleighScale);

  vec3 col;
  if (uIsLake == 1) {
    float w1 = sin(vWorldPos.x * 0.42 + uTime * 1.1) * cos(vWorldPos.z * 0.36 - uTime * 0.85);
    float w2 = sin(vWorldPos.x * 0.95 - vWorldPos.z * 0.72 + uTime * 1.6);
    N = normalize(vec3((w1 + w2 * 0.5) * 0.022, 1.0, (w1 - w2 * 0.5) * 0.022));
    vec3 R = reflect(-V, N);
    float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 waterDeep = mix(vec3(0.008, 0.014, 0.026), vec3(0.02, 0.048, 0.088), dayT);
    vec3 horizonGlow = mix(skyAmb * 1.6, sunT * 1.15 + skyAmb, pow(max(dot(R, L) * 0.5 + 0.5, 0.0), 3.0));
    vec3 skyRefl = mix(horizonGlow, skyAmb * 1.15, pow(clamp(R.y, 0.0, 1.0), 0.5));
    float spec = pow(max(dot(R, L), 0.0), 220.0);
    col = mix(waterDeep, skyRefl, fresnel) + sunRadiance * spec * 1.9;
  } else {
    float ndl = max(dot(N, L), 0.0);
    vec3 hemi = mix(vec3(0.02, 0.024, 0.032), skyAmb, N.y * 0.5 + 0.5);
    col = vColor * (sunRadiance * ndl + hemi);
  }

  // Single-scatter Beer-Lambert transmittance along virtual km distance (1 world unit = 0.12 km)
  float distKm = distWorld * 0.12;
  vec3 sigmaExt = BETA_R * uRayleighScale * 0.88 + vec3(BETA_M * uMieScale * 0.78);
  vec3 T = exp(-sigmaExt * distKm);
  float cosV = dot(-V, L);
  vec3 inscatterColor = (skyAmb * 1.45 + sunT * (0.28 + 0.65 * pow(max(cosV, 0.0), 4.0)));
  col = col * T + inscatterColor * (1.0 - T);

  vec3 mapped = acesLite(col);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
