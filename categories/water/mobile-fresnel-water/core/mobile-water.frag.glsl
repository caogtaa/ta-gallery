#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec2 vUv;
in float vApproxDepth;

uniform sampler2D uNormalMap;
uniform sampler2D uFoamMap;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uNormalScale;
uniform float uFlowSpeed;
uniform int uUseFlowMap; // 0 = Dual-Scroll Normals, 1 = Dual-Phase Flow-Map Advection

out vec4 fragColor;

vec3 unpackNormalTS(vec3 enc, float scale) {
  vec3 n = enc * 2.0 - 1.0;
  n.xy *= scale;
  return normalize(n);
}

// Analytical cove stream flow vector curving gently around the two rear pillars
vec2 sampleProceduralFlow(vec2 xz) {
  vec2 baseFlow = vec2(0.55, 0.32);
  // Swirl smoothly around left and right pillars
  vec2 d1 = xz - vec2(-5.4, -1.8);
  vec2 d2 = xz - vec2(4.8, -2.4);
  float r1 = max(1.1, length(d1));
  float r2 = max(1.2, length(d2));
  vec2 tang1 = vec2(-d1.y, d1.x) / r1 * exp(-r1 * 0.28);
  vec2 tang2 = vec2(d2.y, -d2.x) / r2 * exp(-r2 * 0.28);
  return normalize(baseFlow + tang1 * 1.25 + tang2 * 1.25);
}

// Dual-phase flow-map advection (Alex Vlachos / Valve L4D2) eliminates UV stretching via 0.5-phase triangle blend
vec3 sampleWaterNormal(vec2 worldXZ) {
  vec2 baseUv = worldXZ * 0.145;
  if (uUseFlowMap == 1) {
    vec2 flow = sampleProceduralFlow(worldXZ) * 0.42;
    float cycle = uTime * uFlowSpeed * 0.22;
    float p0 = fract(cycle);
    float p1 = fract(cycle + 0.5);
    float blend = abs(2.0 * p0 - 1.0);

    vec3 n0 = unpackNormalTS(texture(uNormalMap, baseUv - flow * p0).xyz, uNormalScale);
    vec3 n1 = unpackNormalTS(texture(uNormalMap, baseUv - flow * p1 + vec2(0.37, 0.61)).xyz, uNormalScale);
    vec3 n = normalize(mix(n0, n1, blend));
    // Convert tangent-space (XY horizontal, Z up) into world-space Y-up normal
    return normalize(vec3(n.x, max(0.15, n.z), n.y));
  } else {
    float t = uTime * uFlowSpeed;
    vec2 uvA = baseUv + vec2(t * 0.042, t * 0.028);
    vec2 uvB = baseUv * 1.48 + vec2(-t * 0.031, t * 0.047);
    vec3 nA = unpackNormalTS(texture(uNormalMap, uvA).xyz, uNormalScale);
    vec3 nB = unpackNormalTS(texture(uNormalMap, uvB).xyz, uNormalScale * 0.8);
    // RNM-lite blend in tangent space
    vec3 n = normalize(vec3(nA.xy + nB.xy, nA.z * nB.z));
    return normalize(vec3(n.x, max(0.15, n.z), n.y));
  }
}

vec3 sampleSkyApprox(vec3 R, vec3 sunDir) {
  float h = clamp(R.y, 0.0, 1.0);
  vec3 horizon = vec3(0.74, 0.85, 0.94);
  vec3 zenith  = vec3(0.14, 0.35, 0.66);
  vec3 sky = mix(horizon, zenith, pow(h, 0.58));
  float sunAmt = max(dot(R, sunDir), 0.0);
  sky += vec3(1.0, 0.78, 0.50) * pow(sunAmt, 10.0) * 0.45;
  return sky;
}

void main() {
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 N = sampleWaterNormal(vWorldPos.xz);

  // Schlick Fresnel for water (F0 = 0.02)
  float NoV = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);

  // Pure analytical shallow-to-deep tint (ZERO DepthTexture / CopyColor!)
  float depthFactor = 1.0 - exp(-vApproxDepth * 0.68);
  vec3 shallowCol = vec3(0.10, 0.56, 0.58);
  vec3 deepCol    = vec3(0.02, 0.14, 0.27);
  vec3 waterBody  = mix(shallowCol, deepCol, depthFactor);

  // Approximate sky/environment reflection
  vec3 R = reflect(-V, N);
  vec3 envRefl = sampleSkyApprox(R, L);

  // Crisp Blinn-GGX sun glitter highlight
  vec3 H = normalize(L + V);
  float NoH = max(dot(N, H), 0.0);
  float specTight = pow(NoH, 320.0) * 3.4;
  float specBroad = pow(NoH, 36.0) * 0.24;
  vec3 sunSpec = vec3(1.0, 0.93, 0.78) * (specTight + specBroad);

  // Baked/analytical shore foam band (no dynamic pillar contact foam without DepthTexture)
  float foamTex = texture(uFoamMap, vWorldPos.xz * 0.24 + vec2(uTime * 0.03, -uTime * 0.02)).g;
  float shoreBand = 1.0 - smoothstep(0.05, 0.55, vApproxDepth);
  float foamMask = smoothstep(0.32, 0.68, shoreBand * 1.15 - foamTex * 0.38);

  vec3 color = mix(waterBody, envRefl, clamp(fresnel * 1.15, 0.0, 0.95)) + sunSpec;
  color = mix(color, vec3(0.93, 0.97, 0.99), foamMask * 0.85);

  // Transparency increases smoothly in shallow water (alpha-blended forward water)
  float alpha = clamp(mix(0.42, 0.94, depthFactor) + fresnel * 0.35 + foamMask * 0.5, 0.0, 0.98);
  fragColor = vec4(color, alpha);
}
