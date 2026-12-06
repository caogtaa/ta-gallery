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
uniform int uFlowMode; // 0 = Dual-Scroll Normals, 1 = Valve Dual-Phase Flow-Map, 2 = Tiled Directional Flow (van Hoesel 2011)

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

// Single tile evaluation for Frans van Hoesel (SIGGRAPH 2011) Tiled Directional Flow:
// Each grid cell samples a uniform flow vector at its center -> rigid rotation + steady translation (ZERO pulsing & shear!)
vec3 sampleDirectionalTile(vec2 gridPos, vec2 gridShift, float tileScale, float speed, out float weight) {
  vec2 shifted = gridPos + gridShift;
  vec2 cellIdx = floor(shifted);
  vec2 f = fract(shifted);
  // 2D separable tent weight: strictly 0.0 on cell boundaries where floor() jumps, sums to 1.0 across 4 staggered grids!
  vec2 tent = 1.0 - abs(2.0 * f - 1.0);
  weight = tent.x * tent.y;

  vec2 cellCenterWorld = (cellIdx + 0.5 - gridShift) / tileScale;
  vec2 flow = sampleProceduralFlow(cellCenterWorld);
  float flowMag = max(length(flow), 1e-4);
  vec2 dir = flow / flowMag;

  // Per-cell deterministic phase jitter prevents neighboring aligned tiles from echoing
  vec2 cellHash = fract(sin(vec2(dot(cellIdx, vec2(127.1, 311.7)), dot(cellIdx, vec2(269.5, 183.3)))) * 43758.5453);

  // Rotate local tile coordinates into flow-aligned frame (+V along flow direction)
  vec2 rel = shifted - (cellIdx + 0.5);
  mat2 toFlow = mat2(dir.y, -dir.x, dir.x, dir.y);
  vec2 tileUv = toFlow * rel * 0.72 + cellHash;
  tileUv.y -= uTime * speed * 0.34 * flowMag;

  vec3 nLocal = unpackNormalTS(texture(uNormalMap, tileUv).xyz, uNormalScale);
  // Rotate sampled tangent-space slope back into world XZ frame via transpose(toFlow)
  vec2 nWorldXZ = vec2(dir.y * nLocal.x + dir.x * nLocal.y, -dir.x * nLocal.x + dir.y * nLocal.y);
  return vec3(nWorldXZ.x, nWorldXZ.y, nLocal.z);
}

// 0 = Dual-Scroll Normals, 1 = Valve Dual-Phase Flow-Map, 2 = Frans van Hoesel Tiled Directional Flow
vec3 sampleWaterNormal(vec2 worldXZ) {
  vec2 baseUv = worldXZ * 0.145;
  if (uFlowMode == 1) {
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
  } else if (uFlowMode == 2) {
    float tileScale = 0.26;
    vec2 gridPos = worldXZ * tileScale;
    float w00, w10, w01, w11;
    vec3 n00 = sampleDirectionalTile(gridPos, vec2(0.0, 0.0), tileScale, uFlowSpeed, w00);
    vec3 n10 = sampleDirectionalTile(gridPos, vec2(0.5, 0.0), tileScale, uFlowSpeed, w10);
    vec3 n01 = sampleDirectionalTile(gridPos, vec2(0.0, 0.5), tileScale, uFlowSpeed, w01);
    vec3 n11 = sampleDirectionalTile(gridPos, vec2(0.5, 0.5), tileScale, uFlowSpeed, w11);
    vec3 n = normalize(n00 * w00 + n10 * w10 + n01 * w01 + n11 * w11);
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
