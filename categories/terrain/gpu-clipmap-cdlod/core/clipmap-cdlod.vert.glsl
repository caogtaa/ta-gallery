#version 300 es
// ============================================================================
// TA Gallery — Instanced GPU CDLOD / Geometry Clipmap Vertex Shader
// Reference: Filip Strugar (2009) "Continuous Distance-Dependent LOD for Rendering Heightmaps"
//
// Mathematical Crack-Free Invariant (2D XZ Full-Split Quadtree):
//   (2 * uMorphStartRatio - 1) * uLodFactor >= sqrt(2)
//   With uMorphStartRatio = 0.86 and uLodFactor >= 2.0 -> 0.72 * 2.0 = 1.44 > 1.4142:
//   guarantees fine node A reaches morph == 1.0 WHILE coarse neighbor B stays strictly morph == 0.0!
// ============================================================================
precision highp float;

in vec2 aGridCoord; // Integer grid index (0..uGridSize) inside the shared M x M patch
in vec4 aNodeRect;  // Instanced: (originX, originZ, nodeSize, lodLevel)

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform sampler2D uHeightNormalMap;

uniform vec3 uFocusPos;      // LOD detail center (XZ 2D distance MUST match CPU quadtree!)
uniform float uGridSize;     // M (even integer, e.g. 16.0)
uniform float uTerrainSize;  // World extent (64.0 m)
uniform float uMaxHeight;    // Max elevation (16.0 m)
uniform float uHeightMapRes; // Heightmap texel resolution (256.0) for half-texel alignment
uniform float uMaxLodLevel;  // Coarsest root LOD index (4.0) — morph disabled on root
uniform float uLodFactor;    // Split distance multiplier (>= 2.0 with morphStartRatio = 0.86)
uniform float uEnableMorph;  // 1.0 = continuous geomorphing ON, 0.0 = raw hard LOD (exposes cracks/pop!)

out vec3 vWorldPos;
out vec2 vTerrainUv;
out vec2 vMorphedGrid;
out float vLodLevel;
out float vMorphFactor;

void main() {
  vec2 nodeOrigin = aNodeRect.xy;
  float nodeSize = aNodeRect.z;
  float lodLevel = aNodeRect.w;

  // 1. Snap integer grid coord to prevent float fmod(1.99999, 2.0) explosions under attribute compression
  vec2 gridInt = floor(aGridCoord + 0.5);
  vec2 baseXZ = nodeOrigin + (gridInt / uGridSize) * nodeSize;
  float dist2D = length(baseXZ - uFocusPos.xz);

  // 2. Crack-free CDLOD morph window: morphStartRatio = 0.86 guarantees coarse neighbor (size 2*S)
  //    remains strictly unmorphed (morph == 0) along any shared border where this node hits morph == 1!
  float morphEnd = 2.0 * nodeSize * uLodFactor;
  float morphStart = morphEnd * 0.86;
  float morph = clamp((dist2D - morphStart) / max(morphEnd - morphStart, 1e-4), 0.0, 1.0);
  // Disable morphing on coarsest root LOD (no coarser parent exists)
  morph *= (1.0 - step(uMaxLodLevel - 0.5, lodLevel)) * uEnableMorph;

  // 3. Slide odd vertices (parity = 1) smoothly onto adjacent even vertices (parity = 0)
  vec2 fracPart = fract(gridInt * 0.5) * 2.0;
  vec2 morphedGrid = gridInt - fracPart * morph;
  vec2 morphedXZ = nodeOrigin + (morphedGrid / uGridSize) * nodeSize;

  // 4. Sample heightfield AFTER morphing with half-texel-centered UV alignment
  vec2 normUv = clamp((morphedXZ + vec2(uTerrainSize * 0.5)) / uTerrainSize, vec2(0.0), vec2(1.0));
  vec2 terrainUv = (normUv * (uHeightMapRes - 1.0) + 0.5) / uHeightMapRes;
  float normH = textureLod(uHeightNormalMap, terrainUv, 0.0).r;
  float worldY = normH * uMaxHeight;

  vec3 wp = vec3(morphedXZ.x, worldY, morphedXZ.y);
  vWorldPos = wp;
  vTerrainUv = terrainUv;
  vMorphedGrid = morphedGrid;
  vLodLevel = lodLevel;
  vMorphFactor = morph;

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
