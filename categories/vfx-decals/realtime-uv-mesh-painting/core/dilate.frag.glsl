precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPaintTex;
uniform sampler2D uUvMaskTex;
uniform vec2 uTexelSize;
uniform int uEnableDilation; // 1 = pad UV gutter from nearest valid island texel, 0 = raw unpadded paint (exposes mip seam bleed!)

void main() {
  vec4 center = texture(uPaintTex, vUv);
  float inside = texture(uUvMaskTex, vUv).r;

  // Inside valid UV island OR when dilation is deliberately toggled OFF -> pass through verbatim
  if (inside > 0.5 || uEnableDilation == 0) {
    fragColor = center;
    return;
  }

  // UV Gutter Seam Dilation: search rings r = 1..4 texels for nearest valid UV island texel
  // Eliminates black/empty gutter mipmap bleed along UV seams when sampling with LinearMipmapLinearFilter!
  vec4 best = vec4(0.0);
  float bestW = 0.0;

  for (int r = 1; r <= 4; r++) {
    float fr = float(r);
    for (int i = 0; i < 8; i++) {
      float ang = float(i) * 0.78539816; // 45 deg increments
      vec2 offs = vec2(cos(ang), sin(ang)) * (fr * uTexelSize);
      vec2 suv = clamp(vUv + offs, 0.001, 0.999);
      float m = texture(uUvMaskTex, suv).r;
      if (m > 0.5) {
        vec4 s = texture(uPaintTex, suv);
        float w = 1.0 / fr;
        best += s * w;
        bestW += w;
      }
    }
    if (bestW > 0.0) break; // Stop at closest valid ring for crisp seam extrapolation
  }

  fragColor = (bestW > 0.0) ? (best / bestW) : center;
}
