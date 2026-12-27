precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in vec3 aTangent;
in vec2 uv;
in float aPart;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

out vec3 vWorldPos;
out vec3 vLocalPos;
out vec3 vWorldNormal;
out vec3 vWorldTangent;
out vec2 vUv;
out float vPart;

void main() {
  vLocalPos = position;
  vUv = uv;
  vPart = aPart;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  mat3 nMat = mat3(modelMatrix);
  vWorldNormal = normalize(nMat * normal);
  vWorldTangent = normalize(nMat * aTangent);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
