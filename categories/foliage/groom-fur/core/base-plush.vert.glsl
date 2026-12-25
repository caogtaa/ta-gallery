#version 300 es
precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in vec4 aColorMask;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec4 vColorMask;
out float vViewZ;

void main() {
  vec4 wPos = modelMatrix * vec4(position, 1.0);
  vec4 vPos = viewMatrix * wPos;
  vWorldPos = wPos.xyz;
  vWorldNorm = normalize(mat3(modelMatrix) * normal);
  vColorMask = aColorMask;
  vViewZ = -vPos.z;
  gl_Position = projectionMatrix * vPos;
}
