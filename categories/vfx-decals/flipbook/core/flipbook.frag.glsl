#version 300 es
precision highp float;

in vec2 vUv;
uniform highp sampler2D uMain;
uniform float uGrid;
uniform float uFrame;
out vec4 fragColor;

// Explosion Main is premultiplied in linear space. The canvas blends in sRGB.
vec4 toCanvas(vec4 color) {
  vec3 rgb = color.rgb / max(color.a, 1e-5);
  vec3 srgb = mix(1.055 * pow(rgb, vec3(1.0 / 2.4)) - 0.055, 12.92 * rgb,
                  lessThanEqual(rgb, vec3(0.0031308)));
  return vec4(srgb * color.a, color.a);
}

void main() {
  // The runtime supplies an integer frame. Row zero is at the top.
  vec2 cell = vec2(mod(uFrame, uGrid), uGrid - 1.0 - floor(uFrame / uGrid));
  vec2 inset = 0.5 * uGrid / vec2(textureSize(uMain, 0));
  vec2 uv = (cell + clamp(vUv, inset, 1.0 - inset)) / uGrid;
  fragColor = toCanvas(texture(uMain, uv));
}
