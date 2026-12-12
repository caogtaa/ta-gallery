#version 300 es
precision highp float;

in vec2 vUv;
uniform highp sampler2D uMain;
uniform float uGrid;
uniform float uFrame;
out vec4 fragColor;
uniform highp sampler2D uMotion;
uniform float uMotionScale;
uniform bool uShowMotion;

// Explosion Main is premultiplied in linear space. The canvas blends in sRGB.
vec4 toCanvas(vec4 color) {
  vec3 rgb = color.rgb / max(color.a, 1e-5);
  vec3 srgb = mix(1.055 * pow(rgb, vec3(1.0 / 2.4)) - 0.055, 12.92 * rgb,
                  lessThanEqual(rgb, vec3(0.0031308)));
  return vec4(srgb * color.a, color.a);
}

vec2 cellOf(float frame) {
  return vec2(mod(frame, uGrid), uGrid - 1.0 - floor(frame / uGrid));
}

vec2 atlasUv(vec2 cell, vec2 localUv) {
  // Both atlases have identical dimensions. Clamp after warping as well.
  vec2 inset = 0.5 * uGrid / vec2(textureSize(uMain, 0));
  return (cell + clamp(localUv, inset, 1.0 - inset)) / uGrid;
}

vec2 velocity(vec2 cell) {
  // RG was rounded to even bytes during packing. 128 encodes zero.
  return (texture(uMotion, atlasUv(cell, vUv)).rg * 255.0 - 128.0) / 127.5;
}

void main() {
  float frame = floor(uFrame);
  float t = fract(uFrame);
  vec2 a = cellOf(frame);
  // The dying smoke and the next explosion are unrelated.
  vec2 b = cellOf(min(frame + 1.0, uGrid * uGrid - 1.0));
  vec2 va = velocity(a);
  vec2 vb = velocity(b);
  if (uShowMotion) {
    fragColor = vec4(0.5 + 0.5 * mix(va, vb, t), 0.0, 1.0);
    return;
  }

  vec4 prev = texture(uMain, atlasUv(a, vUv - va * (uMotionScale * t)));
  vec4 next = texture(uMain, atlasUv(b, vUv + vb * (uMotionScale * (1.0 - t))));
  fragColor = toCanvas(mix(prev, next, t));
}
