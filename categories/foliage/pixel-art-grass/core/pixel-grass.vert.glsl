#version 300 es
precision highp float;
precision highp int;

// Per-vertex quad corner: x in [-0.5, 0.5], y in [0.0, 1.0] (pivot at bottom-center root!)
in vec2 aQuadCorner;

// Per-instance static terrain-baked data (t3ssel8r Pixel Art Grass V2: zero GrabPass popping!)
in vec4 aInstancePosVariant;  // (worldX, worldY, worldZ, variantIndex [0..3])
in vec4 aInstanceNormalScale; // (terrainNx, terrainNy, terrainNz, pixelScaleMul)

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec2 uLowResSize;    // Low-res RT size in pixels (e.g. 320x180)
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uTime;
uniform float uWindStrength;
uniform int uAnchorSnap;     // 1 = t3ssel8r 1:1 low-res pixel anchor snap, 0 = raw un-snapped 3D billboard
uniform int uQuantizeWind;   // 1 = quantized pixel-step sway, 0 = continuous float sway
uniform int uIsOrtho;

out vec2 vSpriteUv;
out vec3 vTerrainNormal;
out vec3 vWorldRoot;
out float vVariant;
out float vHeightT;
out float vWindGust;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 43.21);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec3 rootWorld = aInstancePosVariant.xyz;
  float variant = floor(aInstancePosVariant.w);
  float scaleMul = aInstanceNormalScale.w;

  // Rolling gust wave sampled at STATIC world root (consistent with terrain shading!)
  float tWind = (uQuantizeWind == 1) ? floor(uTime * 8.0) / 8.0 : uTime;
  float gustField = vnoise(rootWorld.xz * 0.11 + vec2(-tWind * 0.55, -tWind * 0.28));
  float gust = smoothstep(0.45, 0.88, gustField) * uWindStrength;
  float microSway = sin(tWind * 3.2 + rootWorld.x * 0.8 + rootWorld.z * 0.65) * 0.35 * uWindStrength;

  // Map 4-variant horizontal pixel-art sprite strip (each cell = 8x8 crisp texels -> 32x8 atlas)
  float flipX = (hash21(rootWorld.xz * 13.7) > 0.5) ? 1.0 : 0.0;
  float localU = mix(aQuadCorner.x + 0.5, 0.5 - aQuadCorner.x, flipX);
  vSpriteUv = vec2((variant + localU) * 0.25, aQuadCorner.y);
  vTerrainNormal = normalize(aInstanceNormalScale.xyz);
  vWorldRoot = rootWorld;
  vVariant = variant;
  vHeightT = aQuadCorner.y;
  vWindGust = gust;

  if (uAnchorSnap == 1) {
    // ================= t3ssel8r V2 ROTATION-STABLE 1:1 PIXEL-LOCKED BILLBOARD =================
    // Project root anchor to clip/NDC space and snap strictly to low-res RT pixel centers!
    vec4 clipCenter = projectionMatrix * viewMatrix * vec4(rootWorld, 1.0);
    vec2 ndcCenter = clipCenter.xy / max(abs(clipCenter.w), 1e-5);
    vec2 halfRes = uLowResSize * 0.5;
    ndcCenter = floor(ndcCenter * halfRes + 0.5) / halfRes;

    // Exact integer low-res pixel dimensions matching the 8x8 sprite cell (1 sprite texel == 1 RT pixel -> ZERO mixels!)
    float basePx = (uIsOrtho == 1)
      ? 8.0 * clamp(floor(scaleMul + 0.5), 1.0, 2.0)
      : clamp(floor(8.0 * 14.0 / max(clipCenter.w, 4.0) + 0.5), 4.0, 12.0);

    // Quantized integer-pixel tip shear under wind (retro stop-motion pixel feel)
    float tipSwayPx = (gust * 2.2 + microSway) * aQuadCorner.y;
    if (uQuantizeWind == 1) {
      tipSwayPx = floor(tipSwayPx + 0.5);
    }

    vec2 pxOffset = vec2(aQuadCorner.x * basePx + tipSwayPx, aQuadCorner.y * basePx);
    vec2 finalNdc = ndcCenter + pxOffset / halfRes;
    gl_Position = vec4(finalNdc * clipCenter.w, clipCenter.z, clipCenter.w);
  } else {
    // ================= NAIVE UN-SNAPPED 3D BILLBOARD BASELINE (EXPOSES ROTATION BOILING!) =================
    float worldSize = 0.78 * scaleMul;
    float swayWorld = (gust * 0.26 + microSway * 0.10) * aQuadCorner.y;
    vec3 wp = rootWorld
      + uCamRight * (aQuadCorner.x * worldSize + swayWorld)
      + uCamUp    * (aQuadCorner.y * worldSize);
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
}
