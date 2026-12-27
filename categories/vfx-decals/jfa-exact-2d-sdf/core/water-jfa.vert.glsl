precision highp float;
precision highp int;

in vec3 position;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

out vec3 vWorldPos;
out vec2 vGridUv;

uniform float uWorldHalfExtent;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  // Match Orthographic top-down camera (looking down -Y with up = -Z):
  // x in [-half, +half] -> u in [0, 1]; z in [+half, -half] -> v in [0, 1]
  vGridUv = vec2(
    wp.x / (2.0 * uWorldHalfExtent) + 0.5,
    -wp.z / (2.0 * uWorldHalfExtent) + 0.5
  );
  gl_Position = projectionMatrix * viewMatrix * wp;
}
