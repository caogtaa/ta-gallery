#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vViewNormal;
in vec2 vUv;

uniform sampler2D uFloorTex;
uniform vec3 uCameraPos;
uniform vec3 uLightDir;
uniform vec3 uBaseColor;
uniform vec3 uEmissive;
uniform float uRoughness;
uniform float uMetalness;
uniform int uIsFloor;

// WebGL2 MRT G-Buffer for SSGI:
// IMPORTANT: Store DIRECT lighting + emissive ONLY in gDirectLit (never pre-bake SH GI here!)
// to prevent double-bounce energy explosion when SSGI rays sample gDirectLit as bounce sources.
layout(location = 0) out vec4 gDirectLit;   // rgb = direct lit + emissive (linear HDR), a = metalness
layout(location = 1) out vec4 gNormalRough; // rgb = view-space normal, a = roughness
layout(location = 2) out vec4 gAlbedo;      // rgb = linear base albedo, a = 1.0

const float PI = 3.14159265359;

float distributionGGX(float NoH, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float d = (NoH * NoH) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-5);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 Nv = normalize(vViewNormal);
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

  // Key skylight sun + soft skylight top fill on walls so Cornell crimson/cobalt walls act as rich secondary emitters
  float NoL = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float NoH = max(dot(N, H), 0.0);
  float NoV = max(dot(N, V), 1e-4);

  vec3 F0 = mix(vec3(0.04), albedo, uMetalness);
  vec3 F = F0 + (1.0 - F0) * pow(clamp(1.0 - NoV, 0.0, 1.0), 5.0);
  float D = distributionGGX(NoH, rough);
  vec3 directSpec = F * D * 0.22 * NoL * vec3(1.55, 1.42, 1.24);
  vec3 kD = (1.0 - F) * (1.0 - uMetalness);

  // Skylight overhead area-light approximation (directly illuminates vertical colored walls & upper sculpture)
  vec3 toSkylight = vec3(0.0, 7.2, -0.5) - vWorldPos;
  float skyDist2 = max(dot(toSkylight, toSkylight), 1.0);
  vec3 Lsky = toSkylight * inversesqrt(skyDist2);
  float skyNoL = max(dot(N, Lsky), 0.0);
  float skyAtten = 18.0 / (10.0 + skyDist2);

  vec3 directDiff = kD * (albedo / PI) * (
      vec3(2.45, 2.25, 1.95) * NoL
    + vec3(1.55, 1.48, 1.38) * skyNoL * skyAtten
  );

  gDirectLit = vec4(directDiff + directSpec + uEmissive, uMetalness);
  gNormalRough = vec4(Nv, rough);
  gAlbedo = vec4(albedo, 1.0);
}
