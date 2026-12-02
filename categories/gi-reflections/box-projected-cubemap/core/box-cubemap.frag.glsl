#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;

uniform samplerCube uEnvCube;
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
uniform float uMaxMip;
uniform float uReflIntensity;
uniform int uBoxProjection; // 1 = Lagarde Box-Projected Parallax, 0 = Infinite Cubemap
uniform int uDebugReflOnly; // 1 = Inspect raw reflection contribution only

out vec4 fragColor;

const float PI = 3.14159265359;

// Sebastien Lagarde (Frostbite / Unity Reflection Probe Box Projection):
// Intersects world-space reflection ray (P + t * R) against probe AABB [boxMin, boxMax]
// and re-centers the hit vector at the probe capture origin `probePos`.
vec3 boxProjectDirection(vec3 worldPos, vec3 reflDir, vec3 probePos, vec3 boxMin, vec3 boxMax) {
  // Prevent IEEE division-by-zero when reflection ray is strictly axis-aligned
  vec3 safeDir = vec3(
    abs(reflDir.x) < 1e-4 ? (reflDir.x >= 0.0 ? 1e-4 : -1e-4) : reflDir.x,
    abs(reflDir.y) < 1e-4 ? (reflDir.y >= 0.0 ? 1e-4 : -1e-4) : reflDir.y,
    abs(reflDir.z) < 1e-4 ? (reflDir.z >= 0.0 ? 1e-4 : -1e-4) : reflDir.z
  );
  vec3 firstPlane  = (boxMax - worldPos) / safeDir;
  vec3 secondPlane = (boxMin - worldPos) / safeDir;
  // Positive distances along the forward ray direction
  vec3 furthest = max(firstPlane, secondPlane);
  float dist = min(min(furthest.x, furthest.y), furthest.z);
  if (dist <= 0.0) return reflDir; // Fallback cleanly when worldPos lies outside probe AABB
  vec3 hitPos = worldPos + reflDir * dist;
  return hitPos - probePos;
}

float distributionGGX(float NoH, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float d = (NoH * NoH) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-5);
}

vec3 fresnelSchlickRoughness(float cosTheta, vec3 F0, float roughness) {
  return F0 + (max(vec3(1.0 - roughness), F0) - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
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

  vec3 R = reflect(-V, N);
  vec3 sampleDir = (uBoxProjection == 1)
    ? boxProjectDirection(vWorldPos, R, uProbePos, uBoxMin, uBoxMax)
    : R;

  // Approximate roughness-to-mipmap mapping (matches Unity perceptualRoughness curve)
  float mip = rough * (1.7 - 0.7 * rough) * uMaxMip;
  vec3 envSpec = textureLod(uEnvCube, sampleDir, mip).rgb * uReflIntensity;

  vec3 F0 = mix(vec3(0.04), albedo, uMetalness);
  float NoV = max(dot(N, V), 1e-4);
  vec3 F = fresnelSchlickRoughness(NoV, F0, rough);

  if (uDebugReflOnly == 1) {
    vec3 dbg = acesLite(envSpec * F);
    fragColor = vec4(pow(dbg, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  // Direct key sunlight (GGX specular + Lambert diffuse)
  float NoL = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float NoH = max(dot(N, H), 0.0);
  float D = distributionGGX(NoH, rough);
  vec3 directSpec = F * D * 0.28 * NoL * vec3(1.55, 1.42, 1.24);
  vec3 kD = (1.0 - F) * (1.0 - uMetalness);
  vec3 directDiff = kD * (albedo / PI) * NoL * vec3(2.4, 2.2, 1.92);

  // Subtle ambient diffuse fill (intentionally restrained so reflection & GI comparisons read cleanly)
  vec3 ambientFill = kD * albedo * mix(vec3(0.08, 0.09, 0.11), vec3(0.24, 0.23, 0.22), N.y * 0.5 + 0.5);

  vec3 colorLinear = directDiff + directSpec + ambientFill + envSpec * F + uEmissive;

  // ACES tonemap + sRGB encode for WebGL2 default framebuffer (OMIT in Unity URP Linear HDR pipeline!)
  vec3 mapped = acesLite(colorLinear);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
