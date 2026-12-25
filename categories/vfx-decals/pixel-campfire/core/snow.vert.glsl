#version 300 es
precision highp float;

// Subtle 1px screen-snapped falling pixel snowflakes for the Snowy Night clearing mood.

in vec2 aCorner;        // [0, 1] x [0, 1] quad corner
in vec4 aInstanceSeed;  // (xSeed, yPhase, zSeed, speedVar)

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec2 uLowResSize;
uniform float uTime;

out float vSnowDepth;
out float vSnowAlpha;

void main() {
  vec4 s = aInstanceSeed;
  float speed = 0.22 + 0.16 * s.w;
  float cycle = fract(s.y - uTime * speed * 0.22);
  float y = cycle * 4.4;
  float x = (s.x * 2.0 - 1.0) * 5.2 + sin(uTime * 0.7 + s.z * 25.0) * 0.28;
  float z = (s.z * 2.0 - 1.0) * 4.8 + cos(uTime * 0.55 + s.x * 19.0) * 0.24;

  vec3 worldPos = (modelMatrix * vec4(x, y, z, 1.0)).xyz;
  vec4 clip = projectionMatrix * (viewMatrix * vec4(worldPos, 1.0));
  vSnowDepth = (clip.z / clip.w) * 0.5 + 0.5;
  vSnowAlpha = smoothstep(0.0, 0.12, cycle) * (1.0 - smoothstep(0.88, 1.0, cycle)) * 0.72;

  vec2 px = (clip.xy / clip.w * 0.5 + 0.5) * uLowResSize;
  vec2 corner = floor(px + 0.5) + aCorner;
  gl_Position = vec4((corner / uLowResSize * 2.0 - 1.0) * clip.w, clip.z, clip.w);
}
