#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;

uniform samplerCube uPrefilteredEnv;
uniform sampler2D uBrdfLut;
uniform sampler2D uFloorTex;

uniform vec3 uCameraPos;
uniform vec3 uLightDir;
uniform vec3 uBaseColor;
uniform vec3 uEmissive;
uniform float uRoughness;
uniform float uMetalness;
uniform int uIsFloor;

uniform vec3 uProbePos;
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform float uMaxPrefilterMip;

uniform vec3 uSHLeft[9];
uniform vec3 uSHRight[9];

uniform float uIblIntensity;
uniform int uMultiScatter;    // 1 = Fdez-Aguera 2019 Multi-Scattering Energy Compensation, 0 = Karis Single-Scatter
uniform int uDebugMode;       // 0 = Full PBR IBL, 1 = Specular IBL Only, 2 = Multi-Scatter Gain (MS - SS)

out vec4 fragColor;

const float PI = 3.14159265359;

vec3 boxProjectDirection(vec3 worldPos, vec3 reflDir, vec3 probePos, vec3 boxMin, vec3 boxMax) {
  vec3 safeDir = vec3(
    abs(reflDir.x) < 1e-4 ? (reflDir.x >= 0.0 ? 1e-4 : -1e-4) : reflDir.x,
    abs(reflDir.y) < 1e-4 ? (reflDir.y >= 0.0 ? 1e-4 : -1e-4) : reflDir.y,
    abs(reflDir.z) < 1e-4 ? (reflDir.z >= 0.0 ? 1e-4 : -1e-4) : reflDir.z
  );
  vec3 firstPlane  = (boxMax - worldPos) / safeDir;
  vec3 secondPlane = (boxMin - worldPos) / safeDir;
  vec3 furthest = max(firstPlane, secondPlane);
  float dist = min(min(furthest.x, furthest.y), furthest.z);
  if (dist <= 0.0) return reflDir;
  return (worldPos + reflDir * dist) - probePos;
}

vec3 evalSH9(vec3 n, vec3 sh[9]) {
  vec3 result =
      sh[0] * 0.282095
    + sh[1] * (0.488603 * n.y)
    + sh[2] * (0.488603 * n.z)
    + sh[3] * (0.488603 * n.x)
    + sh[4] * (1.092548 * n.x * n.y)
    + sh[5] * (1.092548 * n.y * n.z)
    + sh[6] * (0.315392 * (3.0 * n.y * n.y - 1.0))
    + sh[7] * (1.092548 * n.x * n.z)
    + sh[8] * (0.546274 * (n.x * n.x - n.z * n.z));
  return max(result, vec3(0.0));
}

float distributionGGX(float NoH, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float d = (NoH * NoH) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-5);
}

float geometrySchlickGGX_Direct(float NoV, float rough) {
  float r = rough + 1.0;
  float k = (r * r) * 0.125;
  return NoV / max(NoV * (1.0 - k) + k, 1e-5);
}

vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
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

  float NoV = max(dot(N, V), 1e-4);
  vec3 F0 = mix(vec3(0.04), albedo, uMetalness);

  // 1. Box-Projected GGX Prefiltered Specular Environment Lookup
  vec3 R = reflect(-V, N);
  vec3 sampleDir = boxProjectDirection(vWorldPos, R, uProbePos, uBoxMin, uBoxMax);
  // Perceptual roughness-to-mip curve aligned with prefilter pass
  float mip = rough * uMaxPrefilterMip;
  vec3 prefilteredEnv = textureLod(uPrefilteredEnv, sampleDir, mip).rgb * uIblIntensity;

  // 2. Karis Split-Sum BRDF LUT lookup (clamped away from 0/1 edges to prevent half-texel border artifacts)
  vec2 lutUv = vec2(clamp(NoV, 0.005, 0.995), clamp(rough, 0.005, 0.995));
  vec2 envBRDF = texture(uBrdfLut, lutUv).rg;

  // Single-scattering GGX specular term
  vec3 FssEss = F0 * envBRDF.x + envBRDF.y;
  vec3 specSS = prefilteredEnv * FssEss;

  // 3. Fdez-Aguera (2019) Multi-Scattering Energy Compensation (0 extra texture fetches!)
  // Recovers energy lost by single-scattering microfacet BRDF on rough metals (e.g. brushed gold r=0.44, 0.78)
  float Ess = envBRDF.x + envBRDF.y;
  float Ems = max(1.0 - Ess, 0.0);
  vec3 Favg = F0 + (1.0 - F0) / 21.0;
  vec3 Fms = FssEss * Favg / max(1.0 - Ems * Favg, vec3(1e-4));
  vec3 FmsEms = Fms * Ems;
  vec3 specMS = prefilteredEnv * (FssEss + FmsEms);

  vec3 specularIBL = (uMultiScatter == 1) ? specMS : specSS;

  if (uDebugMode == 1) {
    vec3 dbg = acesLite(specularIBL);
    fragColor = vec4(pow(dbg, vec3(1.0 / 2.2)), 1.0);
    return;
  }
  if (uDebugMode == 2) {
    // Amplify multi-scattering recovered energy x3.5 so compensation on rough metals & grazing edges pops clearly
    vec3 delta = max(specMS - specSS, vec3(0.0)) * 3.5;
    vec3 dbg = acesLite(delta);
    fragColor = vec4(pow(dbg, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  // 4. Spatial L2 SH Diffuse IBL with energy-conserving kD
  float probeT = smoothstep(-5.0, 5.0, vWorldPos.x);
  vec3 shIrradiance = mix(evalSH9(N, uSHLeft), evalSH9(N, uSHRight), probeT) * uIblIntensity;
  vec3 energyWeight = (uMultiScatter == 1) ? (FssEss + FmsEms) : FssEss;
  vec3 kD_IBL = max(1.0 - energyWeight, vec3(0.0)) * (1.0 - uMetalness);
  vec3 diffuseIBL = kD_IBL * albedo * shIrradiance * 0.78;

  // 5. Direct key sunlight (Cook-Torrance GGX + Multi-Scatter direct boost)
  float NoL = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float NoH = max(dot(N, H), 0.0);
  float VoH = max(dot(V, H), 0.0);
  float D = distributionGGX(NoH, rough);
  float G = geometrySchlickGGX_Direct(NoV, rough) * geometrySchlickGGX_Direct(NoL, rough);
  vec3 F = fresnelSchlick(VoH, F0);
  vec3 directSpec = (D * G * F) / max(4.0 * NoV * NoL, 1e-4);
  if (uMultiScatter == 1) {
    directSpec *= (1.0 + F0 * (1.0 / max(Ess, 0.15) - 1.0));
  }
  vec3 kD_Direct = (1.0 - F) * (1.0 - uMetalness);
  vec3 sunRadiance = vec3(2.35, 2.15, 1.88);
  vec3 directLit = (kD_Direct * (albedo / PI) + directSpec * 0.65) * sunRadiance * NoL;

  vec3 colorLinear = directLit + diffuseIBL + specularIBL + uEmissive;

  // ACES tonemap + sRGB encode for WebGL2 default framebuffer (OMIT in Unity URP Linear HDR pipeline!)
  vec3 mapped = acesLite(colorLinear);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
