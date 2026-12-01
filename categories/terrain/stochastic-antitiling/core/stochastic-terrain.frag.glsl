#version 300 es
// ============================================================================
// TA Gallery — 3-Tap Simplex / Hex Stochastic Anti-Tiling Terrain
// Reference: Heitz & Neyret 2018 / Mikkelsen 2022 "Practical Real-Time Hex-Tiling"
//
// Features:
//   - Simplex triangular lattice decomposition with deterministic per-vertex UV offset + 2D rotation
//   - Explicit rotated analytical derivatives via textureGrad() (zero mipmap triangle seams!)
//   - Exact inverse-rotation of tangent-space normal maps (zero rotated-lighting artifacts!)
//   - Contrast-sharpened barycentric blending (prevents gray-mush washout)
//   - Live toggleable comparison: Mode 0 (Hex Stochastic), Mode 1 (Dual-Scale Mobile), Mode 2 (Raw Periodic)
// ============================================================================
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vTerrainUv;

uniform sampler2D uSplatMap;
uniform sampler2D uAlbedo0;
uniform sampler2D uAlbedo1;
uniform sampler2D uAlbedo2;
uniform sampler2D uAlbedo3;
uniform sampler2D uNormal0;
uniform sampler2D uNormal1;
uniform sampler2D uNormal2;
uniform sampler2D uNormal3;

uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform int uAntiTileMode;     // 0 = Hex/Simplex Stochastic, 1 = Dual-Scale Mobile, 2 = Raw Periodic
uniform float uUvScale;        // Default 0.24
uniform float uHexScale;       // Default 1.35 (lattice density)
uniform float uHexContrast;    // Default 5.0 (weight sharpening exponent)
uniform float uRotateAmount;   // Default 1.0 (0 = translate only, 1 = full 360 deg random rotation)
uniform float uUseExplicitGrad;// 1.0 = textureGrad (clean), 0.0 = raw texture() (exposes mip seam bug!)
uniform float uDebugLattice;   // 1.0 = overlay simplex triangle lattice boundaries

out vec4 fragColor;

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

vec3 unpackNormalTS(vec3 enc, float strength) {
  vec3 n = enc * 2.0 - 1.0;
  n.xy *= strength;
  return normalize(n);
}

struct SimplexCell {
  vec2 v1;
  vec2 v2;
  vec2 v3;
  vec3 w;      // Contrast-sharpened normalized weights
  vec3 rawW;   // Raw barycentric weights for debug wireframe
};

SimplexCell computeSimplexCell(vec2 uv, float hexScale, float contrast) {
  // Skew square grid into equilateral simplex triangle lattice
  const mat2 gridToSkewed = mat2(1.0, -0.57735027, 0.0, 1.15470054);
  vec2 skewed = gridToSkewed * (uv * hexScale);

  vec2 baseId = floor(skewed);
  vec3 temp = vec3(fract(skewed), 0.0);
  temp.z = 1.0 - temp.x - temp.y;

  SimplexCell cell;
  if (temp.z > 0.0) {
    cell.rawW = vec3(temp.z, temp.y, temp.x);
    cell.v1 = baseId;
    cell.v2 = baseId + vec2(0.0, 1.0);
    cell.v3 = baseId + vec2(1.0, 0.0);
  } else {
    cell.rawW = vec3(-temp.z, 1.0 - temp.y, 1.0 - temp.x);
    cell.v1 = baseId + vec2(1.0, 1.0);
    cell.v2 = baseId + vec2(1.0, 0.0);
    cell.v3 = baseId + vec2(0.0, 1.0);
  }

  // Variance-preserving contrast sharpening keeps blades & rock grains razor crisp
  vec3 cw = pow(max(cell.rawW, vec3(1e-4)), vec3(max(contrast, 1.0)));
  cell.w = cw / max(cw.x + cw.y + cw.z, 1e-4);
  return cell;
}

void sampleLayerStochastic(
  sampler2D albedoTex,
  sampler2D normalTex,
  vec2 uv,
  vec2 duvdx,
  vec2 duvdy,
  SimplexCell cell,
  float allowRotate,
  float normStr,
  out vec4 outAh,
  out vec3 outNormalTS,
  out float outRough
) {
  // Per-vertex hash: offset + optional rotation
  vec2 h1 = hash22(cell.v1);
  vec2 h2 = hash22(cell.v2);
  vec2 h3 = hash22(cell.v3);

  float a1 = h1.x * 6.2831853 * uRotateAmount * allowRotate;
  float a2 = h2.x * 6.2831853 * uRotateAmount * allowRotate;
  float a3 = h3.x * 6.2831853 * uRotateAmount * allowRotate;

  mat2 r1 = rot2(a1);
  mat2 r2 = rot2(a2);
  mat2 r3 = rot2(a3);

  vec2 uv1 = r1 * uv + h1;
  vec2 uv2 = r2 * uv + h2;
  vec2 uv3 = r3 * uv + h3;

  vec4 ah1, ah2, ah3;
  vec4 nr1, nr2, nr3;

  if (uUseExplicitGrad > 0.5) {
    // Explicit rotated analytical derivatives eliminate 1px hardware mipmap seams at triangle borders!
    ah1 = textureGrad(albedoTex, uv1, r1 * duvdx, r1 * duvdy);
    ah2 = textureGrad(albedoTex, uv2, r2 * duvdx, r2 * duvdy);
    ah3 = textureGrad(albedoTex, uv3, r3 * duvdx, r3 * duvdy);

    nr1 = textureGrad(normalTex, uv1, r1 * duvdx, r1 * duvdy);
    nr2 = textureGrad(normalTex, uv2, r2 * duvdx, r2 * duvdy);
    nr3 = textureGrad(normalTex, uv3, r3 * duvdx, r3 * duvdy);
  } else {
    // Deliberate educational fallback: raw texture() exposes infamous mipmap triangle seam artifacts!
    ah1 = texture(albedoTex, uv1);
    ah2 = texture(albedoTex, uv2);
    ah3 = texture(albedoTex, uv3);

    nr1 = texture(normalTex, uv1);
    nr2 = texture(normalTex, uv2);
    nr3 = texture(normalTex, uv3);
  }

  outAh = ah1 * cell.w.x + ah2 * cell.w.y + ah3 * cell.w.z;
  outRough = nr1.a * cell.w.x + nr2.a * cell.w.y + nr3.a * cell.w.z;

  // Counter-rotate unpacked tangent normals by transpose(R) so sun lighting stays coherent across tiles!
  vec3 n1 = unpackNormalTS(nr1.rgb, normStr);
  vec3 n2 = unpackNormalTS(nr2.rgb, normStr);
  vec3 n3 = unpackNormalTS(nr3.rgb, normStr);
  n1.xy = transpose(r1) * n1.xy;
  n2.xy = transpose(r2) * n2.xy;
  n3.xy = transpose(r3) * n3.xy;

  outNormalTS = normalize(n1 * cell.w.x + n2 * cell.w.y + n3 * cell.w.z);
}

void sampleLayerDualScale(
  sampler2D albedoTex,
  sampler2D normalTex,
  vec2 uv,
  float distFade,
  float normStr,
  out vec4 outAh,
  out vec3 outNormalTS,
  out float outRough
) {
  vec4 ahNear = texture(albedoTex, uv);
  vec4 ahFar  = texture(albedoTex, uv * 0.27 + vec2(0.37, 0.71));
  vec4 nrNear = texture(normalTex, uv);
  vec4 nrFar  = texture(normalTex, uv * 0.27 + vec2(0.37, 0.71));

  outAh = mix(ahNear, ahFar, distFade * 0.65);
  outRough = mix(nrNear.a, nrFar.a, distFade * 0.65);
  vec3 nNear = unpackNormalTS(nrNear.rgb, normStr);
  vec3 nFar  = unpackNormalTS(nrFar.rgb, normStr * 0.75);
  outNormalTS = normalize(mix(nNear, nFar, distFade * 0.65));
}

vec4 computeHeightBlendWeights(vec4 splatW, vec4 heights, float depth) {
  vec4 gatedH = heights * smoothstep(vec4(0.0), vec4(0.12), splatW);
  vec4 score = splatW + gatedH;
  float maxScore = max(max(score.r, score.g), max(score.b, score.a));
  float cutoff = maxScore - max(depth, 0.015);
  vec4 b = max(score - vec4(cutoff), vec4(0.0)) * step(vec4(0.001), splatW);
  float sum = b.r + b.g + b.b + b.a;
  return sum > 1e-4 ? (b / sum) : splatW;
}

vec3 evalTerrainLighting(vec3 albedoLin, vec3 N, float roughness, vec3 worldPos, vec3 L, vec3 V) {
  vec3 H = normalize(L + V);
  float ndotl = max(dot(N, L), 0.0);
  float ndoth = max(dot(N, H), 0.0);
  float ndotv = max(dot(N, V), 0.0);

  float alpha = max(roughness * roughness, 0.08);
  float a2 = alpha * alpha;
  float d = ndoth * ndoth * (a2 - 1.0) + 1.0;
  float specD = a2 / max(3.14159265 * d * d, 1e-4);
  float F = 0.04 + 0.96 * pow(1.0 - ndotv, 5.0);
  vec3 spec = vec3(F * min(specD * 0.22, 3.0) * ndotl) * vec3(1.15, 1.05, 0.92);

  vec3 sunColor = vec3(2.05, 1.88, 1.58) * ndotl;
  vec3 hemi = mix(vec3(0.11, 0.12, 0.14), vec3(0.32, 0.45, 0.68), N.y * 0.5 + 0.5);
  vec3 backFill = vec3(0.12, 0.17, 0.24) * max(dot(N, normalize(vec3(-L.x, 0.35, -L.z))), 0.0);

  vec3 lit = albedoLin * (sunColor + hemi + backFill) + spec;

  float dist = length(uCameraPos - worldPos);
  float haze = 1.0 - exp(-pow(max(dist - 20.0, 0.0) * 0.014, 1.6));
  vec3 horizonCol = vec3(0.56, 0.72, 0.88);
  return mix(lit, horizonCol, clamp(haze * 0.68, 0.0, 0.68));
}

vec3 tonemapAndSrgb(vec3 col) {
  vec3 mapped = col / (col + vec3(1.0));
  return pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2));
}

void main() {
  vec3 geomN = normalize(vWorldNormal);
  vec4 splat = texture(uSplatMap, vTerrainUv);
  vec4 linW = splat / max(splat.r + splat.g + splat.b + splat.a, 1e-4);

  vec2 tileUv = vWorldPos.xz * uUvScale;
  vec2 duvdx = dFdx(tileUv);
  vec2 duvdy = dFdy(tileUv);
  float camDist = length(uCameraPos - vWorldPos);
  float distFade = smoothstep(10.0, 38.0, camDist);

  SimplexCell cell = computeSimplexCell(tileUv, uHexScale, uHexContrast);

  vec4 ah0, ah1, ah2, ah3;
  vec3 n0, n1, n2, n3;
  float r0, r1, r2, r3;
  float normStr = 1.05;

  if (uAntiTileMode == 0) {
    // Mode 0: Full 3-Tap Hex/Simplex Stochastic Anti-Tiling (grass/rock/snow rotated; cobble translated only)
    sampleLayerStochastic(uAlbedo0, uNormal0, tileUv, duvdx, duvdy, cell, 1.0, normStr, ah0, n0, r0);
    sampleLayerStochastic(uAlbedo1, uNormal1, tileUv, duvdx, duvdy, cell, 0.0, normStr, ah1, n1, r1);
    sampleLayerStochastic(uAlbedo2, uNormal2, tileUv, duvdx, duvdy, cell, 1.0, normStr, ah2, n2, r2);
    sampleLayerStochastic(uAlbedo3, uNormal3, tileUv, duvdx, duvdy, cell, 1.0, normStr, ah3, n3, r3);
  } else if (uAntiTileMode == 1) {
    // Mode 1: Cheap Mobile Dual-Scale Distance Crossfade (2x taps, GLES2 friendly)
    sampleLayerDualScale(uAlbedo0, uNormal0, tileUv, distFade, normStr, ah0, n0, r0);
    sampleLayerDualScale(uAlbedo1, uNormal1, tileUv, distFade, normStr, ah1, n1, r1);
    sampleLayerDualScale(uAlbedo2, uNormal2, tileUv, distFade, normStr, ah2, n2, r2);
    sampleLayerDualScale(uAlbedo3, uNormal3, tileUv, distFade, normStr, ah3, n3, r3);
  } else {
    // Mode 2: Raw Periodic Tiling Baseline
    ah0 = texture(uAlbedo0, tileUv); vec4 nr0 = texture(uNormal0, tileUv); n0 = unpackNormalTS(nr0.rgb, normStr); r0 = nr0.a;
    ah1 = texture(uAlbedo1, tileUv); vec4 nr1 = texture(uNormal1, tileUv); n1 = unpackNormalTS(nr1.rgb, normStr); r1 = nr1.a;
    ah2 = texture(uAlbedo2, tileUv); vec4 nr2 = texture(uNormal2, tileUv); n2 = unpackNormalTS(nr2.rgb, normStr); r2 = nr2.a;
    ah3 = texture(uAlbedo3, tileUv); vec4 nr3 = texture(uNormal3, tileUv); n3 = unpackNormalTS(nr3.rgb, normStr); r3 = nr3.a;
  }

  vec4 heights = vec4(ah0.a, ah1.a, ah2.a, ah3.a);
  vec4 w = computeHeightBlendWeights(linW, heights, 0.12);

  vec3 albedoSrgb = ah0.rgb * w.r + ah1.rgb * w.g + ah2.rgb * w.b + ah3.rgb * w.a;
  vec3 albedoLin = pow(max(albedoSrgb, vec3(1e-4)), vec3(2.2));
  float roughness = r0 * w.r + r1 * w.g + r2 * w.b + r3 * w.a;
  vec3 nTs = normalize(n0 * w.r + n1 * w.g + n2 * w.b + n3 * w.a);

  vec3 T = (abs(geomN.y) + abs(geomN.x) > 1e-4)
    ? normalize(vec3(geomN.y, -geomN.x, 0.0))
    : vec3(1.0, 0.0, 0.0);
  vec3 B = normalize(cross(T, geomN));
  vec3 finalN = normalize(T * nTs.x + B * nTs.y + geomN * nTs.z);

  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 hdr = evalTerrainLighting(albedoLin, finalN, roughness, vWorldPos, L, V);
  vec3 outSrgb = tonemapAndSrgb(hdr);

  if (uDebugLattice > 0.5) {
    float minBary = min(cell.rawW.x, min(cell.rawW.y, cell.rawW.z));
    float edgeLine = 1.0 - smoothstep(0.015, 0.045, minBary);
    vec3 cellTint = cell.w.x * vec3(0.95, 0.28, 0.22)
                  + cell.w.y * vec3(0.20, 0.88, 0.42)
                  + cell.w.z * vec3(0.22, 0.58, 0.98);
    outSrgb = mix(mix(outSrgb, cellTint, 0.35), vec3(1.0, 0.95, 0.25), edgeLine * 0.85);
  }

  fragColor = vec4(outSrgb, 1.0);
}
