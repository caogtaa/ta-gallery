#version 300 es
precision highp float;

in vec3 position;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uWaveAmp;

out vec3 vWorldPos;
out vec2 vUv;
out float vApproxDepth;

// Lightweight analytical seabed estimate matching shared cove (allows zero-DepthTexture mobile shoreline hint)
float estimateCoveDepth(vec2 xz) {
  float shoreRamp = (-xz.y - 7.8) * 0.19 + (-xz.x - 8.5) * 0.055;
  float rCove = length(vec2(xz.x * 0.68, (xz.y + 2.8) * 0.82));
  float rimRise = max(0.0, (rCove - 12.2) * 0.28);
  float barDist = length(xz + vec2(3.2, -1.4));
  float sandbar = exp(-(barDist * barDist) / 26.0) * 0.85;
  float bedY = -2.05 + shoreRamp + rimRise * (xz.y < 1.5 ? 1.0 : 0.18) + sandbar;
  return max(0.0, -bedY);
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // Subtle vertex swell so water plane feels alive at near-zero ALU cost
  float swell =
    sin(wp.x * 0.45 + uTime * 1.4) * 0.55 +
    cos(wp.z * 0.52 - uTime * 1.15) * 0.45;
  wp.y += swell * uWaveAmp;

  vWorldPos = wp.xyz;
  vUv = uv;
  vApproxDepth = estimateCoveDepth(wp.xz);

  gl_Position = projectionMatrix * viewMatrix * wp;
}
