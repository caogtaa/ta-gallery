#version 300 es
// ============================================================================
// TA Gallery — Slope-Adaptive Triplanar & IQ Biplanar Cliff Terrain
//
// Modes:
//   0 = Slope-Adaptive Hybrid Triplanar (Mobile Best Practice: 1x XZ on flat, 3x on steep cliffs)
//   1 = Full 3-Axis Triplanar (Reference 3x everywhere on rock layer)
//   2 = Inigo Quilez Biplanar Mapping (2-axis top-2 selection with textureGrad, -33% cliff taps)
// ============================================================================
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vTerrainUv;

uniform sampler2D uSplatMap;
uniform sampler2D uAlbedo0;
uniform sampler2D uAlbedo1;
uniform sampler2D uAlbedo2; // Stratified cliff rock layer (Triplanar / Biplanar target)
uniform sampler2D uAlbedo3;
uniform sampler2D uNormal0;
uniform sampler2D uNormal1;
uniform sampler2D uNormal2;
uniform sampler2D uNormal3;

uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform int uProjMode;            // 0 = Slope-Adaptive, 1 = Full Triplanar, 2 = IQ Biplanar
uniform float uUvScale;           // Default 0.24
uniform float uTriplanarSharpness;// Default 5.0
uniform float uCliffThreshold;    // Default 0.78 (N.y threshold for Slope-Adaptive mode)
uniform float uBlendDepth;        // Default 0.11
uniform float uNormalStrength;    // Default 1.15
uniform float uDebugAxes;         // 1.0 = RGB projection axis weights (R=X, G=Y, B=Z)

out vec4 fragColor;

vec3 unpackNormalTS(vec3 enc, float strength) {
  vec3 n = enc * 2.0 - 1.0;
  n.xy *= strength;
  return normalize(n);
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

// Sign-correct Whiteout Triplanar Normal on each axis plane:
//   X-plane (uv = p.zy, +u=+Z, +v=+Y)
//   Y-plane (uv = p.xz, +u=+X, +v=+Z)
//   Z-plane (uv = p.xy, +u=+X, +v=+Y)
vec3 whiteoutAxisNormal(int axis, vec3 tN, vec3 geomN) {
  if (axis == 0) return vec3(tN.z * geomN.x, tN.y + geomN.y, tN.x + geomN.z);
  if (axis == 1) return vec3(tN.x + geomN.x, tN.z * geomN.y, tN.y + geomN.z);
  return vec3(tN.x + geomN.x, tN.y + geomN.y, tN.z * geomN.z);
}

void sampleRockTriplanar(
  vec3 pScaled,
  vec3 dpdx,
  vec3 dpdy,
  vec3 geomN,
  float normStr,
  out vec4 outAh,
  out vec3 outWorldN,
  out float outRough,
  out vec3 outAxisVis
) {
  vec3 aN = abs(geomN);

  if (uProjMode == 2) {
    // --- Mode 2: Inigo Quilez Biplanar Mapping (ONLY 2 texture axes, -33% fetches!) ---
    // Determine major (ma) and median (me) axes by magnitude of |N|
    int ma = (aN.x > aN.y && aN.x > aN.z) ? 0 : ((aN.y > aN.z) ? 1 : 2);
    int mi = (aN.x < aN.y && aN.x < aN.z) ? 0 : ((aN.y < aN.z) ? 1 : 2);
    int me = 3 - ma - mi;

    vec2 uvMa = (ma == 0) ? pScaled.zy : ((ma == 1) ? pScaled.xz : pScaled.xy);
    vec2 dxMa = (ma == 0) ? dpdx.zy    : ((ma == 1) ? dpdx.xz    : dpdx.xy);
    vec2 dyMa = (ma == 0) ? dpdy.zy    : ((ma == 1) ? dpdy.xz    : dpdy.xy);

    vec2 uvMe = (me == 0) ? pScaled.zy : ((me == 1) ? pScaled.xz : pScaled.xy);
    vec2 dxMe = (me == 0) ? dpdx.zy    : ((me == 1) ? dpdx.xz    : dpdx.xy);
    vec2 dyMe = (me == 0) ? dpdy.zy    : ((me == 1) ? dpdy.xz    : dpdy.xy);

    float nMa = (ma == 0) ? aN.x : ((ma == 1) ? aN.y : aN.z);
    float nMe = (me == 0) ? aN.x : ((me == 1) ? aN.y : aN.z);

    // 1/sqrt(3) threshold guarantees weight of median axis reaches 0 before swapping with minor axis
    vec2 bw = clamp((vec2(nMa, nMe) - vec2(0.5773)) / (1.0 - 0.5773), 0.0, 1.0);
    bw = pow(bw, vec2(max(uTriplanarSharpness * 0.75, 1.0)));
    float wSum = bw.x + bw.y;
    bw = (wSum > 1e-4) ? (bw / wSum) : vec2(1.0, 0.0);

    vec4 ahMa = textureGrad(uAlbedo2, uvMa, dxMa, dyMa);
    vec4 nrMa = textureGrad(uNormal2, uvMa, dxMa, dyMa);
    vec4 ahMe = textureGrad(uAlbedo2, uvMe, dxMe, dyMe);
    vec4 nrMe = textureGrad(uNormal2, uvMe, dxMe, dyMe);

    outAh = ahMa * bw.x + ahMe * bw.y;
    outRough = nrMa.a * bw.x + nrMe.a * bw.y;

    vec3 wNMa = whiteoutAxisNormal(ma, unpackNormalTS(nrMa.rgb, normStr), geomN);
    vec3 wNMe = whiteoutAxisNormal(me, unpackNormalTS(nrMe.rgb, normStr), geomN);
    outWorldN = normalize(wNMa * bw.x + wNMe * bw.y);

    vec3 cMa = (ma == 0) ? vec3(1.0, 0.22, 0.22) : ((ma == 1) ? vec3(0.20, 0.90, 0.35) : vec3(0.22, 0.52, 1.0));
    vec3 cMe = (me == 0) ? vec3(1.0, 0.22, 0.22) : ((me == 1) ? vec3(0.20, 0.90, 0.35) : vec3(0.22, 0.52, 1.0));
    outAxisVis = cMa * bw.x + cMe * bw.y;
    return;
  }

  // --- Mode 0 (Slope-Adaptive Mobile) vs Mode 1 (Full 3-Axis Triplanar) ---
  bool flatFastPath = (uProjMode == 0) && (geomN.y > uCliffThreshold);
  if (flatFastPath) {
    outAh = textureGrad(uAlbedo2, pScaled.xz, dpdx.xz, dpdy.xz);
    vec4 nrY = textureGrad(uNormal2, pScaled.xz, dpdx.xz, dpdy.xz);
    outRough = nrY.a;
    outWorldN = normalize(whiteoutAxisNormal(1, unpackNormalTS(nrY.rgb, normStr), geomN));
    outAxisVis = vec3(0.16, 0.84, 0.32); // Pure green = cheap 1x XZ planar fast-path!
    return;
  }

  vec3 triW = pow(max(aN, vec3(1e-4)), vec3(uTriplanarSharpness));
  // In Mode 0, smoothly ramp out side weights right at uCliffThreshold for zero pop
  if (uProjMode == 0) {
    float sideFade = smoothstep(uCliffThreshold, max(uCliffThreshold - 0.14, 0.2), geomN.y);
    triW.xz *= sideFade;
  }
  triW /= max(triW.x + triW.y + triW.z, 1e-4);

  vec4 ahX = textureGrad(uAlbedo2, pScaled.zy, dpdx.zy, dpdy.zy);
  vec4 ahY = textureGrad(uAlbedo2, pScaled.xz, dpdx.xz, dpdy.xz);
  vec4 ahZ = textureGrad(uAlbedo2, pScaled.xy, dpdx.xy, dpdy.xy);

  vec4 nrX = textureGrad(uNormal2, pScaled.zy, dpdx.zy, dpdy.zy);
  vec4 nrY = textureGrad(uNormal2, pScaled.xz, dpdx.xz, dpdy.xz);
  vec4 nrZ = textureGrad(uNormal2, pScaled.xy, dpdx.xy, dpdy.xy);

  outAh = ahX * triW.x + ahY * triW.y + ahZ * triW.z;
  outRough = nrX.a * triW.x + nrY.a * triW.y + nrZ.a * triW.z;

  vec3 nX = whiteoutAxisNormal(0, unpackNormalTS(nrX.rgb, normStr), geomN);
  vec3 nY = whiteoutAxisNormal(1, unpackNormalTS(nrY.rgb, normStr), geomN);
  vec3 nZ = whiteoutAxisNormal(2, unpackNormalTS(nrZ.rgb, normStr), geomN);
  outWorldN = normalize(nX * triW.x + nY * triW.y + nZ * triW.z);

  outAxisVis = triW.x * vec3(1.0, 0.22, 0.22)
             + triW.y * vec3(0.16, 0.84, 0.32)
             + triW.z * vec3(0.22, 0.52, 1.0);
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

  // Compute world-space UV derivatives OUTSIDE any slope/axis branch so textureGrad has zero mip seams!
  vec3 pScaled = vWorldPos * uUvScale;
  vec3 dpdx = dFdx(pScaled);
  vec3 dpdy = dFdy(pScaled);

  vec4 ah0 = textureGrad(uAlbedo0, pScaled.xz, dpdx.xz, dpdy.xz);
  vec4 ah1 = textureGrad(uAlbedo1, pScaled.xz, dpdx.xz, dpdy.xz);
  vec4 ah3 = textureGrad(uAlbedo3, pScaled.xz, dpdx.xz, dpdy.xz);

  vec4 nr0 = textureGrad(uNormal0, pScaled.xz, dpdx.xz, dpdy.xz);
  vec4 nr1 = textureGrad(uNormal1, pScaled.xz, dpdx.xz, dpdy.xz);
  vec4 nr3 = textureGrad(uNormal3, pScaled.xz, dpdx.xz, dpdy.xz);

  // Triplanar / Biplanar projection for Cliff Rock Layer (Layer 2)
  vec4 ah2;
  vec3 rockWorldN;
  float rockRough;
  vec3 axisVis;
  sampleRockTriplanar(pScaled, dpdx, dpdy, geomN, uNormalStrength, ah2, rockWorldN, rockRough, axisVis);

  if (uDebugAxes > 0.5) {
    fragColor = vec4(axisVis, 1.0);
    return;
  }

  vec4 heights = vec4(ah0.a, ah1.a, ah2.a, ah3.a);
  vec4 w = computeHeightBlendWeights(linW, heights, uBlendDepth);

  vec3 albedoSrgb = ah0.rgb * w.r + ah1.rgb * w.g + ah2.rgb * w.b + ah3.rgb * w.a;
  vec3 albedoLin = pow(max(albedoSrgb, vec3(1e-4)), vec3(2.2));
  float roughness = nr0.a * w.r + nr1.a * w.g + rockRough * w.b + nr3.a * w.a;

  // World-space Whiteout normal for planar layers 0, 1, 3 + Triplanar rockWorldN for layer 2
  vec3 n0 = whiteoutAxisNormal(1, unpackNormalTS(nr0.rgb, uNormalStrength), geomN);
  vec3 n1 = whiteoutAxisNormal(1, unpackNormalTS(nr1.rgb, uNormalStrength), geomN);
  vec3 n3 = whiteoutAxisNormal(1, unpackNormalTS(nr3.rgb, uNormalStrength), geomN);
  vec3 finalN = normalize(n0 * w.r + n1 * w.g + rockWorldN * w.b + n3 * w.a);

  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 hdr = evalTerrainLighting(albedoLin, finalN, roughness, vWorldPos, L, V);

  fragColor = vec4(tonemapAndSrgb(hdr), 1.0);
}
