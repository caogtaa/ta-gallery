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

uniform vec3 uSHLeft[9];
uniform vec3 uSHRight[9];

// WebGL2 MRT G-Buffer (Linear HDR Lit Scene + View Normal/Roughness + Linear Albedo)
layout(location = 0) out vec4 gLitColor;    // rgb = linear HDR base lit + emissive, a = metalness
layout(location = 1) out vec4 gNormalRough; // rgb = view-space normal, a = roughness
layout(location = 2) out vec4 gAlbedo;      // rgb = linear base albedo, a = 1.0

const float PI = 3.14159265359;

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

  float NoL = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float NoH = max(dot(N, H), 0.0);
  float NoV = max(dot(N, V), 1e-4);

  vec3 F0 = mix(vec3(0.04), albedo, uMetalness);
  vec3 F = F0 + (1.0 - F0) * pow(clamp(1.0 - NoV, 0.0, 1.0), 5.0);
  float D = distributionGGX(NoH, rough);
  vec3 directSpec = F * D * 0.24 * NoL * vec3(1.55, 1.42, 1.24);
  vec3 kD = (1.0 - F) * (1.0 - uMetalness);

  vec3 directDiff = kD * (albedo / PI) * NoL * vec3(2.35, 2.15, 1.88);
  float probeT = smoothstep(-5.0, 5.0, vWorldPos.x);
  vec3 shIrr = mix(evalSH9(N, uSHLeft), evalSH9(N, uSHRight), probeT);
  vec3 diffuseGI = kD * albedo * shIrr * 0.65;

  // Store pre-reflection linear HDR radiance (SSR + Cubemap fallback added in SSR composite pass)
  gLitColor = vec4(directDiff + directSpec + diffuseGI + uEmissive, uMetalness);
  gNormalRough = vec4(Nv, rough);
  gAlbedo = vec4(albedo, 1.0);
}
