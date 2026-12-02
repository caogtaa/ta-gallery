#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;

uniform sampler2D uFloorTex;

uniform vec3 uCameraPos;
uniform vec3 uLightDir;
uniform vec3 uBaseColor;
uniform vec3 uEmissive;
uniform float uRoughness;
uniform float uMetalness;
uniform int uIsFloor;

// 9-band L2 Spherical Harmonics irradiance coefficients (left-side & right-side probes blended spatially!)
uniform vec3 uSHLeft[9];
uniform vec3 uSHRight[9];
uniform float uGiIntensity;
uniform int uGiMode;       // 0 = Flat Ambient, 1 = Hemisphere Sky/Ground, 2 = L2 SH 9-Band Spatial Probes
uniform int uDebugGiOnly;  // 1 = Isolate pure indirect diffuse irradiance

out vec4 fragColor;

const float PI = 3.14159265359;

// Evaluate 9-coefficient real L2 Spherical Harmonics irradiance (Y-Up permuted basis, pre-divided by PI -> E/PI).
// NOTE: Coefficients encode cosine-convolved E/PI (multiply directly by albedo, NOT albedo/PI).
// In Unity URP, replace with OUTPUT_SH4 + SAMPLE_GI (APV + Lightmaps) or SampleSH (legacy Light Probes only).
// Cost: ~15 FMA instructions, ZERO texture fetches!
vec3 evalSH9(vec3 n, vec3 sh[9]) {
  vec3 res = sh[0] * 0.282095;
  res += sh[1] * (0.488603 * n.y);
  res += sh[2] * (0.488603 * n.z);
  res += sh[3] * (0.488603 * n.x);
  res += sh[4] * (1.092548 * n.x * n.y);
  res += sh[5] * (1.092548 * n.y * n.z);
  res += sh[6] * (0.315392 * (3.0 * n.y * n.y - 1.0));
  res += sh[7] * (1.092548 * n.x * n.z);
  res += sh[8] * (0.546274 * (n.x * n.x - n.z * n.z));
  return max(res, vec3(0.0));
}

float distributionGGX(float NoH, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float d = (NoH * NoH) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-5);
}

vec3 acesLite(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uLightDir);

  vec3 albedo = uBaseColor;
  float rough = uRoughness;
  if (uIsFloor == 1) {
    vec4 tile = texture(uFloorTex, vWorldPos.xz * 0.25);
    albedo = tile.rgb;
    rough = tile.a;
  }
  rough = clamp(rough, 0.04, 0.98);

  // Compute indirect diffuse irradiance according to selected GI baseline
  vec3 indirectIrrad;
  if (uGiMode == 0) {
    // Mode 0: Dead flat constant ambient (no directional cues, no color bleeding)
    indirectIrrad = vec3(0.24, 0.24, 0.25);
  } else if (uGiMode == 1) {
    // Mode 1: Hemisphere ambient (vertical sky/ground only — misses crimson left & cobalt right bounce!)
    indirectIrrad = mix(vec3(0.08, 0.09, 0.11), vec3(0.46, 0.44, 0.42), N.y * 0.5 + 0.5);
  } else {
    // Mode 2: Spatially interpolated L2 Spherical Harmonics Light Probes!
    float probeT = smoothstep(-5.5, 5.5, vWorldPos.x);
    vec3 irradL = evalSH9(N, uSHLeft);
    vec3 irradR = evalSH9(N, uSHRight);
    indirectIrrad = mix(irradL, irradR, probeT);
  }
  indirectIrrad *= uGiIntensity;

  if (uDebugGiOnly == 1) {
    vec3 dbg = acesLite(indirectIrrad);
    fragColor = vec4(pow(dbg, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  vec3 F0 = mix(vec3(0.04), albedo, uMetalness);
  float NoV = max(dot(N, V), 1e-4);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - NoV, 5.0);
  vec3 kD = (1.0 - F) * (1.0 - uMetalness);

  // Direct sunlight + mild directional specular
  float NoL = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float NoH = max(dot(N, H), 0.0);
  float D = distributionGGX(NoH, rough);
  vec3 directDiff = kD * (albedo / PI) * NoL * vec3(2.1, 1.92, 1.68);
  vec3 directSpec = F * D * 0.25 * NoL * vec3(1.45, 1.32, 1.15);

  // Subtle SH-derived grazing reflection on metallic spheres so they stay readable
  vec3 R = reflect(-V, N);
  float probeT = smoothstep(-5.5, 5.5, vWorldPos.x);
  vec3 reflApprox = (uGiMode == 2)
    ? mix(evalSH9(R, uSHLeft), evalSH9(R, uSHRight), probeT) * uGiIntensity * 0.85
    : indirectIrrad * 0.7;

  vec3 colorLinear = directDiff + directSpec + kD * albedo * indirectIrrad + F * reflApprox * (0.25 + 0.75 * uMetalness) + uEmissive;

  vec3 mapped = acesLite(colorLinear);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
