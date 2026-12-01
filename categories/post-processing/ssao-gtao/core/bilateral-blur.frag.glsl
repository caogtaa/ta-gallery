#version 300 es
// ============================================================================
// TA Gallery — Separable Depth- & Normal-Aware Cross-Bilateral Blur for AO
// Eliminates high-frequency IGN pattern without bleeding across silhouette edges.
// ============================================================================
precision highp float;

in vec2 vUv;

uniform sampler2D uAoTex;
uniform sampler2D uDepthTex;
uniform sampler2D uNormalTex;
uniform mat4 uInvProjection;
uniform vec2 uBlurDir;     // (invW, 0) for Horizontal pass; (0, invH) for Vertical pass
uniform float uDepthSigma; // View-space depth edge-stopping tolerance (meters), default 0.35

out vec4 fragColor;

float linearViewZ(vec2 uv, float rawDepth) {
  vec4 clip = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
  vec4 view = uInvProjection * clip;
  return -view.z / view.w;
}

vec3 safeNormalize(vec3 v) {
  float len2 = dot(v, v);
  return len2 > 1e-5 ? v * inversesqrt(len2) : vec3(0.0, 0.0, 1.0);
}

void main() {
  float centerDepth = texture(uDepthTex, vUv).r;
  if (centerDepth >= 0.9999) {
    fragColor = vec4(1.0);
    return;
  }

  float centerAo = texture(uAoTex, vUv).r;
  float centerZ = linearViewZ(vUv, centerDepth);
  vec3 centerN = safeNormalize(texture(uNormalTex, vUv).xyz * 2.0 - 1.0);

  // 9-tap separable Gaussian spatial weights (sigma ≈ 2.0 px)
  const float spatialW[5] = float[5](0.227027, 0.194595, 0.121622, 0.054054, 0.016216);

  float sumAo = centerAo * spatialW[0];
  float sumW = spatialW[0];

  // Scale depth tolerance gently with distance so far walls still denoise cleanly
  float depthTol = max(uDepthSigma * (0.25 + 0.08 * centerZ), 0.04);

  for (int i = 1; i <= 4; i++) {
    float fi = float(i);
    float sw = spatialW[i];

    // +dir
    vec2 uvP = vUv + uBlurDir * fi;
    float dP = texture(uDepthTex, uvP).r;
    if (dP < 0.9999) {
      float zP = linearViewZ(uvP, dP);
      vec3 nP = safeNormalize(texture(uNormalTex, uvP).xyz * 2.0 - 1.0);
      float wDepth = exp(-abs(zP - centerZ) / depthTol);
      float wNorm = pow(max(dot(centerN, nP), 0.0), 6.0);
      float w = sw * wDepth * wNorm;
      sumAo += texture(uAoTex, uvP).r * w;
      sumW += w;
    }

    // -dir
    vec2 uvN = vUv - uBlurDir * fi;
    float dN = texture(uDepthTex, uvN).r;
    if (dN < 0.9999) {
      float zN = linearViewZ(uvN, dN);
      vec3 nN = safeNormalize(texture(uNormalTex, uvN).xyz * 2.0 - 1.0);
      float wDepth = exp(-abs(zN - centerZ) / depthTol);
      float wNorm = pow(max(dot(centerN, nN), 0.0), 6.0);
      float w = sw * wDepth * wNorm;
      sumAo += texture(uAoTex, uvN).r * w;
      sumW += w;
    }
  }

  float blurred = sumAo / max(sumW, 1e-4);
  fragColor = vec4(blurred, blurred, blurred, 1.0);
}
