#version 300 es
/*
 * Technique: Surface-Stable Fractal Dithering (Dither3D) - Fragment Shader
 * Based on Rune Skovbo Johansen's Surface-Stable Fractal Dithering (MPL-2.0, github.com/runevision/Dither3D)
 * and Return of the Obra Dinn (Lucas Pope) 1-bit dithering aesthetics.
 *
 * Core Mechanism:
 *   1. Compute 2x2 UV Jacobian (dx, dy) with AltUV seam-spike rejection (computed ONCE per fragment).
 *   2. Exact 2x2 SVD extracts orthogonal min/max screen-space UV frequencies using cancellation-free
 *      freqMax = sqrt(0.5*(Q+disc)), freqMin = |R| / freqMax (shared across RGB/CMYK plates!).
 *   3. Spacing = freqMin * exp2(uDotScale) * (DOTS_PER_SIDE * DOT_SPACING_PX_BASE) * pow(2*bCurve + 0.001, -(1 - sizeVar)).
 *      At uDotScale == 0, default screen dot center spacing is DOT_SPACING_PX_BASE (4.5 px).
 *      At sizeVar == 0, dot size change from thresholding cancels with spacing change -> constant dot size!
 *   4. Nearest power-of-2 fractal level floor(log2(spacing)) scales UV; fractional part selects Z-slice
 *      in [0.25*N .. N] (z=3 -> 4 dots .. z=15 -> 16 dots) so dots split/merge seamlessly without swimming!
 */
precision highp float;
precision highp sampler3D;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
in vec4 vClipPos;

uniform sampler2D uBaseMap;
uniform sampler3D uDitherTex;     // 64x64x16 R8 Bayer 4x4 fractal radial dot stack (z=0: 1 dot .. z=15: 16 dots)
uniform sampler2D uDitherRampTex; // 64x1 inverse-CDF brightness compensation ramp

uniform vec3 uAlbedo;
uniform float uIsGround;
uniform float uIsSkinned;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform vec3 uSunColor;
uniform vec2 uProjDiag;           // (abs(proj[0][0]), abs(proj[1][1])) for radial perspective compensation

uniform int uDitherMethod;        // 0 = Screen-Space 8x8 Bayer, 1 = Naive 2D UV Dither, 2 = Surface-Stable 3D Fractal
uniform int uColorMode;           // 0 = Obra Dinn 1-bit, 1 = Pure B&W 1-bit, 2 = RGB Color, 3 = CMYK Halftone
uniform float uDotScale;          // Exponential dot scale (-1.4 .. +1.4; 0.0 => 4.5 px dot spacing)
uniform float uSizeVariability;   // 0 = Constant Dot Size (Bayer density), 1 = Variable Dot Size (Halftone)
uniform float uContrast;          // Dot edge sharpness (1.0 = ~1px anti-aliased dot edge)
uniform float uStretchSmoothness; // Anisotropic contrast attenuation exponent (default 1.0)
uniform int uInverseDots;         // 0 = Bright dots on dark, 1 = Dark dots on bright
uniform int uRadialComp;          // 1 = Perspective radial compensation (stabilizes screen edges on rotation)
uniform int uQuantizeLayers;      // 1 = Snap Z-slice to integer dot layer + sqrt threshold compensation
uniform int uDebugFractal;        // 1 = Overlay fractal tile UV (RG) + 3D slice (B)

out vec4 fragColor;

const float DOTS_PER_SIDE       = 4.0;
const float DOTS_TOTAL          = 16.0;
const float INV_X_RES           = 1.0 / 64.0;
const float INV_Z_RES           = 1.0 / 16.0;
const float DOT_SPACING_PX_BASE = 4.5; // Target dot-to-dot screen spacing in pixels at uDotScale = 0

// Classic 8x8 Ordered Bayer Matrix (Control Mode 0: Screen-Space Obra Dinn baseline)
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

float getGrayscale(vec3 c) {
  return clamp(dot(c, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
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

// Compute rotation-invariant 2x2 SVD frequency & grazing-angle attenuation ONCE per fragment
// Returns: x = freqMin (minimum UV/px frequency), y = anisoFactor ((freqMin/freqMax)^stretchSmoothness)
vec2 computeSurfaceSvd(vec2 dx, vec2 dy) {
  if (uRadialComp == 1) {
    vec2 ndc = vClipPos.xy / max(abs(vClipPos.w), 1e-4);
    vec2 viewDirProj = vec2(ndc.x / max(uProjDiag.x, 1e-4), ndc.y / max(uProjDiag.y, 1e-4));
    float radial = dot(viewDirProj, viewDirProj) + 1.0;
    dx *= radial;
    dy *= radial;
  }

  // Exact 2x2 Singular Value Decomposition of UV Jacobian [dx, dy]
  // Uses |R| / freqMax for freqMin to avoid catastrophic cancellation at grazing angles (and saves 1 sqrt!)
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

// Core Surface-Stable Fractal Dithering evaluation (returns: x=dithered bw, yz=fractal tile UV, w=Z slice)
vec4 evalDither3D(vec2 ditherUv, float freqMin, float anisoFactor, float brightness) {
  float b = clamp(brightness, 0.0, 1.0);
  if (uInverseDots == 1) b = 1.0 - b;

  // Lookup inverse-CDF brightness ramp so average dithered luminance tracks input brightness accurately
  float rampU = 0.5 * INV_X_RES + (1.0 - INV_X_RES) * b;
  float brightnessCurve = textureLod(uDitherRampTex, vec2(rampU, 0.5), 0.0).r;

  float scaleExp = exp2(uDotScale);
  // Exact pixel calibration: 1 tile at subLayer=16 spans (DOTS_PER_SIDE * DOT_SPACING_PX_BASE * scaleExp) px
  float dotSpacingPx = DOT_SPACING_PX_BASE * scaleExp;
  // Key mathematical cancellation: dividing spacing by brightness^(1 - sizeVar) cancels dot-size growth
  // from thresholding, yielding constant dot size with higher dot density in brighter regions!
  float brightnessSpacingMul = pow(brightnessCurve * 2.0 + 0.001, -(1.0 - uSizeVariability));
  float spacing = freqMin * (DOTS_PER_SIDE * dotSpacingPx) * brightnessSpacingMul;

  // Nearest power-of-2 fractal scale level + fractional layer interpolation inside 3D Bayer stack
  float spacingLog = log2(max(spacing, 1e-6));
  float patternScaleLevel = floor(spacingLog);
  float f = spacingLog - patternScaleLevel;

  vec2 uv = ditherUv * exp2(-patternScaleLevel);
  float subLayer = mix(0.25 * DOTS_TOTAL, DOTS_TOTAL, 1.0 - f);

  float thresholdTweak = 1.0;
  if (uQuantizeLayers == 1) {
    float origSub = subLayer;
    subLayer = floor(subLayer + 0.5);
    thresholdTweak = sqrt(subLayer / max(origSub, 1e-4));
  }

  float zCoord = (subLayer - 0.5) * INV_Z_RES;
  // Explicit LOD 0 avoids mip derivative spikes across discrete fractal level transitions
  float pattern = textureLod(uDitherTex, vec3(uv, zCoord), 0.0).r;

  // Anti-aliased dot contrast calibrated to 3D texture radial gradient (1.044 / dotSpacingPx)
  // Clamped <= 256.0 for FP16 safety when porting to mobile half precision
  float contrast = min(uContrast * (dotSpacingPx * 0.96) * brightnessSpacingMul * anisoFactor, 256.0);

  // Preserve average surface luminance when dots blur at extreme grazing angles / low contrast
  float baseVal = mix(0.5, b, clamp(1.05 / (1.0 + contrast), 0.0, 1.0));
  // Tiny safety margin prevents isolated 0.5 gray dots at pure black (b=0) or pure white (b=1)
  float threshold = mix(1.002, -0.002, clamp(brightnessCurve * thresholdTweak, 0.0, 1.0));
  float bw = clamp((pattern - threshold) * contrast + baseVal, 0.0, 1.0);

  if (uInverseDots == 1) bw = 1.0 - bw;
  return vec4(bw, fract(uv.x), fract(uv.y), zCoord);
}

// Control Mode 0 & Mode 1 helper for direct interactive comparison
float evalControlDither(vec2 ditherUv, float brightness) {
  float b = clamp(brightness, 0.0, 1.0);
  if (uInverseDots == 1) b = 1.0 - b;

  float bw;
  if (uDitherMethod == 0) {
    // Classic Screen-Space 8x8 Bayer Ordered Dithering (swims across moving surfaces!)
    float pxScale = max(1.0, 1.8 * exp2(uDotScale));
    ivec2 cell = ivec2(floor(gl_FragCoord.xy / pxScale));
    float thr = bayer8x8(cell);
    float edge = 0.14 / max(uContrast, 0.25);
    bw = smoothstep(thr - edge, thr + edge, b);
  } else {
    // Naive 2D UV-Mapped Dithering without fractal levels (bloats close up, aliases far away!)
    float rampU = 0.5 * INV_X_RES + (1.0 - INV_X_RES) * b;
    float bCurve = textureLod(uDitherRampTex, vec2(rampU, 0.5), 0.0).r;
    vec2 naiveUv = ditherUv * (3.5 / exp2(uDotScale));
    float pattern = textureLod(uDitherTex, vec3(naiveUv, (12.0 - 0.5) * INV_Z_RES), 0.0).r;
    float threshold = mix(1.002, -0.002, bCurve);
    float c = uContrast * 6.0;
    bw = clamp((pattern - threshold) * c + 0.5, 0.0, 1.0);
  }

  if (uInverseDots == 1) bw = 1.0 - bw;
  return bw;
}

vec4 runDitherChannel(vec2 ditherUv, float freqMin, float anisoFactor, float brightness) {
  if (uDitherMethod == 2) {
    return evalDither3D(ditherUv, freqMin, anisoFactor, brightness);
  }
  return vec4(evalControlDither(ditherUv, brightness), fract(ditherUv.x), fract(ditherUv.y), 0.5);
}

void main() {
  vec3 N = normalize(vWorldNormal + vec3(0.0, 1e-6, 0.0));
  vec3 L = normalize(uLightDir + vec3(0.0, 1e-6, 0.0));
  vec3 V = normalize(uCameraPos - vWorldPos + vec3(0.0, 1e-6, 0.0));

  vec4 texCol = texture(uBaseMap, vUv);
  vec3 baseColor = texCol.rgb * uAlbedo;

  // Crisp courtyard meter-grid floor pattern (matches other NPR stage demos for foot-slide verification)
  if (uIsGround > 0.5) {
    vec2 g = abs(fract(vWorldPos.xz - 0.5) - 0.5) / max(fwidth(vWorldPos.xz), vec2(1e-4));
    float line = 1.0 - min(min(g.x, g.y), 1.0);
    float checker = mod(floor(vWorldPos.x) + floor(vWorldPos.z), 2.0);
    baseColor = mix(baseColor * 0.88, baseColor * 1.02, checker);
    baseColor = mix(baseColor, vec3(0.28, 0.30, 0.32), line * 0.45);
  }

  // Stylized high-contrast PBR-lite illumination (sculpts strong light/shadow bands ideal for 1-bit dithering!)
  float ndl = dot(N, L);
  float diff = clamp(ndl * 0.55 + 0.45, 0.0, 1.0);
  diff = smoothstep(0.08, 0.94, diff);
  vec3 H = normalize(L + V + vec3(0.0, 1e-5, 0.0));
  float spec = pow(max(dot(N, H), 1e-5), 28.0) * 0.34;
  float ndv = max(dot(N, V), 0.0);
  // Subtle silhouette rim lift on dark backsides (Obra Dinn readability trick!)
  float rim = pow(max(1.0 - ndv, 1e-5), 3.2) * (0.28 + 0.28 * max(-ndl, 0.0));
  // Subtle contact darkening near ground plane for grounded depth
  float groundAo = mix(0.72, 1.0, smoothstep(0.0, 0.55, vWorldPos.y));

  vec3 litRgb = baseColor * (uSunColor * diff * 1.08 + vec3(0.12, 0.14, 0.19)) * groundAo
              + vec3(spec) + vec3(rim * 0.65);

  // Perceptual sRGB-like luminance before dithering so mid-tone dot densities look visually linear!
  vec3 perceptual = pow(max(clamp(litRgb, 0.0, 1.0), vec3(1e-5)), vec3(1.0 / 2.2));

  // Surface-stable coordinates: world XZ for seamless ground, mesh UV for props & skinned Mixamo character
  vec2 ditherUv = (uIsGround > 0.5)
    ? (vWorldPos.xz * 0.28)
    : (uIsSkinned > 0.5 ? (vUv * 2.4) : (vUv * 1.6));

  // Runevision GetDither3DAltUV trick: compare derivatives of uv vs fract(uv + 0.5) to eliminate UV wrap seams!
  vec2 altUv = fract(ditherUv + 0.5);
  vec2 dxA = dFdx(ditherUv);
  vec2 dyA = dFdy(ditherUv);
  vec2 dxB = dFdx(altUv);
  vec2 dyB = dFdy(altUv);
  vec2 dx = (dot(dxA, dxA) < dot(dxB, dxB)) ? dxA : dxB;
  vec2 dy = (dot(dyA, dyA) < dot(dyB, dyB)) ? dyA : dyB;

  // Hoist rotation-invariant 2x2 SVD outside RGB/CMYK channels (saves 66%-75% SVD ALU + cuts registers!)
  vec2 svd = (uDitherMethod == 2) ? computeSurfaceSvd(dx, dy) : vec2(1e-3, 1.0);

  vec3 outColor;
  if (uColorMode == 0 || uColorMode == 1) {
    float gray = getGrayscale(perceptual);
    vec4 dither = runDitherChannel(ditherUv, svd.x, svd.y, gray);
    // Obra Dinn classic warm parchment & dark charcoal-teal ink vs Pure 1-bit B&W
    vec3 inkCol   = (uColorMode == 0) ? vec3(0.14, 0.17, 0.16) : vec3(0.03, 0.04, 0.05);
    vec3 paperCol = (uColorMode == 0) ? vec3(0.93, 0.91, 0.81) : vec3(0.98, 0.98, 0.98);
    outColor = mix(inkCol, paperCol, dither.x);

    if (uDebugFractal == 1) {
      outColor = mix(outColor, dither.yzw, 0.72);
    }
  } else if (uColorMode == 2) {
    // 3-channel RGB Fractal Color Dithering (reuses single hoisted SVD)
    outColor.r = runDitherChannel(ditherUv, svd.x, svd.y, perceptual.r).x;
    outColor.g = runDitherChannel(ditherUv, svd.x, svd.y, perceptual.g).x;
    outColor.b = runDitherChannel(ditherUv, svd.x, svd.y, perceptual.b).x;
  } else {
    // 4-plate CMYK Rotated Halftone Screening (15, 75, 0, 45 deg printing press angles!)
    // Orthogonal UV rotation preserves SVD singular values -> single SVD reused across all 4 plates!
    vec4 cmyk = rgbToCmyk(perceptual);
    vec2 rC = vec2(0.9659258, 0.2588190); // 15 deg
    vec2 rM = vec2(0.2588190, 0.9659258); // 75 deg
    vec2 rY = vec2(1.0000000, 0.0000000); // 0 deg
    vec2 rK = vec2(0.7071068, 0.7071068); // 45 deg
    cmyk.x = runDitherChannel(rotateUv(ditherUv, rC), svd.x, svd.y, cmyk.x).x;
    cmyk.y = runDitherChannel(rotateUv(ditherUv, rM), svd.x, svd.y, cmyk.y).x;
    cmyk.z = runDitherChannel(rotateUv(ditherUv, rY), svd.x, svd.y, cmyk.z).x;
    cmyk.w = runDitherChannel(rotateUv(ditherUv, rK), svd.x, svd.y, cmyk.w).x;
    outColor = cmykToRgb(cmyk);
  }

  // Output already in sRGB perceptual space (in Unity URP Linear pipeline, keep _InkColor/_PaperColor in Linear
  // or apply SRGBToLinear on final dithered sRGB result before writing to HDR RT)
  fragColor = vec4(outColor, 1.0);
}
