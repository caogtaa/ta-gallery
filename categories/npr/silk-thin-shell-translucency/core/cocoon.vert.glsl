precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in vec2 uv;
in float aShellLayer; // 0.0 = inner bare thin shell, (0..1] = outer radial silk micro-fiber shell layer

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uFiberHeight;
uniform float uTime;

out vec3 vWorldPos;
out vec3 vLocalPos;
out vec3 vWorldNormal;
out vec2 vUv;
out float vLayer;

void main() {
  vUv = uv;
  vLayer = aShellLayer;
  vec3 nLocal = normalize(normal);
  // Subtle organic wind-flutter on outer wispy silk fiber shells
  vec3 p = position + nLocal * (aShellLayer * uFiberHeight);
  p.x += sin(uTime * 1.4 + position.y * 3.5 + aShellLayer * 4.0) * 0.008 * aShellLayer;
  vLocalPos = p;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * nLocal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
