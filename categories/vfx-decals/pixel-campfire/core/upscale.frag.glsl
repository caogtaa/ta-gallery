#version 300 es
precision highp float;

// Crisp pixel presentation pass: nearest or sharp-bilinear upscaling + linear-to-sRGB encoding.

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform vec2 uLowResSize;
uniform int uMode; // 0 = raw linear copy (opaque -> compose), 1 = crisp nearest sRGB, 2 = sharp bilinear sRGB

vec3 linearToSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

void main() {
  if (uMode == 0) {
    fragColor = texture(uSource, vUv);
    return;
  }

  vec2 uv = vUv;
  if (uMode == 1) {
    uv = (floor(vUv * uLowResSize) + 0.5) / uLowResSize;
  } else if (uMode == 2) {
    // Sharp-bilinear anti-shimmer pixel filtering
    vec2 texel = vUv * uLowResSize;
    vec2 nearest = floor(texel + 0.5);
    vec2 dist = texel - nearest;
    vec2 width = max(fwidth(texel), vec2(1e-4));
    vec2 clamped = clamp(dist / width, -0.5, 0.5);
    uv = (nearest + clamped) / uLowResSize;
  }

  vec3 linearCol = texture(uSource, uv).rgb;
  fragColor = vec4(linearToSrgb(linearCol), 1.0);
}
