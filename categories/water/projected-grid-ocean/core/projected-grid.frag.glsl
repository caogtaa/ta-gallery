#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vGeoNormal;
in float vCrestFoam;
in float vCamDist;
in float vGridSpacing;
in vec2 vOverlayUv;

uniform sampler2D uNormalMap;
uniform sampler2D uFoamMap;
uniform sampler2D uOverlayTex;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uWindRoughness;
uniform int uEnableBrunetonBrdf; // 1 = Bruneton Slope-Variance BRDF, 0 = Naive Point-Sampled Specular
uniform int uEnableOverlayClip;  // 1 = Apply Ceto Wave Overlay Clip Mask + Wake Foam
uniform int uDebugView;          // 0 = Shaded, 1 = Overlay Mask (R:Damp G:Foam B:Clip), 2 = Slope Variance Heatmap

out vec4 fragColor;

const float PI = 3.14159265359;

// Fast rational approximation of erfc(x) for Smith shadowing-masking Lambda (Eric Bruneton EG 2010)
float erfcApprox(float x) {
  return 2.0 * exp(-x * x) / (2.319 * x + sqrt(4.0 + 1.52 * x * x));
}

float smithLambda(float cosTheta, float sigmaSq) {
  float v = cosTheta / sqrt(max(1e-5, (1.0 - cosTheta * cosTheta) * (2.0 * sigmaSq)));
  return max(0.0, (exp(-v * v) - v * sqrt(PI) * erfcApprox(v)) / max(1e-4, 2.0 * v * sqrt(PI)));
}

// Eric Bruneton (EG 2010) Variance-Integrated Effective Fresnel (prevents over-bright grazing aliasing)
float meanFresnel(float cosThetaV, float sigmaV) {
  return 0.02 + 0.98 * pow(clamp(1.0 - cosThetaV, 0.0, 1.0), 5.0 * exp(-2.69 * sigmaV)) /
    (1.0 + 22.7 * pow(sigmaV, 1.5));
}

// Eric Bruneton (EG 2010) Anisotropic Ross / Beckmann Microfacet Sun Radiance
float reflectedSunRadiance(vec3 L, vec3 V, vec3 N, vec2 sigmaSq) {
  vec3 ty = normalize(vec3(0.0, N.z, -N.y));
  vec3 tx = cross(ty, N);

  vec3 H = normalize(L + V);
  float zetax = dot(H, tx) / max(1e-4, dot(H, N));
  float zetay = dot(H, ty) / max(1e-4, dot(H, N));

  float zL = dot(L, N);
  float zV = dot(V, N);
  float zH = dot(H, N);
  if (zL <= 0.0 || zV <= 0.0 || zH <= 0.0) return 0.0;

  float zH2 = zH * zH;
  float p = exp(-0.5 * (zetax * zetax / sigmaSq.x + zetay * zetay / sigmaSq.y)) /
    (2.0 * PI * sqrt(sigmaSq.x * sigmaSq.y));

  float tanV = atan(dot(V, ty), dot(V, tx));
  float cosV2 = cos(tanV); cosV2 *= cosV2;
  float sigmaV2 = sigmaSq.x * cosV2 + sigmaSq.y * (1.0 - cosV2);

  float tanL = atan(dot(L, ty), dot(L, tx));
  float cosL2 = cos(tanL); cosL2 *= cosL2;
  float sigmaL2 = sigmaSq.x * cosL2 + sigmaSq.y * (1.0 - cosL2);

  float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  float denom = 4.0 * zH2 * zH2 * zV * (1.0 + smithLambda(zL, sigmaL2) + smithLambda(zV, sigmaV2));
  return clamp((p * fresnel) / max(denom, 1e-4), 0.0, 22.0);
}

vec3 sampleCoastalSkyLinear(vec3 d, vec3 sunDir) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 horizon = vec3(0.68, 0.78, 0.88);
  vec3 zenith  = vec3(0.04, 0.15, 0.44);
  vec3 warmGlow = vec3(1.0, 0.56, 0.24);
  vec3 sky = mix(horizon, zenith, pow(h, 0.55));
  float sunAmt = max(dot(d, sunDir), 0.0);
  sky += warmGlow * pow(sunAmt, 8.0) * 0.55;
  return sky;
}

vec3 unpackNormalTS(vec3 enc, float scale) {
  vec3 n = enc * 2.0 - 1.0;
  n.xy *= scale;
  return normalize(n);
}

void main() {
  // 1. Sample localized Ceto Wave Overlay (R: wave damp, G: wake foam, B: dry-hull clip mask, A: wake height)
  float inOverlay = step(0.0, vOverlayUv.x) * step(vOverlayUv.x, 1.0) *
                    step(0.0, vOverlayUv.y) * step(vOverlayUv.y, 1.0);
  vec4 overlay = texture(uOverlayTex, clamp(vOverlayUv, 0.002, 0.998)) * inOverlay;

  // Dry-hull / Sea-cave clipping (Ceto Clip Overlay)
  if (uEnableOverlayClip == 1 && uDebugView == 0 && overlay.b > 0.48) {
    discard;
  }

  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  // 2. Multi-scale capillary detail normals + Seamless Geometry->Normal->BRDF handoff!
  float detailFade = 1.0 - smoothstep(14.0, 115.0, vCamDist);
  vec2 uvA = vWorldPos.xz * 0.22 + vec2(uTime * 0.052, uTime * 0.031);
  vec2 uvB = vWorldPos.xz * 0.58 + vec2(-uTime * 0.044, uTime * 0.068);
  // Intentional high-frequency sparkle octave to expose aliasing when Bruneton BRDF is disabled
  vec2 uvC = vWorldPos.xz * 1.45 + vec2(uTime * 0.085, -uTime * 0.072);

  float microWeight = (uEnableBrunetonBrdf == 1) ? (0.35 + 0.65 * detailFade) : 1.0;
  vec3 nA = unpackNormalTS(texture(uNormalMap, uvA).xyz, 0.62 * uWindRoughness * microWeight);
  vec3 nB = unpackNormalTS(texture(uNormalMap, uvB).xyz, 0.46 * uWindRoughness * microWeight);
  vec3 nC = unpackNormalTS(texture(uNormalMap, uvC).xyz, (uEnableBrunetonBrdf == 1 ? 0.22 * detailFade : 0.65) * uWindRoughness);
  vec3 detailTS = normalize(vec3(nA.xy + nB.xy + nC.xy, nA.z * nB.z * nC.z));

  vec3 geoN = normalize(vGeoNormal);
  // Blend geometric wave normal smoothly toward upward mean normal at extreme horizon distance when Bruneton BRDF is ON
  vec3 baseN = (uEnableBrunetonBrdf == 1)
    ? normalize(mix(vec3(0.0, 1.0, 0.0), geoN, 1.0 - smoothstep(60.0, 175.0, vCamDist) * 0.72))
    : geoN;
  vec3 N = normalize(vec3(baseN.x + detailTS.x, max(0.18, baseN.y), baseN.z + detailTS.y));

  // 3. Eric Bruneton Distance-Aware Anisotropic Slope Variance (unresolved wave energy -> analytical sigmaSq)
  float pixelScale = clamp(vGridSpacing * 0.16 + vCamDist / 160.0, 0.0, 1.0);
  float baseVar = 0.0045 + 0.042 * uWindRoughness * uWindRoughness;
  // Energy transferred from sub-pixel waves & far geometric octaves into analytical slope variance
  float transferredVar = (0.018 + 0.115 * pixelScale) * uWindRoughness * uWindRoughness;
  vec2 sigmaSq = vec2(baseVar + transferredVar * 1.25, baseVar + transferredVar * 0.78);

  // Diagnostic Views
  if (uDebugView == 1) {
    vec3 dbg = vec3(overlay.r, overlay.g, overlay.b);
    vec3 gridTint = mix(vec3(0.05, 0.11, 0.18), dbg, clamp(max(overlay.r, max(overlay.g, overlay.b)) * 1.35, 0.0, 1.0));
    if (inOverlay < 0.5) gridTint = vec3(0.02, 0.05, 0.09);
    fragColor = vec4(pow(gridTint, vec3(1.0 / 2.2)), 1.0);
    return;
  }
  if (uDebugView == 2) {
    float vNorm = clamp((sigmaSq.x + sigmaSq.y) * 4.5, 0.0, 1.0);
    vec3 heat = mix(vec3(0.06, 0.22, 0.78), vec3(0.12, 0.82, 0.58), smoothstep(0.0, 0.5, vNorm));
    heat = mix(heat, vec3(0.98, 0.42, 0.12), smoothstep(0.45, 1.0, vNorm));
    fragColor = vec4(pow(heat, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  // 4. Reflection, Sun Glitter Path & Subsurface Ocean Body
  float NoV = max(dot(N, V), 0.001);
  vec3 R = reflect(-V, N);
  R.y = max(R.y, 0.02);

  // Soften sky reflection toward zenith average as slope variance increases (Bruneton sky integration)
  vec3 skySharp = sampleCoastalSkyLinear(R, L);
  vec3 skyBroad = sampleCoastalSkyLinear(normalize(mix(R, vec3(0.0, 1.0, 0.0), 0.45)), L);

  float fresnel;
  vec3 skyRefl;
  vec3 sunGlitter;

  if (uEnableBrunetonBrdf == 1) {
    float sigmaV = sqrt(max(1e-5, 0.5 * (sigmaSq.x + sigmaSq.y)));
    fresnel = meanFresnel(NoV, sigmaV);
    skyRefl = mix(skySharp, skyBroad, clamp(sigmaV * 2.2, 0.0, 0.85));
    float sunRad = reflectedSunRadiance(L, V, N, sigmaSq);
    sunGlitter = vec3(1.0, 0.86, 0.62) * sunRad * 3.2;
  } else {
    // Naive point-sampled specular & Fresnel (exhibits harsh horizon pixel sparkling!)
    fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
    skyRefl = skySharp;
    vec3 H = normalize(L + V);
    float NoH = max(dot(N, H), 0.0);
    sunGlitter = vec3(1.0, 0.86, 0.62) * (pow(NoH, 460.0) * 18.0 + pow(NoH, 48.0) * 0.25);
  }

  // Deep ocean absorption + backlit crest subsurface scattering (jade emerald glow)
  vec3 deepOcean = vec3(0.008, 0.055, 0.125);
  vec3 sssTint   = vec3(0.025, 0.34, 0.32);
  float backLight = pow(clamp(dot(V, -L + N * 0.45), 0.0, 1.0), 3.2);
  float sssMask = clamp(vCrestFoam * 0.85 + 0.15, 0.0, 1.0) * (0.28 + backLight * 0.95) * smoothstep(0.02, 0.3, L.y);
  vec3 waterBody = deepOcean + sssTint * sssMask * 0.55;

  // Crest whitecaps + Ceto Wave Overlay wake foam
  float foamTex = texture(uFoamMap, vWorldPos.xz * 0.28 + vec2(uTime * 0.025, -uTime * 0.018)).g;
  float crestFoam = smoothstep(0.46, 0.82, vCrestFoam - foamTex * 0.28) * (1.0 - smoothstep(45.0, 145.0, vCamDist));
  float overlayFoam = (uEnableOverlayClip == 1)
    ? smoothstep(0.18, 0.72, overlay.g - foamTex * 0.22)
    : 0.0;
  float totalFoam = clamp(max(crestFoam * 0.72, overlayFoam * 0.95), 0.0, 1.0);

  vec3 colorLinear = mix(waterBody, skyRefl, clamp(fresnel, 0.02, 0.96)) + sunGlitter;
  vec3 foamColor = vec3(0.84, 0.91, 0.96) * (0.35 + 0.65 * max(L.y, 0.1));
  colorLinear = mix(colorLinear, foamColor, totalFoam);

  // Bruneton-inspired atmospheric aerial perspective blending smoothly into horizon sky
  vec3 horizonFogCol = sampleCoastalSkyLinear(normalize(vec3(-V.x, 0.04, -V.z)), L);
  float fogFactor = 1.0 - exp(-pow(vCamDist / 168.0, 2.2));
  colorLinear = mix(colorLinear, horizonFogCol, clamp(fogFactor, 0.0, 0.96));

  // Filmic ACES-lite shoulder so intense sun glitter preserves golden hue without clipping flat white
  colorLinear = (colorLinear * (2.51 * colorLinear + 0.03)) / (colorLinear * (2.43 * colorLinear + 0.59) + 0.14);
  vec3 colorSrgb = pow(clamp(colorLinear, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(colorSrgb, 1.0);
}
