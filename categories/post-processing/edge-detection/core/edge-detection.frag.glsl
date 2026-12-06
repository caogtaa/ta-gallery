#version 300 es
/*
 * Technique: Edge Detection & Neon Contour Post-Processing Suite (7 Modes)
 * Reference: QianMo/X-PostProcessing-Library (Effects/EdgeDetection*)
 * Modes (uEdgeMode):
 *   0 = Sobel Edge Detection (Sobel 3x3 算子)
 *   1 = Sobel Neon (Sobel 霓虹轮廓发光)
 *   2 = Roberts Edge Detection (Roberts 2x2 交叉算子)
 *   3 = Roberts Neon (Roberts 霓虹轮廓发光)
 *   4 = Scharr Edge Detection (Scharr 高精度旋转不变算子)
 *   5 = Scharr Neon (Scharr 霓虹轮廓发光)
 *   6 = Depth + Normal Geometry Edge (深度+法线抗纹理噪点几何轮廓对照)
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uNormalTex;
uniform sampler2D uDepthTex;
uniform vec2 uTexelSize;
uniform float uNear;
uniform float uFar;
uniform int uEdgeMode;
uniform float uEdgeWidth;
uniform float uThreshold;
uniform float uBackgroundFade;
uniform float uNeonBoost;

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

vec3 tonemapAgxSrgb(vec3 val) {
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
  v = clamp((log2(v) - (-12.47393)) / (4.026069 - (-12.47393)), 0.0, 1.0);
  v = agxDefaultContrastApprox(v);
  v = agxMatInv * v;
  return clamp(v, 0.0, 1.0);
}

vec3 sampleSrgb(vec2 uv) {
  return tonemapAgxSrgb(texture(uSceneColor, clamp(uv, vec2(0.001), vec2(0.999))).rgb);
}

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float linearizeDepth(float rawDepth) {
  if (rawDepth >= 0.9999) return uFar;
  return (uNear * uFar) / max(uFar - rawDepth * (uFar - uNear), 1e-4);
}

void main() {
  vec2 stepUv = uTexelSize * max(uEdgeWidth, 0.5);
  vec3 base = sampleSrgb(vUv);

  float edgeMag = 0.0;
  vec3 neonGradColor = vec3(0.15, 0.88, 1.0);
  bool isNeon = (uEdgeMode == 1 || uEdgeMode == 3 || uEdgeMode == 5);

  if (uEdgeMode == 2 || uEdgeMode == 3) {
    // Roberts Cross 2x2 operator (4 diagonal taps, fastest!)
    vec3 cTL = sampleSrgb(vUv + vec2(-stepUv.x,  stepUv.y));
    vec3 cTR = sampleSrgb(vUv + vec2( stepUv.x,  stepUv.y));
    vec3 cBL = sampleSrgb(vUv + vec2(-stepUv.x, -stepUv.y));
    vec3 cBR = sampleSrgb(vUv + vec2( stepUv.x, -stepUv.y));
    vec3 gx = cTL - cBR;
    vec3 gy = cTR - cBL;
    vec3 grad = sqrt(gx * gx + gy * gy);
    edgeMag = max(luma(grad), max(grad.r, max(grad.g, grad.b)) * 0.85);
    neonGradColor = grad * 1.85;
  } else if (uEdgeMode == 6) {
    // Depth + View-Normal Roberts Cross (immune to checkerboard texture noise!)
    vec2 o0 = vec2(-stepUv.x,  stepUv.y);
    vec2 o1 = vec2( stepUv.x, -stepUv.y);
    vec2 o2 = vec2( stepUv.x,  stepUv.y);
    vec2 o3 = vec2(-stepUv.x, -stepUv.y);

    float d0 = linearizeDepth(texture(uDepthTex, clamp(vUv + o0, vec2(0.001), vec2(0.999))).r);
    float d1 = linearizeDepth(texture(uDepthTex, clamp(vUv + o1, vec2(0.001), vec2(0.999))).r);
    float d2 = linearizeDepth(texture(uDepthTex, clamp(vUv + o2, vec2(0.001), vec2(0.999))).r);
    float d3 = linearizeDepth(texture(uDepthTex, clamp(vUv + o3, vec2(0.001), vec2(0.999))).r);
    float depthRef = max(linearizeDepth(texture(uDepthTex, vUv).r), 0.5);
    float depthEdge = (abs(d0 - d1) + abs(d2 - d3)) / (depthRef * 0.14);

    vec3 n0 = texture(uNormalTex, clamp(vUv + o0, vec2(0.001), vec2(0.999))).rgb * 2.0 - 1.0;
    vec3 n1 = texture(uNormalTex, clamp(vUv + o1, vec2(0.001), vec2(0.999))).rgb * 2.0 - 1.0;
    vec3 n2 = texture(uNormalTex, clamp(vUv + o2, vec2(0.001), vec2(0.999))).rgb * 2.0 - 1.0;
    vec3 n3 = texture(uNormalTex, clamp(vUv + o3, vec2(0.001), vec2(0.999))).rgb * 2.0 - 1.0;
    float normalEdge = (length(n0 - n1) + length(n2 - n3)) * 0.55;

    edgeMag = max(depthEdge, normalEdge);
  } else {
    // 3x3 Sobel (weights 1,2,1) or Scharr (weights 3,10,3 for higher rotational accuracy)
    bool useScharr = (uEdgeMode == 4 || uEdgeMode == 5);
    float wCorner = useScharr ? 3.0 : 1.0;
    float wMid    = useScharr ? 10.0 : 2.0;
    float norm    = useScharr ? (1.0 / 16.0) : (1.0 / 4.0);

    vec3 tl = sampleSrgb(vUv + vec2(-stepUv.x,  stepUv.y));
    vec3 tc = sampleSrgb(vUv + vec2(      0.0,  stepUv.y));
    vec3 tr = sampleSrgb(vUv + vec2( stepUv.x,  stepUv.y));
    vec3 ml = sampleSrgb(vUv + vec2(-stepUv.x,       0.0));
    vec3 mr = sampleSrgb(vUv + vec2( stepUv.x,       0.0));
    vec3 bl = sampleSrgb(vUv + vec2(-stepUv.x, -stepUv.y));
    vec3 bc = sampleSrgb(vUv + vec2(      0.0, -stepUv.y));
    vec3 br = sampleSrgb(vUv + vec2( stepUv.x, -stepUv.y));

    vec3 gx = ((tr - tl) * wCorner + (mr - ml) * wMid + (br - bl) * wCorner) * norm;
    vec3 gy = ((tl - bl) * wCorner + (tc - bc) * wMid + (tr - br) * wCorner) * norm;
    vec3 grad = sqrt(gx * gx + gy * gy);
    edgeMag = max(luma(grad), max(grad.r, max(grad.g, grad.b)) * 0.9);
    neonGradColor = grad * 2.2;
  }

  float edgeMask = smoothstep(uThreshold * 0.45, uThreshold + 0.14, edgeMag);
  vec3 outCol;

  if (isNeon) {
    // Stylized Neon outline over darkened background (classic XPL SobelNeon / ScharrNeon / RobertsNeon)
    vec3 bg = mix(base, vec3(0.022, 0.028, 0.052), clamp(uBackgroundFade, 0.0, 1.0));
    float chroma = max(base.r, max(base.g, base.b)) - min(base.r, min(base.g, base.b));
    vec3 cyberTint = mix(vec3(0.12, 0.88, 1.0), vec3(1.0, 0.22, 0.72), smoothstep(0.15, 0.85, vUv.x));
    vec3 neonBase = mix(cyberTint, normalize(max(base, vec3(0.05))) * 1.15, smoothstep(0.06, 0.25, chroma));
    vec3 neonLine = clamp((neonBase * 0.85 + neonGradColor * 0.55) * (0.95 + uNeonBoost * 0.9), 0.0, 1.8);
    outCol = clamp(mix(bg, neonLine, edgeMask), 0.0, 1.0);
  } else {
    // Ink contour over original or paper-faded background
    vec3 bg = mix(base, vec3(0.92, 0.91, 0.88), clamp(uBackgroundFade, 0.0, 1.0));
    vec3 inkCol = vec3(0.06, 0.08, 0.12);
    outCol = mix(bg, inkCol, edgeMask);
  }

  fragColor = vec4(outCol, 1.0);
}
