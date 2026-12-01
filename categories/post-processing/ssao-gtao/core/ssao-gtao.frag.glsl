#version 300 es
// ============================================================================
// TA Gallery — Screen-Space Ambient Occlusion (GTAO + Classic Hemisphere SSAO)
// Reference: Jimenez et al. 2016 "Practical Real-Time Strategies for Accurate Indirect Occlusion"
//
// Contract:
//   Inputs : uDepthTex (DEPTH24 [0..1]), uNormalTex (view-space N*0.5+0.5)
//   Output : R = ambient visibility in [0.0 (occluded), 1.0 (unoccluded)]
// ============================================================================
precision highp float;

in vec2 vUv;

uniform sampler2D uDepthTex;
uniform sampler2D uNormalTex;
uniform mat4 uProjection;
uniform mat4 uInvProjection;
uniform vec2 uProjScale;     // (proj[0][0] * 0.5, proj[1][1] * 0.5)
uniform vec2 uInvResolution; // 1.0 / AO RT dimensions
uniform int uAoMode;         // 0 = Horizon-Based GTAO, 1 = Classic Hemisphere SSAO
uniform float uRadius;       // World/view-space search radius (meters), default 0.85
uniform float uIntensity;    // Contrast exponent, default 1.55
uniform float uBias;         // Normal/depth bias against self-occlusion, default 0.025
uniform int uSliceCount;     // 2..4 slices for GTAO (x4 = SSAO samples)
uniform int uStepCount;      // 2..4 steps per horizon side

out vec4 fragColor;

const float PI = 3.14159265;
const float HALF_PI = 1.57079633;
const float GOLDEN_ANGLE = 2.39996323;

// Interleaved Gradient Noise (Jimenez 2014) — blue-noise-like screen distribution, zero texture fetch
float ign(vec2 pixelPos) {
  return fract(52.9829189 * fract(dot(pixelPos, vec2(0.06711056, 0.00583715))));
}

vec3 reconstructViewPos(vec2 uv, float depth) {
  vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 view = uInvProjection * clip;
  return view.xyz / view.w;
}

float computeGTAO(vec3 P, vec3 N, vec3 V, float viewZ, vec2 pixelPos) {
  float noisePhi = ign(pixelPos);
  float noiseStep = ign(pixelPos + vec2(17.0, 31.0));

  // Aspect-ratio-preserving uniform screen-space radius clamp (<= 12% viewport)
  // Component-wise min() would skew rays out of the slice plane span(V, dirV) on 16:9 close-ups!
  vec2 rawRadUv = (uRadius / max(viewZ, 0.25)) * uProjScale;
  float maxAxisUv = max(rawRadUv.x, rawRadUv.y);
  float clampFactor = min(1.0, 0.12 / max(maxAxisUv, 1e-5));
  vec2 screenRadUv = rawRadUv * clampFactor;
  float minPixelStep = max(uInvResolution.x, uInvResolution.y) * 1.5;
  if (max(screenRadUv.x, screenRadUv.y) < minPixelStep) {
    return 1.0;
  }

  float radius2 = uRadius * uRadius;
  vec3 PBiased = P + N * (uBias + 0.002 * viewZ);

  float visibility = 0.0;
  int slices = clamp(uSliceCount, 1, 4);
  int steps = clamp(uStepCount, 1, 4);

  for (int s = 0; s < 4; s++) {
    if (s >= slices) break;

    float phi = (float(s) + noisePhi) * (PI / float(slices));
    vec2 omega = vec2(cos(phi), sin(phi));

    // Construct orthonormal slice basis around V:
    // axisV is perpendicular to slice plane; tangentV lies in slice plane aligned with +omega
    vec3 dirV = vec3(omega.x, omega.y, 0.0);
    vec3 axisV = normalize(cross(V, dirV));
    vec3 tangentV = cross(axisV, V);

    // Project view-space normal onto slice plane
    vec3 projN = N - axisV * dot(N, axisV);
    float projNLen = length(projN);
    if (projNLen < 1e-4) {
      visibility += 1.0;
      continue;
    }

    // Clamp nAngle to (-pi/2, +pi/2) so back-facing normal-map texels never invert h1 > h2
    float nAngle = clamp(atan(dot(projN, tangentV), dot(projN, V)), -HALF_PI + 1e-4, HALF_PI - 1e-4);
    float cosN = cos(nAngle);
    float sinN = sin(nAngle);

    float maxCosNeg = -1.0;
    float maxCosPos = -1.0;

    for (int j = 0; j < 4; j++) {
      if (j >= steps) break;

      // Quadratic step spacing with 1-texel minimum floor to avoid wasted self-taps at j = 0
      float t = (float(j) + 0.35 + 0.65 * noiseStep) / float(steps);
      vec2 stepMag = max(screenRadUv * (t * t), uInvResolution);
      vec2 stepUv = omega * stepMag;

      // Positive horizon (+omega)
      vec2 uvPos = vUv + stepUv;
      if (uvPos.x > 0.0 && uvPos.x < 1.0 && uvPos.y > 0.0 && uvPos.y < 1.0) {
        float dPos = texture(uDepthTex, uvPos).r;
        if (dPos < 0.9999) {
          vec3 diff = reconstructViewPos(uvPos, dPos) - PBiased;
          float dist2 = dot(diff, diff);
          float invDist = inversesqrt(max(dist2, 1e-6));
          float cosH = dot(diff, V) * invDist;
          float falloff = clamp((radius2 - dist2) / max(radius2 * 0.72, 1e-5), 0.0, 1.0);
          maxCosPos = max(maxCosPos, mix(-1.0, cosH, falloff));
        }
      }

      // Negative horizon (-omega)
      vec2 uvNeg = vUv - stepUv;
      if (uvNeg.x > 0.0 && uvNeg.x < 1.0 && uvNeg.y > 0.0 && uvNeg.y < 1.0) {
        float dNeg = texture(uDepthTex, uvNeg).r;
        if (dNeg < 0.9999) {
          vec3 diff = reconstructViewPos(uvNeg, dNeg) - PBiased;
          float dist2 = dot(diff, diff);
          float invDist = inversesqrt(max(dist2, 1e-6));
          float cosH = dot(diff, V) * invDist;
          float falloff = clamp((radius2 - dist2) / max(radius2 * 0.72, 1e-5), 0.0, 1.0);
          maxCosNeg = max(maxCosNeg, mix(-1.0, cosH, falloff));
        }
      }
    }

    // Clamp horizons to the surface normal's hemisphere [n - pi/2, n + pi/2]
    float h1 = -acos(clamp(maxCosNeg, -1.0, 1.0));
    float h2 =  acos(clamp(maxCosPos, -1.0, 1.0));
    h1 = max(h1, nAngle - HALF_PI);
    h2 = min(h2, nAngle + HALF_PI);

    // Closed-form cosine-weighted slice visibility integral (Jimenez 2016 Eq. 9)
    float arc1 = -cos(2.0 * h1 - nAngle) + cosN + 2.0 * h1 * sinN;
    float arc2 = -cos(2.0 * h2 - nAngle) + cosN + 2.0 * h2 * sinN;
    visibility += projNLen * 0.25 * (arc1 + arc2);
  }

  return clamp(visibility / float(slices), 0.0, 1.0);
}

float computeClassicSSAO(vec3 P, vec3 N, vec2 pixelPos) {
  float rotAngle = ign(pixelPos) * 2.0 * PI;
  vec3 randVec = vec3(cos(rotAngle), sin(rotAngle), 0.0);

  // Build local tangent basis around view-space normal N
  vec3 helper = abs(N.z) < 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 baseT = normalize(cross(helper, N));
  vec3 baseB = cross(N, baseT);
  vec3 T = baseT * randVec.x + baseB * randVec.y;
  vec3 B = cross(N, T);
  mat3 TBN = mat3(T, B, N);

  int sampleCount = clamp(uSliceCount * 4, 8, 16);
  float occlusion = 0.0;

  for (int i = 0; i < 16; i++) {
    if (i >= sampleCount) break;

    float fi = (float(i) + 0.5) / float(sampleCount);
    // Fibonacci hemisphere kernel with quadratic distance clustering
    float z = 0.12 + 0.88 * fract(float(i) * 0.61803399);
    float rXY = sqrt(max(1.0 - z * z, 0.0));
    float theta = float(i) * GOLDEN_ANGLE;
    vec3 hemiDir = vec3(cos(theta) * rXY, sin(theta) * rXY, z);

    float scale = mix(0.12, 1.0, fi * fi);
    vec3 samplePos = P + (TBN * hemiDir) * (uRadius * scale);

    vec4 offset = uProjection * vec4(samplePos, 1.0);
    offset.xyz /= offset.w;
    vec2 sampleUv = offset.xy * 0.5 + 0.5;

    if (sampleUv.x <= 0.0 || sampleUv.x >= 1.0 || sampleUv.y <= 0.0 || sampleUv.y >= 1.0) {
      continue;
    }

    float sampleDepth = texture(uDepthTex, sampleUv).r;
    if (sampleDepth >= 0.9999) continue;

    vec3 occPos = reconstructViewPos(sampleUv, sampleDepth);
    // In right-handed view space, closer surfaces have LARGER (less negative) z
    float dz = occPos.z - samplePos.z;
    float rangeCheck = smoothstep(0.0, 1.0, uRadius / max(abs(P.z - occPos.z), 1e-4));
    occlusion += (dz > uBias ? 1.0 : 0.0) * rangeCheck;
  }

  return clamp(1.0 - occlusion / float(sampleCount), 0.0, 1.0);
}

void main() {
  float rawDepth = texture(uDepthTex, vUv).r;
  if (rawDepth >= 0.9999) {
    fragColor = vec4(1.0, 1.0, 1.0, 1.0);
    return;
  }

  vec3 P = reconstructViewPos(vUv, rawDepth);
  vec3 rawN = texture(uNormalTex, vUv).xyz * 2.0 - 1.0;
  float nLen2 = dot(rawN, rawN);
  if (nLen2 < 1e-4) {
    fragColor = vec4(1.0);
    return;
  }
  vec3 N = rawN * inversesqrt(nLen2);
  vec3 V = normalize(-P);
  float viewZ = -P.z;
  vec2 pixelPos = gl_FragCoord.xy;

  float ao = (uAoMode == 0)
    ? computeGTAO(P, N, V, viewZ, pixelPos)
    : computeClassicSSAO(P, N, pixelPos);

  ao = pow(clamp(ao, 0.0, 1.0), max(uIntensity, 0.1));
  fragColor = vec4(ao, ao, ao, 1.0);
}
