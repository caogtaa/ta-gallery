#version 300 es
precision highp float;

in vec3 position;
in vec2 uv;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
out vec2 vUv;

void main() {
  // Transform only the center, leaving the axes aligned to the camera.
  vec4 center = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  center.xy += position.xy;
  gl_Position = projectionMatrix * center;
  vUv = uv;
}
