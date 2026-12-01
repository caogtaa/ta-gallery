#version 300 es
// ============================================================================
// TA Gallery — AgX Tonemapping + Perceptual sRGB Luma Packing (Pre-FXAA Pass)
//
// Contract:
//   Input  : uSceneColor (RGBA16F Linear HDR, strictly non-MSAA)
//   Output : RGBA8 where RGB = AgX Tonemapped sRGB [0..1],
//            A = perceptual sRGB luma dot(srgb, vec3(0.299, 0.587, 0.114))
// ============================================================================
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;

out vec4 fragColor;

vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         - 6.868    * x2 * x
         + 0.4298   * x2
         + 0.1191   * x
         - 0.00232;
}

vec3 tonemapAgX(vec3 val) {
  const mat3 agxMat = mat3(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agxMatInv = mat3(
     1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433,  1.15107367264116
  );
  vec3 v = max(val, vec3(1e-6));
  v = agxMat * v;
  v = clamp(log2(v), -12.47393, 4.026069);
  v = (v - (-12.47393)) / (4.026069 - (-12.47393));
  v = agxDefaultContrastApprox(v);
  v = agxMatInv * v;
  return clamp(v, 0.0, 1.0);
}

void main() {
  vec3 hdr = max(texture(uSceneColor, vUv).rgb, vec3(0.0));
  vec3 ldr = tonemapAgX(hdr);
  vec3 srgb = pow(clamp(ldr, 0.0, 1.0), vec3(1.0 / 2.2));
  float luma = dot(srgb, vec3(0.299, 0.587, 0.114));
  fragColor = vec4(srgb, luma);
}
