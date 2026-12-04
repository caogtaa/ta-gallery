#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vColor;

uniform sampler2D uTransmittanceLut;
uniform sampler2D uMultiScatterLut;
uniform sampler2D uSkyViewLut;

uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform float uOzoneScale;
uniform float uMieScale;
uniform float uMultiScatterWeight;
uniform int uAerialEnabled;
uniform float uTime;
uniform int uIsLake;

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

vec2 skyDirToLutUv(vec3 dir) {
  float lon = (abs(dir.x) + abs(dir.z) > 1e-5) ? atan(dir.x, dir.z) : 0.0;
  float u = fract(lon / (2.0 * PI));
  float lat = asin(clamp(dir.y, -1.0, 1.0));
  float normLat = abs(lat) / (PI * 0.5);
  float v = 0.5 + 0.5 * sign(lat) * sqrt(max(normLat, 0.0));
  return vec2(u, clamp(v, 0.5 / 108.0, 1.0 - 0.5 / 108.0));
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

float rayleighPhase(float c) { return (3.0 / (16.0 * PI)) * (1.0 + c * c); }
float miePhaseHG(float c, float g) {
  float g2 = g * g;
  float d = max(1.0 + g2 - 2.0 * g * c, 1e-4);
  return (1.0 - g2) / (4.0 * PI * d * sqrt(d));
}

vec3 acesLite(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 toCam = uCameraPos - vWorldPos;
  float distWorld = length(toCam);
  vec3 V = toCam / max(distWorld, 1e-5);
  vec3 rd = -V;
  vec3 L = normalize(uSunDir);

  // Direct sun transmittance from LUT + real multi-scattered skylight ambient from Sky-View LUT!
  vec3 sunT = sampleTransmittance(R_EARTH + 0.8, L.y) * smoothstep(-0.04, 0.02, L.y);
  vec3 sunRad = sunT * 4.2;
  vec3 skyZenith = textureLod(uSkyViewLut, skyDirToLutUv(vec3(0.0, 0.85, 0.52)), 0.0).rgb;
  vec3 skyHori = textureLod(uSkyViewLut, skyDirToLutUv(normalize(vec3(L.x, 0.08, L.z))), 0.0).rgb;
  vec3 skyAmb = mix(skyZenith, skyHori, 0.35) * 0.32 + vec3(0.012, 0.016, 0.028);

  vec3 col;
  if (uIsLake == 1) {
    float w1 = sin(vWorldPos.x * 0.42 + uTime * 1.1) * cos(vWorldPos.z * 0.36 - uTime * 0.85);
    float w2 = sin(vWorldPos.x * 0.95 - vWorldPos.z * 0.72 + uTime * 1.6);
    N = normalize(vec3((w1 + w2 * 0.5) * 0.022, 1.0, (w1 - w2 * 0.5) * 0.022));
    vec3 R = reflect(-V, N);
    float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    // Physically exact sky reflection sampled directly from the 192x108 Sky-View LUT!
    vec3 skyRefl = textureLod(uSkyViewLut, skyDirToLutUv(vec3(R.x, max(R.y, 0.005), R.z)), 0.0).rgb;
    vec3 waterDeep = vec3(0.014, 0.032, 0.058) * (0.3 + 0.7 * smoothstep(-0.05, 0.25, L.y));
    float spec = pow(max(dot(R, L), 0.0), 220.0);
    col = mix(waterDeep, skyRefl, fresnel) + sunRad * spec * 2.1;
  } else {
    float ndl = max(dot(N, L), 0.0);
    vec3 hemi = mix(skyAmb * 0.22, skyAmb, N.y * 0.5 + 0.5);
    col = vColor * (sunRad * ndl + hemi);
  }

  // Physical Multi-Scattering Aerial Perspective (virtual scale: 1 world unit = 0.14 km -> distant range ~24 km!)
  if (uAerialEnabled == 1) {
    float distKm = distWorld * 0.14;
    float cosTheta = dot(rd, L);
    float pR = rayleighPhase(cosTheta);
    float pM = miePhaseHG(cosTheta, 0.78);

    const int AP_STEPS = 4;
    float dt = distKm / float(AP_STEPS);
    vec3 apInscatter = vec3(0.0);
    vec3 apTransmittance = vec3(1.0);

    for (int i = 0; i < AP_STEPS; ++i) {
      float t = (float(i) + 0.5) * dt;
      float h = max(0.8 + rd.y * t, 0.05);
      float r = R_EARTH + h;

      float dR = exp(-h / H_RAYLEIGH);
      float dM = exp(-h / H_MIE);
      float dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0) * uOzoneScale;

      vec3 sigmaR = BETA_R * dR;
      vec3 sigmaM = vec3(BETA_M_SC * uMieScale * dM);
      vec3 sigmaS = sigmaR + sigmaM;
      vec3 sigmaT = sigmaR + vec3(BETA_M_EX * uMieScale * dM) + BETA_OZONE * dO;

      vec3 st = sampleTransmittance(r, L.y) * smoothstep(-0.04, 0.02, L.y);
      vec3 ms = sampleMultiScatter(h, L.y) * uMultiScatterWeight;
      vec3 S = (sigmaR * pR + sigmaM * pM) * st + sigmaS * ms;

      vec3 stepT = exp(-sigmaT * dt);
      vec3 stepInt = (S - S * stepT) / max(sigmaT, vec3(1e-7));
      apInscatter += apTransmittance * stepInt;
      apTransmittance *= stepT;
    }

    col = col * apTransmittance + apInscatter * 24.0;
  }

  vec3 mapped = acesLite(col);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
