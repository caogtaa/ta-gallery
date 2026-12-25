#version 300 es
precision highp float;

// Encodes normalized radial distance from the campfire OmniLight into 16-bit RG8.

in vec3 vWorldPos;
out vec4 fragColor;

uniform vec3 uFireLightPos;
uniform float uFireLightRange;

void main() {
  float d = clamp(length(vWorldPos - uFireLightPos) / max(uFireLightRange, 1e-4), 0.0, 1.0);
  float scaled = d * 255.0;
  float hi = floor(scaled) / 255.0;
  float lo = fract(scaled);
  fragColor = vec4(hi, lo, 0.0, 1.0);
}
