#version 300 es
precision highp float;

in vec3 position;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform sampler2D uFoam;
uniform float uTime;

out vec2 vUv;
out vec3 vWorldPos;
out float vWaveH;

void main() {
  vUv = uv;
  float simH = texture(uFoam, uv).a;
  // Subtle ambient ocean swell + dynamic wake wave height
  float swell = 0.032 * sin(position.x * 0.65 + uTime * 1.35) * cos(position.z * 0.52 - uTime * 1.05)
              + 0.016 * sin(position.x * 1.4 - position.z * 1.15 + uTime * 2.2);
  float h = simH + swell;
  vWaveH = h;
  vec3 displaced = vec3(position.x, position.y + h, position.z);
  vec4 wp = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
