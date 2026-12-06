#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uOpaqueColor;
uniform sampler2D uOpaqueDepth;
uniform sampler2D uWaterSurface; // RGB = linear surface shading, A: 0=none, 0.5=underside(Snell), 1.0=front(above)
uniform sampler2D uFoamMap;

uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform float uWaveAmp;
uniform float uWaterLevel;
uniform float uFogDensity;
uniform float uCausticsStrength;
uniform float uGodRayStrength;
uniform int uShowMeniscus;

out vec4 fragColor;

// Identical analytical wave height to water-surface.vert.glsl -> pixel-exact curved waterline meniscus!
float evalWaterHeight(vec2 xz, float t, float amp) {
  const vec4 w0 = vec4( 0.88,  0.47, 0.42, 1.35);
  const vec4 w1 = vec4(-0.54,  0.84, 0.68, 1.72);
  const vec4 w2 = vec4( 0.31, -0.95, 1.08, 2.15);
  const vec4 w3 = vec4(-0.92, -0.39, 1.65, 2.68);
  return sin(dot(w0.xy, xz) * w0.z - t * w0.w) * (0.22 * amp)
       + sin(dot(w1.xy, xz) * w1.z - t * w1.w) * (0.14 * amp)
       + sin(dot(w2.xy, xz) * w2.z - t * w2.w) * (0.075 * amp)
       + sin(dot(w3.xy, xz) * w3.z - t * w3.w) * (0.038 * amp);
}

float linearizeDepth(float rawDepth) {
  float ndcZ = rawDepth * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(1e-5, (uFar + uNear - ndcZ * (uFar - uNear)));
}

vec3 reconstructWorldPos(vec2 uv, float ndcZ) {
  vec4 clipPos = vec4(uv * 2.0 - 1.0, ndcZ, 1.0);
  vec4 worldH = uInvViewProj * clipPos;
  return worldH.xyz / max(abs(worldH.w), 1e-5);
}

void main() {
  // 1. Reconstruct exact world position on the camera's NEAR CLIP PLANE to test submersion per-pixel!
  vec3 nearWorldPos = reconstructWorldPos(vUv, -1.0);
  vec3 farWorldPos  = reconstructWorldPos(vUv,  1.0);
  vec3 rayDir = normalize(farWorldPos - nearWorldPos);

  float waveAtLens = evalWaterHeight(nearWorldPos.xz, uTime, uWaveAmp) + uWaterLevel;
  float signedLensH = nearWorldPos.y - waveAtLens;
  bool isLensSubmerged = signedLensH < 0.0;

  vec3 L = normalize(uSunDir);
  vec3 sigmaAbs = vec3(0.46, 0.145, 0.072) * uFogDensity;
  vec3 scatterFog = vec3(0.012, 0.115, 0.195);

  vec3 finalLinear;

  if (isLensSubmerged) {
    // ================= SUBMERGED HALF / FULL UNDERWATER COMPOSITE =================
    // Gentle underwater optical lens ripple wobble (attenuated near meniscus edge to prevent crack)
    float subMask = smoothstep(0.0, 0.08, -signedLensH);
    vec2 wobble = vec2(
      sin(vUv.y * 22.0 + uTime * 2.6),
      cos(vUv.x * 18.0 - uTime * 2.2)
    ) * (0.0022 * subMask);
    vec2 sampleUv = clamp(vUv + wobble, 0.002, 0.998);

    vec4 waterHit = texture(uWaterSurface, sampleUv);
    if (waterHit.a > 0.25 && waterHit.a < 0.75) {
      // Looking UP through the submerged camera at the underside of the wave surface -> Snell's Window + TIR!
      finalLinear = waterHit.rgb;
    } else {
      // Looking at submerged seabed, sunken temple pillars, or deep underwater haze
      float rawDepth = texture(uOpaqueDepth, sampleUv).r;
      bool isSky = rawDepth >= 0.99995;
      float viewDist = isSky ? 38.0 : linearizeDepth(rawDepth);
      vec3 opaqueCol = texture(uOpaqueColor, sampleUv).rgb;

      if (!isSky) {
        vec3 hitWorld = reconstructWorldPos(sampleUv, rawDepth * 2.0 - 1.0);
        // Project crisp chromatic underwater caustics onto submerged geometry below the wave surface
        float subDepth = max(0.0, evalWaterHeight(hitWorld.xz, uTime, uWaveAmp) + uWaterLevel - hitWorld.y);
        vec2 cProj = hitWorld.xz - L.xz * ((hitWorld.y - uWaterLevel) / max(0.28, L.y));
        vec2 cUv1 = cProj * 0.22 + vec2(uTime * 0.036, -uTime * 0.025);
        vec2 cUv2 = cProj * 0.31 + vec2(-uTime * 0.028, uTime * 0.034);

        vec3 c1 = vec3(
          texture(uFoamMap, cUv1 + vec2(0.008, 0.0)).r,
          texture(uFoamMap, cUv1).r,
          texture(uFoamMap, cUv1 - vec2(0.008, 0.0)).r
        );
        vec3 c2 = vec3(
          texture(uFoamMap, cUv2 - vec2(0.006, 0.0)).r,
          texture(uFoamMap, cUv2).r,
          texture(uFoamMap, cUv2 + vec2(0.006, 0.0)).r
        );
        vec3 caustics = pow(clamp((c1 + c2) * 0.56 + c1 * c2 * 1.45, 0.0, 1.0), vec3(1.35)) * 1.4;
        float caustFade = smoothstep(0.0, 0.35, subDepth) * exp(-subDepth * 0.22);
        opaqueCol += caustics * uCausticsStrength * caustFade * vec3(0.68, 0.96, 1.0);
      } else {
        // Underwater horizon deep blue-teal extinction
        opaqueCol = scatterFog * 0.72;
      }

      // Beer-Lambert volumetric underwater absorption + directional sun in-scattering (Henyey-Greenstein-lite)
      float sunPhase = pow(max(dot(rayDir, L), 0.0), 4.0);
      vec3 depthScatter = scatterFog * (0.78 + 0.55 * sunPhase) + vec3(0.03, 0.26, 0.32) * sunPhase * 0.45;
      vec3 T = exp(-viewDist * sigmaAbs);
      finalLinear = mix(depthScatter, opaqueCol, T);

      // Lightweight volumetric underwater sun shafts (crepuscular rays) integrated along 4 steps
      if (uGodRayStrength > 0.01) {
        float maxRay = min(viewDist, 18.0);
        float shaftAcc = 0.0;
        for (int i = 0; i < 4; i++) {
          float frac = (float(i) + 0.5) / 4.0;
          vec3 sp = uCameraPos + rayDir * (frac * maxRay);
          vec2 pProj = sp.xz - L.xz * (sp.y / max(0.32, L.y));
          float rayPat = texture(uFoamMap, pProj * 0.16 + vec2(uTime * 0.025, -uTime * 0.018)).r;
          float depthAtten = exp(-max(0.0, -sp.y) * 0.28);
          shaftAcc += rayPat * depthAtten;
        }
        shaftAcc *= (maxRay / 18.0) * 0.25 * (0.35 + 0.65 * sunPhase);
        finalLinear += vec3(0.18, 0.68, 0.78) * shaftAcc * uGodRayStrength * 0.52;
      }
    }
  } else {
    // ================= ABOVE-WATER HALF COMPOSITE =================
    vec4 waterHit = texture(uWaterSurface, vUv);
    if (waterHit.a > 0.75) {
      finalLinear = waterHit.rgb;
    } else {
      finalLinear = texture(uOpaqueColor, vUv).rgb;
    }
  }

  // 2. Curved Refractive Waterline Meniscus Band (when the wave physically slices across the camera lens!)
  if (uShowMeniscus == 1) {
    float meniscusHalfW = 0.0085;
    float absH = abs(signedLensH);
    if (absH < meniscusHalfW) {
      float t = 1.0 - absH / meniscusHalfW;
      // Dark total-internal-reflection core + bright turquoise specular meniscus lip
      vec2 refractSample = clamp(vUv + vec2(0.0, signedLensH * 2.8), 0.002, 0.998);
      vec3 rimCol = mix(texture(uOpaqueColor, refractSample).rgb * 0.28, vec3(0.45, 0.90, 0.98), pow(t, 2.0));
      float specLip = smoothstep(0.55, 0.96, t) * 0.72;
      finalLinear = mix(finalLinear, rimCol + vec3(0.72, 0.95, 1.0) * specLip, smoothstep(0.0, 0.70, t));
    }
  }

  // Filmic ACES-lite shoulder + sRGB gamma output (OMIT in Unity URP Linear post-processing!)
  finalLinear = (finalLinear * (2.51 * finalLinear + 0.03)) / (finalLinear * (2.43 * finalLinear + 0.59) + 0.14);
  vec3 srgb = pow(clamp(finalLinear, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, 1.0);
}
