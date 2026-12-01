#version 300 es
// ============================================================================
// TA Gallery — Stylized Tree Canopy Vertex Shader
// Features:
//   - Spherical Canopy Normal Transfer (`aCanopyCenter`) for Ghibli/BotW volumetric lobes
//   - Camera-facing Billboard Fluff expansion (`aCardCorner`) eliminating paper-thin edge cards
//   - 3-Tier Hierarchical Vertex Wind (Trunk bend + Branch sway + Leaf flutter)
// ============================================================================
precision highp float;

in vec3 position;
in vec3 normal;
in vec2 uv;
in vec3 aCanopyCenter; // Local volumetric lobe center for spherical normal transfer
in float aLeafPhase;   // Per-card deterministic phase [0..2*PI]
in vec2 aCardCorner;   // Local card corner offset (-halfS..+halfS) for billboard fluff

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uWindStrength;   // Default 0.65
uniform float uBillboardFluff; // Default 0.65 (0 = rigid 3D tumble cards, 1 = camera-aligned fluff)
uniform float uTreePhase;      // Per-tree wind phase offset

out vec3 vWorldPos;
out vec3 vCardNormal;
out vec3 vTransferredNormal;
out vec2 vUv;
out float vCrownAo;
out float vLeafTone;

void main() {
  // Recover card anchor center in local space before optional camera-facing billboard fluff
  vec3 cardWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 lobeWorldCenter = (modelMatrix * vec4(aCanopyCenter, 1.0)).xyz;

  // Camera right & up axes extracted directly from viewMatrix (rows 0 & 1 of viewMatrix!)
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

  // Subtle camera-aligned fluff puff expansion keeps canopy lush from every orbit angle
  vec3 fluffOffset = (camRight * aCardCorner.x + camUp * aCardCorner.y) * 0.42 * uBillboardFluff;
  vec3 wp = cardWorldPos + fluffOffset;

  // --- 3-Tier Hierarchical Vertex Wind (Matches Trunk Tier 1 Bend!) ---
  float h = max(position.y, 0.0);
  float trunkMask = clamp(h / 5.5, 0.0, 1.2);
  // Tier 1: Whole-tree trunk sway
  float trunkWave = sin(uTime * 1.35 + uTreePhase) * 0.24 * trunkMask * trunkMask;
  // Tier 2: Branch / lobe medium sway
  float branchX = sin(uTime * 2.4 + aLeafPhase + uTreePhase) * 0.085;
  float branchZ = cos(uTime * 2.1 + aLeafPhase * 1.3) * 0.075;
  // Tier 3: Leaf-edge high-frequency flutter
  float edgeMask = length(uv - 0.5) * 2.0;
  float flutter = sin(uTime * 5.8 + aLeafPhase * 3.1 + position.x * 2.5) * 0.045 * edgeMask;

  wp += vec3(trunkWave + branchX + flutter, flutter * 0.6, trunkWave * 0.62 + branchZ) * uWindStrength;

  // Compute BOTH raw card normal AND spherical transferred canopy normal
  vec3 rawN = normalize(mat3(modelMatrix) * normal);
  vec3 radial = wp - lobeWorldCenter;
  float rLen = length(radial);
  vec3 sphN = (rLen > 1e-4) ? (radial / rLen) : vec3(0.0, 1.0, 0.0);

  // Inner-crown radial ambient occlusion (deeper interior leaves sit in rich cool shadow)
  float radialAo = smoothstep(0.42, 1.85, length(position - aCanopyCenter));
  float heightAo = smoothstep(2.1, 5.4, position.y);

  vWorldPos = wp;
  vCardNormal = rawN;
  vTransferredNormal = sphN;
  vUv = uv;
  vCrownAo = mix(0.45, 1.08, clamp(radialAo * 0.65 + heightAo * 0.45, 0.0, 1.0));
  vLeafTone = fract(aLeafPhase * 0.31831);

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
