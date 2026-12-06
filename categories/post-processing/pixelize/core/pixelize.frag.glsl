#version 300 es
/*
 * Technique: Geometric Pixelize Post-Processing Suite (8 Mosaic Patterns)
 * Reference: QianMo/X-PostProcessing-Library (Effects/Pixelize*)
 * Modes (uPixelizeMode):
 *   0 = Pixelize Quad (经典矩形像素化)
 *   1 = Pixelize Hexagon (六边形蜂窝像素化)
 *   2 = Pixelize Hexagon Grid (描边六边形网格)
 *   3 = Pixelize Diamond (菱形马赛克)
 *   4 = Pixelize Circle (圆点波普像素化)
 *   5 = Pixelize LED (LED 发光点阵屏)
 *   6 = Pixelize Triangle (三角形拼贴像素化)
 *   7 = Pixelize Leaf (叶片纹样像素化)
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform vec2 uResolution;
uniform int uPixelizeMode;
uniform float uPixelSize;
uniform float uGridBorder;
uniform float uColorQuantize;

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

vec3 samplePixelSrgb(vec2 uv) {
  vec3 c = tonemapAgxSrgb(texture(uSceneColor, clamp(uv, vec2(0.001), vec2(0.999))).rgb);
  if (uColorQuantize > 0.5) {
    float steps = mix(24.0, 5.0, clamp((uColorQuantize - 0.5) * 2.0, 0.0, 1.0));
    c = floor(c * steps + 0.5) / steps;
  }
  return c;
}

// Exact flat-top hexagon tiling returning (centerPx, localPx)
void hexTile(vec2 p, float scale, out vec2 centerPx, out vec2 localPx) {
  vec2 s = vec2(1.0, 1.7320508);
  vec2 q = p / scale;
  vec2 h = s * 0.5;
  vec2 a = mod(q, s) - h;
  vec2 b = mod(q - h, s) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  vec2 id = q - gv;
  centerPx = id * scale;
  localPx = gv;
}

float hexDist(vec2 p) {
  p = abs(p);
  float c = dot(p, normalize(vec2(1.0, 1.7320508)));
  return max(c, p.x);
}

void main() {
  vec2 res = max(uResolution, vec2(1.0));
  vec2 fragPx = vUv * res;
  float sz = max(uPixelSize, 2.0);
  vec3 outCol = vec3(0.0);

  if (uPixelizeMode == 0) {
    // 1. Pixelize Quad
    vec2 cell = floor(fragPx / sz);
    vec2 centerUv = (cell + 0.5) * sz / res;
    vec2 f = fract(fragPx / sz);
    float edge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
    float borderMask = smoothstep(0.0, max(uGridBorder * 0.12, 0.001), edge);
    outCol = samplePixelSrgb(centerUv) * mix(1.0, borderMask, step(0.02, uGridBorder));
  } else if (uPixelizeMode == 1 || uPixelizeMode == 2) {
    // 2 & 3. Pixelize Hexagon & Hexagon Grid
    vec2 centerPx, localPx;
    hexTile(fragPx, sz * 1.45, centerPx, localPx);
    vec3 base = samplePixelSrgb(centerPx / res);
    if (uPixelizeMode == 2) {
      float d = hexDist(localPx);
      float lineW = 0.03 + uGridBorder * 0.12;
      float gridMask = 1.0 - smoothstep(0.5 - lineW, 0.5, d);
      outCol = mix(base * 0.16, base * 1.06, gridMask);
    } else {
      outCol = base;
    }
  } else if (uPixelizeMode == 3) {
    // 4. Pixelize Diamond (45-degree rotated Manhattan lattice)
    float s = sz * 1.15;
    vec2 rot = vec2(fragPx.x + fragPx.y, fragPx.y - fragPx.x) / s;
    vec2 cell = floor(rot);
    vec2 f = fract(rot);
    vec2 cRot = (cell + 0.5) * s;
    vec2 centerPx = vec2(cRot.x - cRot.y, cRot.x + cRot.y) * 0.5;
    float edge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
    float mask = smoothstep(0.0, max(uGridBorder * 0.14, 0.001), edge);
    outCol = samplePixelSrgb(centerPx / res) * mix(1.0, mask, step(0.02, uGridBorder));
  } else if (uPixelizeMode == 4) {
    // 5. Pixelize Circle (Halftone / Pop-Art dot matrix)
    vec2 cell = floor(fragPx / sz);
    vec2 centerUv = (cell + 0.5) * sz / res;
    vec2 local = fract(fragPx / sz) - 0.5;
    vec3 base = samplePixelSrgb(centerUv);
    float rad = 0.46 - uGridBorder * 0.12;
    float dotMask = 1.0 - smoothstep(rad - 0.06, rad + 0.02, length(local));
    outCol = mix(vec3(0.04, 0.05, 0.07), base, dotMask);
  } else if (uPixelizeMode == 5) {
    // 6. Pixelize LED (Emissive RGB sub-pixel LED screen board)
    vec2 cell = floor(fragPx / sz);
    vec2 centerUv = (cell + 0.5) * sz / res;
    vec2 f = fract(fragPx / sz);
    vec3 base = samplePixelSrgb(centerUv);
    // Glowing rounded LED bulb + subtle RGB subpixel tint
    float d = length((f - 0.5) * vec2(1.0, 1.0));
    float ledRadius = 0.44 - uGridBorder * 0.10;
    float bulb = 1.0 - smoothstep(ledRadius - 0.10, ledRadius + 0.03, d);
    vec3 subpixel = vec3(
      smoothstep(0.0, 0.36, 1.0 - abs(f.x - 0.22) * 3.0),
      smoothstep(0.0, 0.36, 1.0 - abs(f.x - 0.50) * 3.0),
      smoothstep(0.0, 0.36, 1.0 - abs(f.x - 0.78) * 3.0)
    );
    vec3 ledLit = base * mix(vec3(1.0), subpixel * 1.65, 0.45) * (1.28 - d * 0.7);
    outCol = mix(vec3(0.02, 0.025, 0.035), ledLit, bulb);
  } else if (uPixelizeMode == 6) {
    // 7. Pixelize Triangle (Alternating split-diagonal triangular mosaic)
    vec2 q = fragPx / (sz * 1.2);
    vec2 cell = floor(q);
    vec2 f = fract(q);
    float parity = mod(cell.x + cell.y, 2.0);
    bool upper = parity > 0.5 ? (f.y > f.x) : (f.x + f.y > 1.0);
    vec2 triCenter = upper ? vec2(0.32, 0.68) : vec2(0.68, 0.32);
    if (parity <= 0.5) triCenter = upper ? vec2(0.68, 0.68) : vec2(0.32, 0.32);
    vec2 centerUv = (cell + triCenter) * (sz * 1.2) / res;
    float diag = parity > 0.5 ? abs(f.y - f.x) * 0.7071 : abs(f.x + f.y - 1.0) * 0.7071;
    float edge = min(min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)), diag);
    float mask = smoothstep(0.0, max(uGridBorder * 0.10, 0.001), edge);
    outCol = samplePixelSrgb(centerUv) * mix(1.0, mask, step(0.02, uGridBorder));
  } else {
    // 8. Pixelize Leaf (Intersecting vesica/leaf-petal mosaic)
    vec2 q = fragPx / (sz * 1.25);
    vec2 cell = floor(q);
    vec2 f = fract(q);
    vec2 centerUv = (cell + 0.5) * (sz * 1.25) / res;
    vec3 base = samplePixelSrgb(centerUv);
    // Pointed leaf silhouette via intersection of two offset circles
    float d1 = length(f - vec2(0.0, 1.0));
    float d2 = length(f - vec2(1.0, 0.0));
    float leafD = max(d1, d2);
    float cut = 1.02 - uGridBorder * 0.14;
    float leafMask = 1.0 - smoothstep(cut - 0.05, cut + 0.02, leafD);
    outCol = mix(base * 0.18, base * 1.08, leafMask);
  }

  fragColor = vec4(outCol, 1.0);
}
