#version 300 es
// ============================================================================
// TA Gallery — FXAA 3.11 Quality (Single-Pass Post-Tonemap Anti-Aliasing)
// Reference: Timothy Lottes, NVIDIA FXAA 3.11
//
// Contract:
//   Input  : uLdrLumaTex (RGBA8, LinearFilter REQUIRED! RGB=sRGB, A=perceptual luma)
//   Output : Anti-aliased sRGB color [0..1]
// ============================================================================
precision highp float;

in vec2 vUv;

uniform sampler2D uLdrLumaTex;
uniform vec2 uTexelSize;         // 1.0 / RT dimensions
uniform int uAaMode;             // 0 = Raw Aliased (No AA), 1 = FXAA 3.11 Quality, 2 = Edge Debug Heatmap
uniform float uEdgeThreshold;    // Relative contrast threshold, default 0.125
uniform float uEdgeThresholdMin; // Dark-region absolute threshold, default 0.0312
uniform float uSubpixQuality;    // Subpixel aliasing softness [0..1], default 0.75
uniform int uSearchSteps;        // 4 (Low) / 8 (Med) / 12 (High)

out vec4 fragColor;

float fetchLuma(vec2 uv) {
  return texture(uLdrLumaTex, uv).a;
}

float searchStepScale(int idx) {
  if (idx < 4) return 1.0;
  if (idx == 4) return 1.5;
  if (idx < 9) return 2.0;
  if (idx < 11) return 4.0;
  return 8.0;
}

void main() {
  vec4 center = texture(uLdrLumaTex, vUv);
  if (uAaMode == 0) {
    fragColor = vec4(center.rgb, 1.0);
    return;
  }

  float lumaM = center.a;
  float lumaN = fetchLuma(vUv + vec2(0.0,  uTexelSize.y));
  float lumaS = fetchLuma(vUv + vec2(0.0, -uTexelSize.y));
  float lumaE = fetchLuma(vUv + vec2( uTexelSize.x, 0.0));
  float lumaW = fetchLuma(vUv + vec2(-uTexelSize.x, 0.0));

  float lumaMin = min(lumaM, min(min(lumaN, lumaS), min(lumaW, lumaE)));
  float lumaMax = max(lumaM, max(max(lumaN, lumaS), max(lumaW, lumaE)));
  float lumaRange = lumaMax - lumaMin;

  // Early-out on flat / low-contrast regions (saves ~70% of screen work!)
  if (lumaRange < max(uEdgeThresholdMin, lumaMax * uEdgeThreshold)) {
    if (uAaMode == 2) {
      fragColor = vec4(vec3(lumaM * 0.25), 1.0);
    } else {
      fragColor = vec4(center.rgb, 1.0);
    }
    return;
  }

  // Fetch diagonal luma samples
  float lumaNW = fetchLuma(vUv + vec2(-uTexelSize.x,  uTexelSize.y));
  float lumaNE = fetchLuma(vUv + vec2( uTexelSize.x,  uTexelSize.y));
  float lumaSW = fetchLuma(vUv + vec2(-uTexelSize.x, -uTexelSize.y));
  float lumaSE = fetchLuma(vUv + vec2( uTexelSize.x, -uTexelSize.y));

  // Subpixel lowpass aliasing estimation
  float lumaNS = lumaN + lumaS;
  float lumaEW = lumaE + lumaW;
  float lumaCornersW = lumaNW + lumaSW;
  float lumaCornersE = lumaNE + lumaSE;
  float lumaCornersN = lumaNW + lumaNE;
  float lumaCornersS = lumaSW + lumaSE;

  float lumaLowpass = (2.0 * (lumaNS + lumaEW) + (lumaCornersW + lumaCornersE)) / 12.0;
  float subpixA = clamp(abs(lumaLowpass - lumaM) / max(lumaRange, 1e-4), 0.0, 1.0);
  float subpixB = (-2.0 * subpixA + 3.0) * subpixA * subpixA;
  float subpixOffset = subpixB * subpixB * uSubpixQuality;

  // Local edge orientation: horizontal vs vertical
  float edgeHorz =
    abs(-2.0 * lumaW + lumaCornersW) +
    abs(-2.0 * lumaM + lumaNS) * 2.0 +
    abs(-2.0 * lumaE + lumaCornersE);
  float edgeVert =
    abs(-2.0 * lumaN + lumaCornersN) +
    abs(-2.0 * lumaM + lumaEW) * 2.0 +
    abs(-2.0 * lumaS + lumaCornersS);
  bool isHorizontal = (edgeHorz >= edgeVert);

  if (uAaMode == 2) {
    // Debug Heatmap: Warm Red-Orange = Horizontal Edge, Electric Cyan = Vertical Edge
    vec3 edgeTint = isHorizontal ? vec3(1.0, 0.35, 0.15) : vec3(0.12, 0.88, 1.0);
    fragColor = vec4(mix(vec3(lumaM * 0.3), edgeTint, clamp(lumaRange * 2.2, 0.25, 1.0)), 1.0);
    return;
  }

  // Pick steeper perpendicular gradient side
  float luma1 = isHorizontal ? lumaS : lumaW;
  float luma2 = isHorizontal ? lumaN : lumaE;
  float grad1 = abs(luma1 - lumaM);
  float grad2 = abs(luma2 - lumaM);
  bool is1Steepest = (grad1 >= grad2);
  float gradScaled = 0.25 * max(grad1, grad2);

  float stepLen = isHorizontal ? uTexelSize.y : uTexelSize.x;
  float lumaLocalAvg = 0.0;
  if (is1Steepest) {
    stepLen = -stepLen;
    lumaLocalAvg = 0.5 * (luma1 + lumaM);
  } else {
    lumaLocalAvg = 0.5 * (luma2 + lumaM);
  }

  // Shift starting UV half a pixel onto the detected edge boundary
  vec2 currentUv = vUv;
  if (isHorizontal) {
    currentUv.y += stepLen * 0.5;
  } else {
    currentUv.x += stepLen * 0.5;
  }

  // Bidirectional tangent search along the edge to measure stair-step span
  vec2 edgeStep = isHorizontal ? vec2(uTexelSize.x, 0.0) : vec2(0.0, uTexelSize.y);
  vec2 uv1 = currentUv - edgeStep;
  vec2 uv2 = currentUv + edgeStep;

  float lumaEnd1 = fetchLuma(uv1) - lumaLocalAvg;
  float lumaEnd2 = fetchLuma(uv2) - lumaLocalAvg;
  bool reached1 = abs(lumaEnd1) >= gradScaled;
  bool reached2 = abs(lumaEnd2) >= gradScaled;

  int maxSteps = clamp(uSearchSteps, 2, 12);
  for (int i = 1; i < 12; i++) {
    if (i >= maxSteps || (reached1 && reached2)) break;
    float s = searchStepScale(i);
    if (!reached1) {
      uv1 -= edgeStep * s;
      lumaEnd1 = fetchLuma(uv1) - lumaLocalAvg;
      reached1 = abs(lumaEnd1) >= gradScaled;
    }
    if (!reached2) {
      uv2 += edgeStep * s;
      lumaEnd2 = fetchLuma(uv2) - lumaLocalAvg;
      reached2 = abs(lumaEnd2) >= gradScaled;
    }
  }

  float dist1 = isHorizontal ? (vUv.x - uv1.x) : (vUv.y - uv1.y);
  float dist2 = isHorizontal ? (uv2.x - vUv.x) : (uv2.y - vUv.y);
  bool isDir1Closer = (dist1 < dist2);
  float distFinal = min(dist1, dist2);
  float edgeSpan = max(dist1 + dist2, 1e-5);

  bool isLumaCenterSmaller = (lumaM < lumaLocalAvg);
  bool correctVariation = ((isDir1Closer ? lumaEnd1 : lumaEnd2) < 0.0) != isLumaCenterSmaller;
  float pixelOffset = correctVariation ? (0.5 - distFinal / edgeSpan) : 0.0;

  float finalOffset = max(pixelOffset, subpixOffset);
  vec2 finalUv = vUv;
  if (isHorizontal) {
    finalUv.y += finalOffset * stepLen;
  } else {
    finalUv.x += finalOffset * stepLen;
  }

  vec3 finalRgb = texture(uLdrLumaTex, finalUv).rgb;
  fragColor = vec4(finalRgb, 1.0);
}
