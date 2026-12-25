#version 300 es
precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

out vec2 vUv;
out float vViewZ;
out vec3 vWorldPos;
out vec3 vWorldNorm;

void main() {
  vec4 wPos = modelMatrix * vec4(position, 1.0);
  vec4 vPos = viewMatrix * wPos;
  vUv = uv;
  vViewZ = -vPos.z;
  vWorldPos = wPos.xyz;
  vWorldNorm = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * vPos;
}
