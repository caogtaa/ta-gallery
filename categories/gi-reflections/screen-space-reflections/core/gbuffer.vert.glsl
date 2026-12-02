#version 300 es
precision highp float;

in vec3 position;
in vec3 normal;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vViewNormal;
out vec2 vUv;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vec3 wn = normalize(mat3(modelMatrix) * normal);
  vWorldNormal = wn;
  vViewNormal = normalize(mat3(viewMatrix) * wn);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
