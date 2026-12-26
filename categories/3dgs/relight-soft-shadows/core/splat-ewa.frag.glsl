precision highp float;
precision highp int;

in vec2 vLocal;
in vec3 vWorldPos;
in vec3 vNormalW;
in vec3 vBaseColor;
in float vOpacity;

uniform sampler2D uShadowMap;
uniform mat4 uLightViewProj;
uniform vec3 uCamPos;
uniform vec3 uLightDir;
uniform vec2 uViewport;
uniform float uShadowMapSize;
uniform float uShadowRadius;
uniform float uShadowBias;
uniform float uSunIntensity;
uniform float uEnvIntensity;
uniform float uRoughness;
uniform float uRelightBlend;
uniform int uShadowMode;    // 0: PCSS Contact-Hardening, 1: Vogel-Disk PCF, 2: Hard 1-Tap
uniform int uViewMode;      // 0: Relit Final, 1: Split Relit vs Original SuperSplat, 2: Normals, 3: Soft Shadow, 4: Original SuperSplat, 5: Shrunk Ellipsoids
uniform int uLightingMood;  // 0: Warm Studio, 1: Dramatic Spotlight, 2: Twilight Gallery

uniform vec3 uLanternPos;
uniform float uLanternIntensity;

out vec4 fragColor;

const float PI = 3.14159265359;

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec2 vogelDiskSample(int idx, int total, float phi) {
  float r = sqrt((float(idx) + 0.5) / float(total));
  float theta = float(idx) * 2.39996323 + phi;
  return vec2(cos(theta), sin(theta)) * r;
}

float evalSplatShadow(vec3 worldPos, vec3 normalW, float ndl) {
  float slopeBias = uShadowBias * (1.0 + 1.6 * (1.0 - clamp(ndl, 0.0, 1.0)));
  vec3 biasedPos = worldPos + normalW * 0.045 + uLightDir * 0.035;
  vec4 lClip = uLightViewProj * vec4(biasedPos, 1.0);
  vec3 lProj = lClip.xyz / max(lClip.w, 1e-5);
  vec2 sUv = lProj.xy * 0.5 + 0.5;
  float refDepth = lProj.z * 0.5 + 0.5 - slopeBias;

  if (any(lessThan(sUv, vec2(0.002))) || any(greaterThan(sUv, vec2(0.998))) || refDepth > 1.0 || refDepth < 0.0) {
    return 1.0;
  }

  if (uShadowMode == 2) {
    float sd = texture(uShadowMap, sUv).r;
    return refDepth <= sd ? 1.0 : 0.0;
  }

  float texel = 1.0 / max(uShadowMapSize, 256.0);
  float angle = ign(gl_FragCoord.xy) * 6.2831853;
  float filterRadius = uShadowRadius * texel;

  if (uShadowMode == 0) {
    float blockerSum = 0.0;
    float blockerCount = 0.0;
    float searchRadius = max(uShadowRadius * 1.4, 2.5) * texel;
    for (int i = 0; i < 8; i++) {
      vec2 off = vogelDiskSample(i, 8, angle) * searchRadius;
      float sd = texture(uShadowMap, clamp(sUv + off, vec2(0.001), vec2(0.999))).r;
      if (sd < refDepth) {
        blockerSum += sd;
        blockerCount += 1.0;
      }
    }
    if (blockerCount < 0.5) return 1.0;
    float receiverDist = max(refDepth - blockerSum / blockerCount, 0.0);
    filterRadius = uShadowRadius * clamp(receiverDist * 22.0, 0.25, 1.85) * texel;
  }

  float vis = 0.0;
  for (int i = 0; i < 16; i++) {
    vec2 off = vogelDiskSample(i, 16, angle) * filterRadius;
    float sd = texture(uShadowMap, clamp(sUv + off, vec2(0.001), vec2(0.999))).r;
    vis += refDepth <= sd ? 1.0 : 0.0;
  }
  return vis / 16.0;
}

float distributionGGX(float ndh, float rough) {
  float a = max(rough * rough, 0.02);
  float a2 = a * a;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / (PI * denom * denom + 1e-5);
}

float geometrySmith(float ndv, float ndl, float rough) {
  float r = rough + 1.0;
  float k = (r * r) * 0.125;
  return (ndv / (ndv * (1.0 - k) + k + 1e-5)) * (ndl / (ndl * (1.0 - k) + k + 1e-5));
}

vec3 evalPbr(vec3 N, vec3 V, vec3 L, vec3 radiance, vec3 albedo, float rough, float metal) {
  float ndl = max(dot(N, L), 0.0);
  if (ndl <= 0.0) return vec3(0.0);
  float ndv = max(dot(N, V), 0.001);
  vec3 H = normalize(V + L);
  float ndh = max(dot(N, H), 0.0);
  float hdv = max(dot(H, V), 0.0);

  vec3 F0 = mix(vec3(0.045), albedo, metal);
  vec3 F = F0 + (1.0 - F0) * pow(clamp(1.0 - hdv, 0.0, 1.0), 5.0);
  vec3 spec = (distributionGGX(ndh, rough) * geometrySmith(ndv, ndl, rough) * F) / (4.0 * ndv * ndl + 1e-4);
  vec3 kD = (vec3(1.0) - F) * (1.0 - metal);
  return (kD * albedo / PI + spec) * radiance * ndl;
}

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  float r2 = dot(vLocal, vLocal);
  if (r2 > 8.0) {
    discard;
  }

  float alpha = min(0.99, vOpacity * exp(-0.5 * r2));
  if (alpha < 0.004) {
    discard;
  }

  vec3 N = normalize(vNormalW);
  vec3 V = normalize(uCamPos - vWorldPos);
  float screenX = gl_FragCoord.x / max(uViewport.x, 1.0);

  // Split line in Mode 1 (Relit PBR left vs Original SuperSplat right)
  if (uViewMode == 1 && abs(gl_FragCoord.x - uViewport.x * 0.5) < 1.25) {
    fragColor = vec4(0.24, 0.95, 1.0, 1.0);
    return;
  }

  // Diagnostic Mode 2: Real Trained 3DGS Shortest Covariance Axis Normals
  if (uViewMode == 2) {
    fragColor = vec4(N * 0.5 + 0.5, alpha);
    return;
  }

  // Diagnostic Mode 4 (or right side of Split Mode 1): Original unlit SuperSplat capture!
  if (uViewMode == 4 || (uViewMode == 1 && screenX > 0.5)) {
    vec3 origSrgb = pow(clamp(vBaseColor, 0.0, 1.0), vec3(1.0 / 2.2));
    fragColor = vec4(origSrgb, alpha);
    return;
  }

  float ndlSun = max(dot(N, uLightDir), 0.0);
  float shadowVis = evalSplatShadow(vWorldPos, N, ndlSun);

  // Diagnostic Mode 3: Soft Splat Self-Shadow Factor
  if (uViewMode == 3) {
    vec3 shCol = mix(vec3(0.08, 0.11, 0.19), vec3(0.96, 0.95, 0.91), shadowVis * (0.28 + 0.72 * smoothstep(0.0, 0.25, ndlSun)));
    fragColor = vec4(shCol, alpha);
    return;
  }

  // Intrinsic de-lighting approximation: gently normalize extreme darks so wood grain & hardware respond to new lights
  float luma = dot(vBaseColor, vec3(0.2126, 0.7152, 0.0722));
  vec3 albedo = mix(vBaseColor, vBaseColor / max(pow(luma, 0.22), 0.35), 0.35);
  // Subtle material heuristic: bright low-saturation hardware (frets/tuning keys/bridge) is glossier & slightly metallic
  float maxC = max(vBaseColor.r, max(vBaseColor.g, vBaseColor.b));
  float minC = min(vBaseColor.r, min(vBaseColor.g, vBaseColor.b));
  float sat = (maxC - minC) / max(maxC, 1e-3);
  float metal = smoothstep(0.45, 0.75, luma) * (1.0 - smoothstep(0.10, 0.28, sat)) * 0.65;
  float rough = clamp(uRoughness * mix(1.0, 0.55, metal), 0.12, 0.95);

  vec3 sunCol = vec3(1.24, 1.04, 0.82) * uSunIntensity;
  vec3 skyCol = vec3(0.26, 0.36, 0.56);
  vec3 gndCol = vec3(0.14, 0.11, 0.09);
  if (uLightingMood == 1) {
    sunCol = vec3(1.22, 1.16, 1.08) * uSunIntensity;
    skyCol = vec3(0.10, 0.12, 0.18);
    gndCol = vec3(0.05, 0.05, 0.06);
  } else if (uLightingMood == 2) {
    sunCol = vec3(1.05, 0.62, 0.42) * uSunIntensity;
    skyCol = vec3(0.12, 0.18, 0.40);
    gndCol = vec3(0.08, 0.06, 0.12);
  }

  vec3 directSun = evalPbr(N, V, uLightDir, sunCol, albedo, rough, metal) * shadowVis;

  // Dynamic LMB Interactive Point Lantern (real-time specular & warm bounce across real 3DGS guitar!)
  vec3 lVec = uLanternPos - vWorldPos;
  float lDist = max(length(lVec), 0.14);
  vec3 lDir = lVec / lDist;
  float lAtten = uLanternIntensity / (1.0 + 0.55 * lDist * lDist);
  vec3 lanternRad = vec3(1.55, 0.74, 0.24) * lAtten * 2.8;
  vec3 directLantern = evalPbr(N, V, lDir, lanternRad, albedo, rough, metal);

  // Smooth hemisphere ambient + subtle studio rim reflection
  vec3 envAmb = mix(gndCol, skyCol, N.y * 0.5 + 0.5) * albedo * uEnvIntensity * (0.45 + 0.55 * shadowVis);
  vec3 R = reflect(-V, N);
  float rimSpec = pow(max(dot(R, normalize(vec3(-0.4, 0.8, 0.4))), 0.0), mix(36.0, 4.0, rough));
  vec3 envSpec = skyCol * rimSpec * mix(0.35, 0.06, rough) * uEnvIntensity;

  vec3 relitLin = directSun + directLantern + envAmb + envSpec;
  vec3 finalLin = mix(vBaseColor, relitLin, uRelightBlend);

  fragColor = vec4(pow(acesFilmic(finalLin), vec3(1.0 / 2.2)), alpha);
}
