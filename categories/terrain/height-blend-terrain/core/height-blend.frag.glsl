#version 300 es
// ============================================================================
// TA Gallery — Height-Based 4-Layer Splatmap Terrain (Zero Extra Texture Taps!)
//
// Features:
//   - Packs per-layer height in Albedo.a (zero extra samplers / zero extra BW)
//   - C1-continuous zero-weight leak-proof height competition (Mishkina / HDRP)
//   - Distance-relaxed blendDepth to eliminate far-field subpixel seam shimmer
//   - Zero-tap procedural macro color variation & height-driven crevice micro-AO
// ============================================================================
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vTerrainUv;

uniform sampler2D uSplatMap;
uniform sampler2D uAlbedo0; // RGB = Albedo, A = Height [0..1]
uniform sampler2D uAlbedo1;
uniform sampler2D uAlbedo2;
uniform sampler2D uAlbedo3;
uniform sampler2D uNormal0; // RGB = Tangent Normal, A = Roughness
uniform sampler2D uNormal1;
uniform sampler2D uNormal2;
uniform sampler2D uNormal3;

uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform float uUvScale;           // Default 0.24
uniform float uBlendDepth;        // Default 0.11 (0.02 = razor crevices .. 0.50 = linear)
uniform float uEnableHeightBlend; // 1.0 = ON, 0.0 = OFF (Linear fallback)
uniform float uMacroVariation;    // Default 0.35
uniform float uCreviceAo;         // Default 0.35
uniform float uNormalStrength;    // Default 1.1
uniform int uDebugMode;           // 0 = Lit, 1 = Blended Heightmap, 2 = Height-Weighted Splat Winner

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec4 computeHeightBlendWeights(vec4 splatW, vec4 heights, float depth) {
  // Smooth zero-weight gating guarantees layers with w == 0 NEVER leak through!
  vec4 gatedH = heights * smoothstep(vec4(0.0), vec4(0.12), splatW);
  vec4 score = splatW + gatedH;

  float maxScore = max(max(score.r, score.g), max(score.b, score.a));
  float cutoff = maxScore - max(depth, 0.015);

  vec4 b = max(score - vec4(cutoff), vec4(0.0)) * step(vec4(0.001), splatW);
  float sum = b.r + b.g + b.b + b.a;
  return sum > 1e-4 ? (b / sum) : splatW;
}

vec3 unpackNormalTS(vec3 enc, float strength) {
  vec3 n = enc * 2.0 - 1.0;
  n.xy *= strength;
  return normalize(n);
}

vec3 evalTerrainLighting(vec3 albedoLin, vec3 N, float roughness, float microAo, vec3 worldPos, vec3 L, vec3 V) {
  vec3 H = normalize(L + V);
  float ndotl = max(dot(N, L), 0.0);
  float ndoth = max(dot(N, H), 0.0);
  float ndotv = max(dot(N, V), 0.0);

  float alpha = max(roughness * roughness, 0.08);
  float a2 = alpha * alpha;
  float d = ndoth * ndoth * (a2 - 1.0) + 1.0;
  float specD = a2 / max(3.14159265 * d * d, 1e-4);
  float F = 0.04 + 0.96 * pow(1.0 - ndotv, 5.0);
  vec3 spec = vec3(F * min(specD * 0.22, 3.0) * ndotl) * vec3(1.15, 1.05, 0.92) * microAo;

  vec3 sunColor = vec3(2.05, 1.88, 1.58) * ndotl;
  vec3 hemi = mix(vec3(0.11, 0.12, 0.14), vec3(0.32, 0.45, 0.68), N.y * 0.5 + 0.5) * microAo;
  vec3 backFill = vec3(0.12, 0.17, 0.24) * max(dot(N, normalize(vec3(-L.x, 0.35, -L.z))), 0.0) * microAo;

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

  // Same 9 texture taps as Linear Splatmap — height lives inside Albedo.a!
  vec4 ah0 = texture(uAlbedo0, tileUv);
  vec4 ah1 = texture(uAlbedo1, tileUv);
  vec4 ah2 = texture(uAlbedo2, tileUv);
  vec4 ah3 = texture(uAlbedo3, tileUv);

  vec4 nr0 = texture(uNormal0, tileUv);
  vec4 nr1 = texture(uNormal1, tileUv);
  vec4 nr2 = texture(uNormal2, tileUv);
  vec4 nr3 = texture(uNormal3, tileUv);

  vec4 heights = vec4(ah0.a, ah1.a, ah2.a, ah3.a);

  // Relax blendDepth gently at long distance to prevent subpixel seam aliasing
  float camDist = length(uCameraPos - vWorldPos);
  float distRelax = smoothstep(14.0, 42.0, camDist);
  float effDepth = mix(uBlendDepth, max(uBlendDepth, 0.24), distRelax);

  vec4 w = (uEnableHeightBlend > 0.5)
    ? computeHeightBlendWeights(linW, heights, effDepth)
    : linW;

  float blendedH = dot(heights, w);

  if (uDebugMode == 1) {
    fragColor = vec4(vec3(blendedH), 1.0);
    return;
  }

  if (uDebugMode == 2) {
    vec3 vis = w.r * vec3(0.18, 0.75, 0.26)
             + w.g * vec3(0.86, 0.56, 0.22)
             + w.b * vec3(0.45, 0.48, 0.58)
             + w.a * vec3(0.92, 0.96, 1.00);
    fragColor = vec4(vis, 1.0);
    return;
  }

  vec3 albedoSrgb = ah0.rgb * w.r + ah1.rgb * w.g + ah2.rgb * w.b + ah3.rgb * w.a;

  // Low-frequency procedural macro variation breaks flat albedo uniformity at zero texture cost
  float macroA = valueNoise(vWorldPos.xz * 0.085);
  float macroB = valueNoise(vWorldPos.xz * 0.21 + 13.7);
  float macroMod = mix(0.78, 1.22, macroA * 0.65 + macroB * 0.35);
  albedoSrgb *= mix(1.0, macroMod, uMacroVariation);

  vec3 albedoLin = pow(max(albedoSrgb, vec3(1e-4)), vec3(2.2));
  float roughness = nr0.a * w.r + nr1.a * w.g + nr2.a * w.b + nr3.a * w.a;

  // Subtle height-driven crevice micro-AO makes stone mortar & rock fissures pop
  float microAo = mix(1.0, mix(0.62, 1.04, smoothstep(0.08, 0.72, blendedH)), uCreviceAo);

  float normFade = mix(uNormalStrength, uNormalStrength * 0.65, distRelax);
  vec3 nTs = unpackNormalTS(nr0.rgb, normFade) * w.r
           + unpackNormalTS(nr1.rgb, normFade) * w.g
           + unpackNormalTS(nr2.rgb, normFade) * w.b
           + unpackNormalTS(nr3.rgb, normFade) * w.a;
  nTs = normalize(nTs);

  vec3 T = (abs(geomN.y) + abs(geomN.x) > 1e-4)
    ? normalize(vec3(geomN.y, -geomN.x, 0.0))
    : vec3(1.0, 0.0, 0.0);
  vec3 B = normalize(cross(T, geomN));
  vec3 finalN = normalize(T * nTs.x + B * nTs.y + geomN * nTs.z);

  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 hdr = evalTerrainLighting(albedoLin, finalN, roughness, microAo, vWorldPos, L, V);

  fragColor = vec4(tonemapAndSrgb(hdr), 1.0);
}
