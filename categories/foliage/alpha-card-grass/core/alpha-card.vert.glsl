#version 300 es
// ============================================================================
// TA Gallery — Crossed Alpha-Test Grass Cards Vertex Shader (Legacy Baseline)
//
// Per-Vertex   : position (local card quad), normal, uv (v=0 root, v=1 tip)
// Per-Instance : aInstancePosYaw (worldX, worldY, worldZ, yawRad),
//                aInstanceScaleTint (scaleXZ, scaleY, windPhase, tintIdx)
// ============================================================================
precision highp float;

in vec3 position;
in vec3 normal;
in vec2 uv;
in vec4 aInstancePosYaw;
in vec4 aInstanceScaleTint;

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uWindStrength; // Default 0.55

out vec3 vWorldPos;
out vec3 vCardNormal;
out vec2 vUv;
out float vTint;

void main() {
  vec3 rootPos = aInstancePosYaw.xyz;
  float yaw = aInstancePosYaw.w;
  float sXZ = aInstanceScaleTint.x;
  float sY = aInstanceScaleTint.y;
  float phase = aInstanceScaleTint.z;

  float c = cos(yaw);
  float s = sin(yaw);
  mat2 rotY = mat2(c, -s, s, c);

  vec3 localP = vec3(position.x * sXZ, position.y * sY, position.z * sXZ);
  localP.xz = rotY * localP.xz;

  vec3 localN = normal;
  localN.xz = rotY * localN.xz;

  // Classic quadratic wind sway anchored cleanly at root (uv.y = 0)
  float swayMask = uv.y * uv.y;
  float gust = sin(rootPos.x * 0.32 + rootPos.z * 0.28 - uTime * 2.3 + phase);
  float flutter = sin(uTime * 4.5 + phase * 3.1) * 0.25;
  float sway = (gust + flutter) * uWindStrength * 0.34 * swayMask;

  vec3 wp = rootPos + localP + vec3(sway, -abs(sway) * 0.22, sway * 0.65);

  vWorldPos = wp;
  vCardNormal = normalize(localN);
  vUv = uv;
  vTint = aInstanceScaleTint.w;

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
