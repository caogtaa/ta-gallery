#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

const float PI = 3.14159265359;
const uint SAMPLE_COUNT = 64u;

// Van der Corput radical inverse in base 2 (WebGL2 bitwise ops)
float radicalInverseVdC(uint bits) {
  bits = (bits << 16u) | (bits >> 16u);
  bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
  bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
  bits = ((bits & 0x0F0F0F0Fu) << 4u) | ((bits & 0xF0F0F0F0u) >> 4u);
  bits = ((bits & 0x00FF00FFu) << 8u) | ((bits & 0xFF00FF00u) >> 8u);
  return float(bits) * 2.3283064365386963e-10; // / 2^32
}

vec2 hammersley(uint i, uint N) {
  return vec2(float(i) / float(N), radicalInverseVdC(i));
}

// Karis (UE4 2013) GGX Importance Sampling in tangent space (N = (0,0,1))
vec3 importanceSampleGGX(vec2 xi, float roughness) {
  float a = roughness * roughness;
  float phi = 2.0 * PI * xi.x;
  float cosTheta = sqrt((1.0 - xi.y) / max(1.0 + (a * a - 1.0) * xi.y, 1e-6));
  float sinTheta = sqrt(max(1.0 - cosTheta * cosTheta, 0.0));
  return vec3(cos(phi) * sinTheta, sin(phi) * sinTheta, cosTheta);
}

// Smith Schlick-GGX geometry term for IBL (k = roughness^2 / 2, NOT (r+1)^2 / 8!)
float geometrySchlickGGX_IBL(float NoV, float roughness) {
  float a = roughness;
  float k = (a * a) * 0.5;
  return NoV / max(NoV * (1.0 - k) + k, 1e-5);
}

float geometrySmith_IBL(float NoV, float NoL, float roughness) {
  return geometrySchlickGGX_IBL(NoV, roughness) * geometrySchlickGGX_IBL(NoL, roughness);
}

// Integrates Karis Split-Sum BRDF LUT:
// R = F0 scale factor, G = Fresnel bias factor
// Evaluated ONCE at startup into a 128x128 RG16F/RGBA16F texture.
void main() {
  float NoV = max(vUv.x, 1e-4);
  float roughness = max(vUv.y, 0.02);

  vec3 V = vec3(sqrt(max(1.0 - NoV * NoV, 0.0)), 0.0, NoV);

  float A = 0.0;
  float B = 0.0;

  for (uint i = 0u; i < SAMPLE_COUNT; ++i) {
    vec2 xi = hammersley(i, SAMPLE_COUNT);
    vec3 H = importanceSampleGGX(xi, roughness);
    vec3 L = normalize(2.0 * dot(V, H) * H - V);

    float NoL = max(L.z, 0.0);
    float NoH = max(H.z, 0.0);
    float VoH = max(dot(V, H), 0.0);

    if (NoL > 0.0) {
      float G = geometrySmith_IBL(NoV, NoL, roughness);
      float G_Vis = (G * VoH) / max(NoH * NoV, 1e-5);
      float Fc = pow(1.0 - VoH, 5.0);

      A += (1.0 - Fc) * G_Vis;
      B += Fc * G_Vis;
    }
  }

  A /= float(SAMPLE_COUNT);
  B /= float(SAMPLE_COUNT);

  fragColor = vec4(A, B, 0.0, 1.0);
}
