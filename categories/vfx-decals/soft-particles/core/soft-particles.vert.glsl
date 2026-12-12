#version 300 es
precision highp float;
precision highp int;

in vec2 aCorner;           // [-0.5, 0.5]^2 billboard quad corner
in vec4 aInstanceOrigin;   // (x, y, z, phase)
in vec4 aInstanceProps;    // (radius, riseSpeed, spinSpeed, tintMix)

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uTime;

out vec2 vUv;
out float vViewDepth;
out float vLifeAlpha;
out float vTintMix;
out float vPhase;

void main() {
  float life = fract(aInstanceOrigin.w + uTime * aInstanceProps.y);
  // Smooth fade-in and fade-out across particle lifecycle
  vLifeAlpha = smoothstep(0.0, 0.16, life) * (1.0 - smoothstep(0.68, 1.0, life));

  // Swirl and rise gently right through the stepped stone altar & columns
  float angle = aInstanceOrigin.w * 6.283185 + uTime * aInstanceProps.z;
  float driftR = 0.25 + life * 0.55;
  vec3 center = aInstanceOrigin.xyz + vec3(
    cos(angle) * driftR,
    life * 2.65,
    sin(angle) * driftR
  );

  // Rotate billboard corners gently around view axis
  float spin = aInstanceOrigin.w * 6.283185 + uTime * aInstanceProps.z * 0.7;
  float cs = cos(spin);
  float sn = sin(spin);
  vec2 rotCorner = vec2(aCorner.x * cs - aCorner.y * sn, aCorner.x * sn + aCorner.y * cs);

  float radius = aInstanceProps.x * (0.72 + life * 0.68);
  vec3 worldPos = center + (uCamRight * rotCorner.x + uCamUp * rotCorner.y) * radius * 2.0;

  vUv = aCorner + 0.5;
  vTintMix = aInstanceProps.w;
  vPhase = aInstanceOrigin.w;

  vec4 viewPos = viewMatrix * vec4(worldPos, 1.0);
  vViewDepth = -viewPos.z;
  gl_Position = projectionMatrix * viewPos;
}
