#version 300 es
precision highp float;

// Splats active surface wet-foam particles into a 2D density RT for Weta 2022 SPH pressure & cohesion.

in vec2 aParticleUv;

uniform sampler2D uPartPos;
uniform sampler2D uPartVel;
uniform float uWorldSize;

out float vWeight;

void main() {
  vec4 pos = texture(uPartPos, aParticleUv);
  vec4 vel = texture(uPartVel, aParticleUv);

  bool aliveSurface = (vel.w > 0.01) && (pos.w < vel.w) && (abs(pos.z) <= 0.02);
  if (!aliveSurface) {
    vWeight = 0.0;
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  vec2 ndc = (pos.xy / (uWorldSize * 0.5));
  float fade = 1.0 - smoothstep(0.78, 1.0, pos.w / vel.w);
  vWeight = 0.065 * fade;
  gl_Position = vec4(ndc, 0.0, 1.0);
  gl_PointSize = 3.0;
}
