#version 300 es
// ============================================================================
// TA Gallery — Terrain Standard Surface Vertex Shader
// Shared explicit contract for displaced heightfield terrains.
// ============================================================================
precision highp float;

in vec3 position;
in vec3 normal;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vTerrainUv;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vTerrainUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
