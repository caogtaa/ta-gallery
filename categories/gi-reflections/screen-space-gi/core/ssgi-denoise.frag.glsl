#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uSsgiTex;
uniform sampler2D uNormalRoughTex;
uniform sampler2D uDepthTex;

uniform vec2 uTexelStep; // (stepX, 0) for Horizontal pass, (0, stepY) for Vertical pass
uniform float uNear;
uniform float uFar;

out vec4 fragColor;

float linearizeRawDepth(float rawZ) {
  float ndcZ = rawZ * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(uFar + uNear - ndcZ * (uFar - uNear), 1e-5);
}

vec3 safeNormalize(vec3 v) {
  float len2 = dot(v, v);
  return (len2 > 1e-8) ? v * inversesqrt(len2) : vec3(0.0, 0.0, 1.0);
}

// Separable 7-tap Depth + Normal Edge-Aware Cross-Bilateral Denoiser for Half-Res SSGI.
// Smooths IGN Monte Carlo noise on matte walls/spheres while preserving crisp plinth & sphere silhouettes.
void main() {
  float centerRawZ = texture(uDepthTex, vUv).r;
  vec4 centerData = texture(uSsgiTex, vUv);
  if (centerRawZ >= 0.9999) {
    fragColor = centerData;
    return;
  }

  float centerZ = linearizeRawDepth(centerRawZ);
  vec3 centerN = safeNormalize(texture(uNormalRoughTex, vUv).rgb);

  // Gaussian spatial weights for radius 3 (7 taps)
  const float kGauss[4] = float[4](1.0, 0.85, 0.55, 0.25);

  vec4 sum = centerData * kGauss[0];
  float wSum = kGauss[0];
  float depthSigma = 0.16 + 0.065 * centerZ;

  for (int i = -3; i <= 3; ++i) {
    if (i == 0) continue;
    vec2 suv = clamp(vUv + uTexelStep * float(i), vec2(0.002), vec2(0.998));

    float sampleRawZ = texture(uDepthTex, suv).r;
    // Skip sky/empty background neighbors to avoid normalize(0) = NaN silhouette corruption
    if (sampleRawZ >= 0.9999) continue;

    float sampleZ = linearizeRawDepth(sampleRawZ);
    vec3 sampleN = safeNormalize(texture(uNormalRoughTex, suv).rgb);
    vec4 sampleData = texture(uSsgiTex, suv);

    float wDepth = exp(-abs(sampleZ - centerZ) / depthSigma);
    float wNorm = pow(max(dot(centerN, sampleN), 0.0), 14.0);
    float w = kGauss[abs(i)] * wDepth * wNorm;

    sum += sampleData * w;
    wSum += w;
  }

  fragColor = sum / max(wSum, 1e-5);
}
