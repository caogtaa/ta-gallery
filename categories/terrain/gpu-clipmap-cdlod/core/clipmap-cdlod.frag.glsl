#version 300 es
// ============================================================================
// TA Gallery — GPU CDLOD / Geometry Clipmap Fragment Shader
// Fetches high-resolution macro normal from uHeightNormalMap so LOD transitions
// remain visually invisible even on coarse distant rings, plus anti-aliased grid overlay.
// ============================================================================
precision highp float;

in vec3 vWorldPos;
in vec2 vTerrainUv;
in vec2 vMorphedGrid;
in float vLodLevel;
in float vMorphFactor;

uniform sampler2D uHeightNormalMap;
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
uniform vec3 uFocusPos;
uniform float uUvScale;      // Default 0.24
uniform float uShowGridWire; // 1.0 = overlay crisp fwidth quad wireframe
uniform int uVizMode;        // 0 = Lit PBR, 1 = LOD Ring Heatmap, 2 = Morph Factor, 3 = Macro Normal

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

vec3 lodPalette(float lod) {
  int l = int(clamp(round(lod), 0.0, 4.0));
  if (l == 0) return vec3(0.08, 0.85, 0.96); // LOD 0 (Finest): Cyan
  if (l == 1) return vec3(0.16, 0.86, 0.45); // LOD 1: Emerald
  if (l == 2) return vec3(0.98, 0.72, 0.14); // LOD 2: Amber
  if (l == 3) return vec3(0.95, 0.30, 0.42); // LOD 3: Rose
  return vec3(0.62, 0.42, 0.96);             // LOD 4 (Coarsest): Violet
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
  // Fetch high-res continuous world normal from heightfield texture (decouples shading from mesh LOD!)
  vec3 rawMacro = texture(uHeightNormalMap, vTerrainUv).gba * 2.0 - 1.0;
  float macroLen2 = dot(rawMacro, rawMacro);
  vec3 macroN = (macroLen2 > 1e-5) ? (rawMacro * inversesqrt(macroLen2)) : vec3(0.0, 1.0, 0.0);

  vec4 splat = texture(uSplatMap, vTerrainUv);
  float splatSum = splat.r + splat.g + splat.b + splat.a;
  vec4 linW = (splatSum > 1e-4) ? (splat / splatSum) : vec4(1.0, 0.0, 0.0, 0.0);

  vec2 tileUv = vWorldPos.xz * uUvScale;
  vec4 ah0 = texture(uAlbedo0, tileUv);
  vec4 ah1 = texture(uAlbedo1, tileUv);
  vec4 ah2 = texture(uAlbedo2, tileUv);
  vec4 ah3 = texture(uAlbedo3, tileUv);
  vec4 nr0 = texture(uNormal0, tileUv);
  vec4 nr1 = texture(uNormal1, tileUv);
  vec4 nr2 = texture(uNormal2, tileUv);
  vec4 nr3 = texture(uNormal3, tileUv);

  // Relax height-blend depth gently at far distance to prevent subpixel seam aliasing
  float camDist = length(uCameraPos - vWorldPos);
  float effDepth = mix(0.12, 0.24, smoothstep(14.0, 42.0, camDist));
  vec4 w = computeHeightBlendWeights(linW, vec4(ah0.a, ah1.a, ah2.a, ah3.a), effDepth);

  // Linearize per-layer sRGB albedos before weighted blending
  vec3 albedoLin = pow(max(ah0.rgb, vec3(1e-4)), vec3(2.2)) * w.r
                 + pow(max(ah1.rgb, vec3(1e-4)), vec3(2.2)) * w.g
                 + pow(max(ah2.rgb, vec3(1e-4)), vec3(2.2)) * w.b
                 + pow(max(ah3.rgb, vec3(1e-4)), vec3(2.2)) * w.a;
  float roughness = nr0.a * w.r + nr1.a * w.g + nr2.a * w.b + nr3.a * w.a;

  vec3 nAccum = unpackNormalTS(nr0.rgb, 1.0) * w.r
              + unpackNormalTS(nr1.rgb, 1.0) * w.g
              + unpackNormalTS(nr2.rgb, 1.0) * w.b
              + unpackNormalTS(nr3.rgb, 1.0) * w.a;
  float nLen2 = dot(nAccum, nAccum);
  vec3 nTs = (nLen2 > 1e-5) ? (nAccum * inversesqrt(nLen2)) : vec3(0.0, 0.0, 1.0);
  vec3 T = (abs(macroN.y) + abs(macroN.x) > 1e-4)
    ? normalize(vec3(macroN.y, -macroN.x, 0.0))
    : vec3(1.0, 0.0, 0.0);
  vec3 B = normalize(cross(T, macroN));
  vec3 finalN = normalize(T * nTs.x + B * nTs.y + macroN * nTs.z);

  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 litSrgb = tonemapAndSrgb(evalTerrainLighting(albedoLin, finalN, roughness, vWorldPos, L, V));

  vec3 outCol = litSrgb;
  if (uVizMode == 1) {
    // LOD Ring Color Heatmap tinted over subtle lit relief
    vec3 ringCol = lodPalette(vLodLevel);
    float ndotl = 0.45 + 0.55 * max(dot(macroN, L), 0.0);
    outCol = mix(litSrgb * 0.5, ringCol * ndotl, 0.68);
  } else if (uVizMode == 2) {
    // CDLOD Continuous Morph Weight Heatmap (0 = Deep Indigo Static, 1 = Bright Gold Fully Morphed)
    vec3 morphCol = mix(vec3(0.08, 0.18, 0.42), vec3(1.0, 0.82, 0.14), vMorphFactor);
    float ndotl = 0.45 + 0.55 * max(dot(macroN, L), 0.0);
    outCol = morphCol * ndotl;
  } else if (uVizMode == 3) {
    outCol = macroN * 0.5 + 0.5;
  }

  // Crisp anti-aliased quad wireframe driven by morphed grid coordinates (visually proves smooth vertex sliding!)
  if (uShowGridWire > 0.5) {
    vec2 g = abs(fract(vMorphedGrid - 0.5) - 0.5) / max(fwidth(vMorphedGrid), vec2(1e-4));
    float line = 1.0 - min(min(g.x, g.y), 1.0);
    vec3 wireCol = (uVizMode == 0) ? mix(vec3(0.95), lodPalette(vLodLevel), 0.55) : vec3(0.06, 0.09, 0.14);
    outCol = mix(outCol, wireCol, line * (uVizMode == 0 ? 0.52 : 0.65));
  }

  // Subtle cyan beacon ring around LOD focus probe when roaming
  float focusRingDist = abs(length(vWorldPos.xz - uFocusPos.xz) - 1.35);
  float ringGlow = 1.0 - smoothstep(0.08, 0.28, focusRingDist);
  if (uVizMode == 1 || uVizMode == 2 || uShowGridWire > 0.5) {
    outCol = mix(outCol, vec3(0.2, 0.96, 1.0), ringGlow * 0.75);
  }

  fragColor = vec4(outCol, 1.0);
}
