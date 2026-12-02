#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWaveNormal;
in float vWaveHeight;
in float vCrestFold;
in float vViewDepth;
in vec2 vUv;

uniform sampler2D uReflectTex;
uniform sampler2D uSceneDepth;
uniform sampler2D uNormalMap;
uniform sampler2D uFoamMap;

uniform mat4 uReflectViewProj;
uniform vec4 uViewportRect;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform float uReflDistort;
uniform float uSssStrength;
uniform int uEnablePlanarRefl; // 1 = real mirrored planar reflection RT, 0 = sky fallback

out vec4 fragColor;

float linearizeDepth(float rawDepth) {
  float ndcZ = rawDepth * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(1e-5, (uFar + uNear - ndcZ * (uFar - uNear)));
}

vec3 unpackNormalTS(vec3 enc, float scale) {
  vec3 n = enc * 2.0 - 1.0;
  n.xy *= scale;
  return normalize(n);
}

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
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Re-normalize interpolated Gerstner normal before blending dual micro capillary ripples
  vec2 uvA = vWorldPos.xz * 0.18 + vec2(uTime * 0.042, uTime * 0.025);
  vec2 uvB = vWorldPos.xz * 0.31 + vec2(-uTime * 0.032, uTime * 0.048);
  vec3 dA = unpackNormalTS(texture(uNormalMap, uvA).xyz, 0.42);
  vec3 dB = unpackNormalTS(texture(uNormalMap, uvB).xyz, 0.34);
  vec3 microXZ = vec3(dA.x + dB.x, 0.0, dA.y + dB.y);
  vec3 N = normalize(normalize(vWaveNormal) + microXZ * 0.40);

  // Water depth for shoreline foam & ocean tint
  float rawDepth = texture(uSceneDepth, screenUv).r;
  float waterDepth = rawDepth >= 0.99995 ? 18.0 : max(0.0, linearizeDepth(rawDepth) - vViewDepth);
  float depthAtten = 1.0 - exp(-waterDepth * 0.72);

  // Deep ocean scattering + backlit turquoise wave-crest Subsurface Scattering (SSS)
  vec3 shallowTint = vec3(0.015, 0.21, 0.25);
  vec3 deepOcean   = vec3(0.004, 0.045, 0.115);
  vec3 bodyColor   = mix(shallowTint, deepOcean, depthAtten);

  vec3 sssHalf = normalize(L + N * 0.42);
  float backLight = pow(clamp(dot(V, -sssHalf), 0.0, 1.0), 4.0);
  float crestHeightMask = smoothstep(-0.02, 0.34, vWaveHeight) + clamp(vCrestFold * 0.6, 0.0, 1.0);
  vec3 sssGlow = vec3(0.02, 0.48, 0.44) * backLight * crestHeightMask * uSssStrength;
  bodyColor += sssGlow;

  // Schlick Fresnel (F0 = 0.02)
  float NoV = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);

  // Camera-yaw invariant Planar Reflection: perturb world XZ on rest plane Y=0 BEFORE multiplying uReflectViewProj!
  vec3 reflColor;
  if (uEnablePlanarRefl == 1) {
    vec3 perturbedReflPos = vec3(vWorldPos.x + N.x * uReflDistort * 1.15, 0.0, vWorldPos.z + N.z * uReflDistort * 1.15);
    vec4 reflClip = uReflectViewProj * vec4(perturbedReflPos, 1.0);
    vec2 sampleUv = clamp((reflClip.xy / max(abs(reflClip.w), 1e-4)) * 0.5 + 0.5, 0.004, 0.996);
    reflColor = texture(uReflectTex, sampleUv).rgb;
  } else {
    reflColor = sampleSkyLinear(reflect(-V, N), L);
  }

  // Crisp sun specular sparkle (highp safe)
  vec3 H = normalize(L + V);
  float NoH = max(dot(N, H), 1e-4);
  vec3 sunSpec = vec3(1.0, 0.88, 0.65) * (pow(NoH, 340.0) * 4.8 + pow(NoH, 44.0) * 0.22);

  // Crisp wave-crest whitecaps + tight shoreline contact foam (keeps mid-cove mirror reflection crystal clear!)
  float foamTex = texture(uFoamMap, vWorldPos.xz * 0.28 + vec2(uTime * 0.03, -uTime * 0.02)).g;
  float crestFoam = smoothstep(0.42, 0.78, vCrestFold * 1.05 - foamTex * 0.38);
  float shoreFoam = smoothstep(0.42, 0.74, (1.0 - smoothstep(0.02, 0.42, waterDepth)) - foamTex * 0.40);
  float totalFoam = clamp(max(crestFoam * 0.75, shoreFoam * 0.9), 0.0, 1.0);

  vec3 colorLinear = mix(bodyColor, reflColor, clamp(fresnel * 1.18 + 0.14, 0.16, 0.95)) + sunSpec;
  colorLinear = mix(colorLinear, vec3(0.88, 0.94, 0.98), totalFoam * 0.85);

  // Encode linear -> sRGB for WebGL2 default framebuffer (OMIT in Unity URP Linear pipeline!)
  vec3 colorSrgb = pow(max(colorLinear, vec3(0.0)), vec3(1.0 / 2.2));
  fragColor = vec4(colorSrgb, 1.0);
}
