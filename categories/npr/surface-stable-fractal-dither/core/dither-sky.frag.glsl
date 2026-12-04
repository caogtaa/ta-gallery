#version 300 es
/*
 * Sphere-Mapped Surface-Stable Fractal Dithered Skybox
 * Mirrors Lucas Pope's Obra Dinn sphere-mapped sky & Runevision's Dither3DSkybox.shader
 * so camera rotation pins sky dots cleanly to world directions with zero screen-space swimming!
 */
precision highp float;
precision highp sampler3D;

in vec3 vRayDir;
in vec2 vNdc;

uniform sampler3D uDitherTex;
uniform sampler2D uDitherRampTex;
uniform vec3 uLightDir;
uniform vec2 uProjDiag;

uniform int uDitherMethod;
uniform int uColorMode;
uniform float uDotScale;
uniform float uSizeVariability;
uniform float uContrast;
uniform float uStretchSmoothness;
uniform int uInverseDots;
uniform int uRadialComp;
uniform int uQuantizeLayers;
uniform int uDebugFractal;

out vec4 fragColor;

const float PI                  = 3.14159265359;
const float DOTS_PER_SIDE       = 4.0;
const float DOTS_TOTAL          = 16.0;
const float INV_X_RES           = 1.0 / 64.0;
const float INV_Z_RES           = 1.0 / 16.0;
const float DOT_SPACING_PX_BASE = 4.5;

float bayer8x8(ivec2 p) {
  int x = p.x & 7;
  int y = p.y & 7;
  int v = 0;
  int xc = x ^ y;
  int bit = 5;
  for (int i = 0; i < 3; ++i) {
    v |= (((y >> i) & 1) << bit);
    bit--;
    v |= (((xc >> i) & 1) << bit);
    bit--;
  }
  return (float(v) + 0.5) / 64.0;
}

vec4 rgbToCmyk(vec3 rgb) {
  float k = min(1.0 - rgb.r, min(1.0 - rgb.g, 1.0 - rgb.b));
  float invK = 1.0 - k;
  vec3 cmy = (invK > 1e-4) ? ((1.0 - rgb - k) / invK) : vec3(0.0);
  return clamp(vec4(cmy, k), 0.0, 1.0);
}

vec3 cmykToRgb(vec4 cmyk) {
  float invK = 1.0 - cmyk.w;
  return clamp(1.0 - min(vec3(1.0), cmyk.xyz * invK + cmyk.w), 0.0, 1.0);
}

vec2 rotateUv(vec2 uv, vec2 xUnitDir) {
  return uv.x * xUnitDir + uv.y * vec2(-xUnitDir.y, xUnitDir.x);
}

vec2 computeSkySvd(vec2 dx, vec2 dy) {
  if (uRadialComp == 1) {
    vec2 viewDirProj = vec2(vNdc.x / max(uProjDiag.x, 1e-4), vNdc.y / max(uProjDiag.y, 1e-4));
    float radial = dot(viewDirProj, viewDirProj) + 1.0;
    dx *= radial;
    dy *= radial;
  }

  vec4 v = vec4(dx, dy);
  float Q = dot(v, v);
  float R = dx.x * dy.y - dx.y * dy.x;
  float disc = sqrt(max(0.0, Q * Q - 4.0 * R * R));
  float freqMax = sqrt(max(0.5 * (Q + disc), 1e-10));
  float freqMin = max(abs(R) / max(freqMax, 1e-5), 1e-5);
  float anisoRatio = clamp(freqMin / max(freqMax, 1e-5), 1e-4, 1.0);
  float anisoFactor = pow(anisoRatio, uStretchSmoothness);
  return vec2(freqMin, anisoFactor);
}

vec4 evalSkyDither3D(vec2 skyUv, float freqMin, float anisoFactor, float brightness) {
  float b = clamp(brightness, 0.0, 1.0);
  if (uInverseDots == 1) b = 1.0 - b;

  float rampU = 0.5 * INV_X_RES + (1.0 - INV_X_RES) * b;
  float bCurve = textureLod(uDitherRampTex, vec2(rampU, 0.5), 0.0).r;

  float scaleExp = exp2(uDotScale);
  float dotSpacingPx = DOT_SPACING_PX_BASE * scaleExp;
  float bMul = pow(bCurve * 2.0 + 0.001, -(1.0 - uSizeVariability));
  float spacing = freqMin * (DOTS_PER_SIDE * dotSpacingPx) * bMul;

  float spacingLog = log2(max(spacing, 1e-6));
  float level = floor(spacingLog);
  float f = spacingLog - level;

  vec2 uv = skyUv * exp2(-level);
  float subLayer = mix(0.25 * DOTS_TOTAL, DOTS_TOTAL, 1.0 - f);
  float tweak = 1.0;
  if (uQuantizeLayers == 1) {
    float orig = subLayer;
    subLayer = floor(subLayer + 0.5);
    tweak = sqrt(subLayer / max(orig, 1e-4));
  }
  float zCoord = (subLayer - 0.5) * INV_Z_RES;
  float pattern = textureLod(uDitherTex, vec3(uv, zCoord), 0.0).r;

  float contrast = min(uContrast * (dotSpacingPx * 0.96) * bMul * anisoFactor, 256.0);
  float baseVal = mix(0.5, b, clamp(1.05 / (1.0 + contrast), 0.0, 1.0));
  float threshold = mix(1.002, -0.002, clamp(bCurve * tweak, 0.0, 1.0));
  float bw = clamp((pattern - threshold) * contrast + baseVal, 0.0, 1.0);
  if (uInverseDots == 1) bw = 1.0 - bw;
  return vec4(bw, fract(uv.x), fract(uv.y), zCoord);
}

float evalSkyScreenBayer(float brightness) {
  float b = clamp(brightness, 0.0, 1.0);
  if (uInverseDots == 1) b = 1.0 - b;
  float pxScale = max(1.0, 1.8 * exp2(uDotScale));
  float thr = bayer8x8(ivec2(floor(gl_FragCoord.xy / pxScale)));
  float edge = 0.14 / max(uContrast, 0.25);
  float bw = smoothstep(thr - edge, thr + edge, b);
  if (uInverseDots == 1) bw = 1.0 - bw;
  return bw;
}

vec4 runSkyChannel(vec2 skyUv, float freqMin, float anisoFactor, float brightness) {
  if (uDitherMethod == 0) {
    return vec4(evalSkyScreenBayer(brightness), 0.0, 0.0, 0.0);
  }
  return evalSkyDither3D(skyUv, freqMin, anisoFactor, brightness);
}

void main() {
  vec3 dir = normalize(vRayDir + vec3(0.0, 1e-6, 0.0));
  float t = clamp(dir.y * 1.45 + 0.12, 0.0, 1.0);
  vec3 skyGrad = mix(vec3(0.84, 0.88, 0.93), vec3(0.28, 0.48, 0.76), pow(max(t, 1e-5), 0.85));
  float sunDot = max(dot(dir, normalize(uLightDir + vec3(0.0, 1e-6, 0.0))), 0.0);
  skyGrad += vec3(0.95, 0.88, 0.72) * smoothstep(0.990, 0.996, sunDot) * 0.65;
  skyGrad = clamp(skyGrad, 0.0, 1.0);

  // Spherical coordinates with COMPLEMENTARY meridian wrap-seam protection via AltUV!
  // skyUv.x = lon/(2*PI)*8 wraps at lon = +-PI; altUv.x = fract(lon/(2*PI))*8 is continuous (4.0) at lon = +-PI
  // and wraps at lon = 0, so picking smaller squared derivative eliminates both seams cleanly.
  float lon = (abs(dir.x) + abs(dir.z) > 1e-5) ? atan(dir.x, dir.z) : 0.0;
  float lat = asin(clamp(dir.y, -1.0, 1.0));
  float lonNorm = lon / (2.0 * PI);
  vec2 skyUv = vec2(lonNorm * 8.0, lat / PI * 4.0);
  vec2 altUv = vec2(fract(lonNorm) * 8.0, skyUv.y);
  vec2 dxA = dFdx(skyUv), dyA = dFdy(skyUv);
  vec2 dxB = dFdx(altUv), dyB = dFdy(altUv);
  vec2 dx = (dot(dxA, dxA) < dot(dxB, dxB)) ? dxA : dxB;
  vec2 dy = (dot(dyA, dyA) < dot(dyB, dyB)) ? dyA : dyB;

  vec2 svd = (uDitherMethod == 0) ? vec2(1e-3, 1.0) : computeSkySvd(dx, dy);

  vec3 outCol;
  if (uColorMode == 0 || uColorMode == 1) {
    float gray = dot(skyGrad, vec3(0.299, 0.587, 0.114));
    vec4 d = runSkyChannel(skyUv, svd.x, svd.y, gray);
    vec3 inkCol   = (uColorMode == 0) ? vec3(0.14, 0.17, 0.16) : vec3(0.03, 0.04, 0.05);
    vec3 paperCol = (uColorMode == 0) ? vec3(0.93, 0.91, 0.81) : vec3(0.98, 0.98, 0.98);
    outCol = mix(inkCol, paperCol, d.x);
    if (uDebugFractal == 1) outCol = mix(outCol, d.yzw, 0.55);
  } else if (uColorMode == 2) {
    outCol.r = runSkyChannel(skyUv, svd.x, svd.y, skyGrad.r).x;
    outCol.g = runSkyChannel(skyUv, svd.x, svd.y, skyGrad.g).x;
    outCol.b = runSkyChannel(skyUv, svd.x, svd.y, skyGrad.b).x;
  } else {
    vec4 cmyk = rgbToCmyk(skyGrad);
    vec2 rC = vec2(0.9659258, 0.2588190);
    vec2 rM = vec2(0.2588190, 0.9659258);
    vec2 rY = vec2(1.0000000, 0.0000000);
    vec2 rK = vec2(0.7071068, 0.7071068);
    cmyk.x = runSkyChannel(rotateUv(skyUv, rC), svd.x, svd.y, cmyk.x).x;
    cmyk.y = runSkyChannel(rotateUv(skyUv, rM), svd.x, svd.y, cmyk.y).x;
    cmyk.z = runSkyChannel(rotateUv(skyUv, rY), svd.x, svd.y, cmyk.z).x;
    cmyk.w = runSkyChannel(rotateUv(skyUv, rK), svd.x, svd.y, cmyk.w).x;
    outCol = cmykToRgb(cmyk);
  }

  fragColor = vec4(outCol, 1.0);
}
