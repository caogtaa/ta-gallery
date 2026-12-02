#version 300 es
precision highp float;

in vec3 vWorldPos;
in float vViewDepth;
in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uSceneDepth;
uniform sampler2D uNormalMap;
uniform sampler2D uFoamMap;

uniform mat4 uViewMatrix;
uniform mat4 uInvViewProj;
uniform vec4 uViewportRect; // (x, y, width, height) in physical pixels for Split/Side-by-Side accuracy
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform float uRefractStrength;
uniform float uAbsorptionScale;
uniform float uCausticsStrength;
uniform float uFoamDepth;
uniform int uDepthLeakGuard; // 1 = reject foreground pixels bleeding into refraction, 0 = raw naive refraction

out vec4 fragColor;

// Linearize OpenGL/WebGL2 [0..1] non-reversed hardware depth into positive eye-space distance
// PORTING NOTE (Unity URP): Use LinearEyeDepth(rawDepth, _ZBufferParams) for automatic Reversed-Z handling!
float linearizeDepth(float rawDepth) {
  float ndcZ = rawDepth * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(1e-5, (uFar + uNear - ndcZ * (uFar - uNear)));
}

// Reconstruct submerged seabed world position from hardware depth for crisp world-space projected caustics
// PORTING NOTE (Unity URP): Remap rawDepth via lerp(UNITY_NEAR_CLIP_VALUE, 1.0, rawDepth) on !UNITY_REVERSED_Z!
vec3 reconstructWorldPos(vec2 screenUv, float rawDepth) {
  vec4 clipPos = vec4(screenUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
  vec4 worldH = uInvViewProj * clipPos;
  return worldH.xyz / max(abs(worldH.w), 1e-5);
}

vec3 unpackNormalTS(vec3 enc, float scale) {
  vec3 n = enc * 2.0 - 1.0;
  n.xy *= scale;
  return normalize(n);
}

vec3 sampleWaterNormal(vec2 worldXZ) {
  vec2 uvA = worldXZ * 0.155 + vec2(uTime * 0.036, uTime * 0.022);
  vec2 uvB = worldXZ * 0.245 + vec2(-uTime * 0.027, uTime * 0.039);
  vec3 nA = unpackNormalTS(texture(uNormalMap, uvA).xyz, 0.72);
  vec3 nB = unpackNormalTS(texture(uNormalMap, uvB).xyz, 0.58);
  vec3 n = normalize(vec3(nA.xy + nB.xy, nA.z * nB.z));
  return normalize(vec3(n.x, max(0.18, n.z), n.y));
}

// Linear sky reflection matching coastal sky dome
vec3 sampleSkyLinear(vec3 R, vec3 sunDir) {
  float h = clamp(R.y, 0.0, 1.0);
  vec3 horizon = vec3(0.54, 0.72, 0.88);
  vec3 zenith  = vec3(0.03, 0.12, 0.42);
  vec3 sky = mix(horizon, zenith, pow(h, 0.58));
  float sunAmt = max(dot(R, sunDir), 0.0);
  sky += vec3(1.0, 0.58, 0.24) * pow(sunAmt, 10.0) * 0.45;
  return sky;
}

void main() {
  vec2 screenUv = clamp((gl_FragCoord.xy - uViewportRect.xy) / max(uViewportRect.zw, vec2(1.0)), 0.001, 0.999);
  float aspect = uViewportRect.z / max(uViewportRect.w, 1.0);

  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 N = sampleWaterNormal(vWorldPos.xz);

  // 1. Un-distorted water depth directly beneath current surface pixel
  float rawSceneDepth = texture(uSceneDepth, screenUv).r;
  bool baseIsSky = rawSceneDepth >= 0.99995;
  float sceneEyeZ = linearizeDepth(rawSceneDepth);
  float baseWaterDepth = baseIsSky ? 18.0 : max(0.0, sceneEyeZ - vViewDepth);

  // 2. View-space & distance-attenuated refraction UV offset (camera-yaw invariant!)
  vec3 nVS = normalize(mat3(uViewMatrix) * N);
  float shallowFade = smoothstep(0.0, 0.55, baseWaterDepth);
  vec2 refrOffset = vec2(nVS.x / max(aspect, 0.5), nVS.y) * (uRefractStrength * shallowFade * 0.52 / max(vViewDepth, 2.5));
  vec2 refrUv = clamp(screenUv + refrOffset, 0.002, 0.998);

  float rawRefrDepth = texture(uSceneDepth, refrUv).r;
  bool refrIsSky = rawRefrDepth >= 0.99995;
  float refrEyeZ = linearizeDepth(rawRefrDepth);
  float refrWaterDepth = refrIsSky ? 18.0 : (refrEyeZ - vViewDepth);

  // CRITICAL TA GUARD: Reject refracted pixels belonging to foreground objects IN FRONT OF water (or sky bleed)
  vec2 finalRefrUv = refrUv;
  float waterDepth = refrWaterDepth;
  float finalRawDepth = rawRefrDepth;
  bool finalIsSky = refrIsSky;
  if (uDepthLeakGuard == 1 && (refrWaterDepth < 0.03 || (refrIsSky && !baseIsSky))) {
    finalRefrUv = screenUv;
    waterDepth = baseWaterDepth;
    finalRawDepth = rawSceneDepth;
    finalIsSky = baseIsSky;
  }
  waterDepth = max(0.0, waterDepth);

  // 3. Underwater scene color (linear from WebGLRenderTarget) + World-Space Projected Dual Caustics
  vec3 underCol = texture(uSceneColor, finalRefrUv).rgb;
  vec3 bedWorldPos = finalIsSky ? vec3(vWorldPos.x, -12.0, vWorldPos.z) : reconstructWorldPos(finalRefrUv, finalRawDepth);
  float verticalDepth = finalIsSky ? 12.0 : max(0.0, vWorldPos.y - bedWorldPos.y);

  // Project caustics along sun ray relative to actual water surface height vWorldPos.y (works at any lake elevation!)
  if (!finalIsSky && waterDepth < 14.0) {
    vec2 causticProj = bedWorldPos.xz - L.xz * ((bedWorldPos.y - vWorldPos.y) / max(0.25, L.y));
    vec2 cUv1 = causticProj * 0.21 + vec2(uTime * 0.034, -uTime * 0.025);
    vec2 cUv2 = causticProj * 0.29 + vec2(-uTime * 0.026, uTime * 0.033);

    float c1R = texture(uFoamMap, cUv1 + vec2(0.009, 0.0)).r;
    float c2R = texture(uFoamMap, cUv2 - vec2(0.007, 0.0)).r;
    float c1G = texture(uFoamMap, cUv1).r;
    float c2G = texture(uFoamMap, cUv2).r;
    float c1B = texture(uFoamMap, cUv1 - vec2(0.009, 0.0)).r;
    float c2B = texture(uFoamMap, cUv2 + vec2(0.007, 0.0)).r;

    // Additive + interference web preserves crisp bright Voronoi caustics lines (unlike sparse min())
    vec3 c1 = vec3(c1R, c1G, c1B);
    vec3 c2 = vec3(c2R, c2G, c2B);
    vec3 caustics = pow(clamp((c1 + c2) * 0.56 + c1 * c2 * 1.45, 0.0, 1.0), vec3(1.35)) * 1.45;

    float causticMask = smoothstep(0.05, 0.42, verticalDepth) * exp(-verticalDepth * 0.38) * smoothstep(0.05, 0.35, L.y);
    underCol += caustics * uCausticsStrength * causticMask * vec3(0.82, 0.98, 1.0);
  }

  // 4. Physical Beer-Lambert Spectral Absorption (exact single transmittance T(d) = exp(-d * sigma))
  vec3 absorptionCoeff = vec3(0.74, 0.22, 0.095) * uAbsorptionScale;
  vec3 transmittance = exp(-waterDepth * absorptionCoeff);
  vec3 deepScatter = vec3(0.006, 0.068, 0.145);
  vec3 refractedBody = mix(deepScatter, underCol, transmittance);

  // 5. Schlick Fresnel Reflection + FP16-safe Blinn-GGX Sun Glitter
  float NoV = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
  vec3 R = reflect(-V, N);
  vec3 envRefl = sampleSkyLinear(R, L);

  vec3 H = normalize(L + V);
  float NoH = max(dot(N, H), 1e-4);
  vec3 sunSpec = vec3(1.0, 0.88, 0.65) * (pow(NoH, 280.0) * 4.2 + pow(NoH, 36.0) * 0.22);

  // 6. Camera-angle-invariant vertical-depth Shoreline & Dynamic Pillar Contact Foam!
  float contactDepth = min(baseWaterDepth, verticalDepth);
  float foamWave = sin(contactDepth * 14.0 - uTime * 3.4) * 0.5 + 0.5;
  float foamNoise = texture(uFoamMap, vWorldPos.xz * 0.34 + N.xz * 0.22 + vec2(uTime * 0.02, -uTime * 0.015)).g;
  float contactMask = 1.0 - smoothstep(0.02, max(0.12, uFoamDepth), contactDepth);
  float foamRing = smoothstep(0.36, 0.68, contactMask * (0.94 + foamWave * 0.28) - foamNoise * 0.36);

  vec3 colorLinear = mix(refractedBody, envRefl, clamp(fresnel * 1.12, 0.04, 0.94)) + sunSpec;
  colorLinear = mix(colorLinear, vec3(0.86, 0.93, 0.97), foamRing * 0.88);

  // Anti-aliased shoreline feathering reusing underCol (zero extra full-screen sceneColor tap!)
  float edgeBlend = smoothstep(0.0, 0.055, baseWaterDepth);
  colorLinear = mix(underCol, colorLinear, edgeBlend);

  // Encode linear -> sRGB for WebGL2 default framebuffer (OMIT in Unity URP Linear pipeline!)
  vec3 colorSrgb = pow(max(colorLinear, vec3(0.0)), vec3(1.0 / 2.2));
  fragColor = vec4(colorSrgb, 1.0);
}
