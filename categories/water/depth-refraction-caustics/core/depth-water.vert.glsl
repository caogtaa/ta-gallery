#version 300 es
precision highp float;

in vec3 position;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;

out vec3 vWorldPos;
out float vViewDepth;
out vec2 vUv;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // Gentle calm-cove surface undulation so refraction & caustics shimmer organically
  float swell =
    sin(wp.x * 0.42 + uTime * 1.35) * 0.045 +
    cos(wp.z * 0.48 - uTime * 1.05) * 0.038;
  wp.y += swell;

  vec4 viewPos = viewMatrix * wp;
  vWorldPos = wp.xyz;
  vViewDepth = -viewPos.z;
  vUv = uv;

  gl_Position = projectionMatrix * viewPos;
}
