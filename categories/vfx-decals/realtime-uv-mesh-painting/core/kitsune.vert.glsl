precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in vec2 uv;
in float aIsland;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;

out vec3 vWorldPos;
out vec3 vLocalPos;
out vec3 vWorldNormal;
out vec3 vLocalNormal;
out vec2 vUv;
out float vIsland;

void main() {
  vLocalPos = position;
  vLocalNormal = normalize(normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  vIsland = aIsland;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
