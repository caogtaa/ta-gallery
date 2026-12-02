#version 300 es
precision highp float;

in vec3 position;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform sampler2D uWaveField;
uniform float uBasinSize;
uniform float uDispScale;

out vec3 vWorldPos;
out vec2 vSimUv;
out float vRippleHeight;
out float vApproxDepth;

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
  // Map world XZ directly into [0..1] PDE simulation UV (matches wave-pde.frag.glsl!)
  vec2 simUv = clamp(wp.xz / uBasinSize + 0.5, 0.002, 0.998);
  vec4 waveSample = texture(uWaveField, simUv);
  float h = waveSample.r * (1.0 - waveSample.b);

  wp.y += h * uDispScale;

  vWorldPos = wp.xyz;
  vSimUv = simUv;
  vRippleHeight = h;
  vApproxDepth = estimateCoveDepth(wp.xz);

  gl_Position = projectionMatrix * viewMatrix * wp;
}
