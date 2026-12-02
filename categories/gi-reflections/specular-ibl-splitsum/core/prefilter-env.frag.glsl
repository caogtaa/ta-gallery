#version 300 es
precision highp float;

in vec2 vUv;

uniform samplerCube uSrcEnvCube;
uniform int uFaceIndex;     // 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z
uniform float uRoughness;   // [0..1] for current mip level
uniform float uSrcResolution;

out vec4 fragColor;

const float PI = 3.14159265359;
const uint SAMPLE_COUNT = 48u;

float radicalInverseVdC(uint bits) {
  bits = (bits << 16u) | (bits >> 16u);
  bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
  bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
  bits = ((bits & 0x0F0F0F0Fu) << 4u) | ((bits & 0xF0F0F0F0u) >> 4u);
  bits = ((bits & 0x00FF00FFu) << 8u) | ((bits & 0xFF00FF00u) >> 8u);
  return float(bits) * 2.3283064365386963e-10;
}

vec2 hammersley(uint i, uint N) {
  return vec2(float(i) / float(N), radicalInverseVdC(i));
}

float distributionGGX(float NoH, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float d = (NoH * NoH) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-6);
}

vec3 importanceSampleGGX(vec2 xi, vec3 N, float roughness) {
  float a = roughness * roughness;
  float phi = 2.0 * PI * xi.x;
  float cosTheta = sqrt((1.0 - xi.y) / max(1.0 + (a * a - 1.0) * xi.y, 1e-6));
  float sinTheta = sqrt(max(1.0 - cosTheta * cosTheta, 0.0));

  vec3 H = vec3(cos(phi) * sinTheta, sin(phi) * sinTheta, cosTheta);
  vec3 up = abs(N.z) < 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangent = normalize(cross(up, N));
  vec3 bitangent = cross(N, tangent);
  return normalize(tangent * H.x + bitangent * H.y + N * H.z);
}

// OpenGL ES 3.0 Spec Table 3.21 exact cubemap face direction mapping
vec3 uvToCubeDirection(vec2 uv, int face) {
  vec2 st = uv * 2.0 - 1.0;
  float sc = st.x;
  float tc = st.y;
  if (face == 0) return normalize(vec3( 1.0, -tc, -sc)); // +X
  if (face == 1) return normalize(vec3(-1.0, -tc,  sc)); // -X
  if (face == 2) return normalize(vec3( sc,  1.0,  tc)); // +Y
  if (face == 3) return normalize(vec3( sc, -1.0, -tc)); // -Y
  if (face == 4) return normalize(vec3( sc, -tc,  1.0)); // +Z
  return normalize(vec3(-sc, -tc, -1.0));                // -Z
}

// Offline/startup GGX Importance-Sampled Environment Prefilter Pass (Karis UE4 2013)
// Convolves raw HDR cubemap into roughness-indexed mip pyramid using filtered importance sampling (mip bias).
void main() {
  vec3 N = uvToCubeDirection(vUv, uFaceIndex);
  vec3 R = N;
  vec3 V = R;

  // Mip 0 (mirror sharp) copies base cubemap directly without firefly noise
  if (uRoughness < 0.01) {
    fragColor = vec4(textureLod(uSrcEnvCube, N, 0.0).rgb, 1.0);
    return;
  }

  vec3 prefilteredColor = vec3(0.0);
  float totalWeight = 0.0;
  float saTexel = 4.0 * PI / (6.0 * uSrcResolution * uSrcResolution);

  for (uint i = 0u; i < SAMPLE_COUNT; ++i) {
    vec2 xi = hammersley(i, SAMPLE_COUNT);
    vec3 H = importanceSampleGGX(xi, N, uRoughness);
    vec3 L = normalize(2.0 * dot(V, H) * H - V);

    float NoL = max(dot(N, L), 0.0);
    if (NoL > 0.0) {
      // Chetan Jags / Colbert-Krivanek filtered importance sampling prevents bright skylight fireflies
      float NoH = max(dot(N, H), 0.0);
      float HoV = max(dot(H, V), 0.0);
      float D = distributionGGX(NoH, uRoughness);
      float pdf = max((D * NoH) / max(4.0 * HoV, 1e-5), 1e-5);
      float saSample = 1.0 / (float(SAMPLE_COUNT) * pdf);
      float mipLevel = max(0.5 * log2(saSample / saTexel), 0.0);

      prefilteredColor += textureLod(uSrcEnvCube, L, mipLevel).rgb * NoL;
      totalWeight += NoL;
    }
  }

  prefilteredColor /= max(totalWeight, 1e-5);
  fragColor = vec4(prefilteredColor, 1.0);
}
