#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uDepthTex;
uniform sampler2D uAsciiAtlas;      // 14 glyphs in a row: 0..9 luminance ramp, 10..13 directional edges (| - / \)
uniform sampler2D uEditorialAtlas;  // 8 bold uppercase editorial letters
uniform vec2 uRes;                  // physical/logical viewport size in px
uniform float uTime;
uniform int uMode;                  // 0=Edge-Aware ASCII, 1=Luminance ASCII, 2=Editorial Scaled Type, 3=1-Bit Bayer Desktop
uniform int uPalette;               // 0=Scene Color, 1=CRT Green, 2=CRT Amber, 3=Swiss Crimson, 4=1984 1-Bit Mac
uniform int uBayerOrder;            // 0=2x2, 1=4x4, 2=8x8
uniform float uCellSize;            // pixel size per cell (ASCII 6..18, Bayer fat pixel 1..6)
uniform float uEdgeThresh;          // Sobel threshold for edge-aware ASCII or 1-bit contour
uniform float uContrast;            // tonal contrast gamma
uniform float uScanline;            // subtle CRT scanline overlay (0..1)
uniform vec3 uCursor;               // xy in UV 0..1, z = active strength 0..1

out vec4 fragColor;

const float PI = 3.14159265359;

vec3 tonemapScene(vec3 hdr) {
  vec3 x = hdr * 0.94;
  vec3 aces = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  return pow(max(aces, vec3(0.0)), vec3(1.0 / 2.2));
}

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

// Bitwise Bayer ordered dithering threshold (awesome-ai-art retro-os-pixel.glsl)
float bayerThreshold(ivec2 q, int order) {
  int bits = order == 0 ? 1 : (order == 1 ? 2 : 3);
  int mask = (1 << bits) - 1;
  ivec2 p = q & mask;
  int v = 0;
  for (int i = 0; i < 3; i++) {
    if (i >= bits) break;
    int x = (p.x >> i) & 1;
    int y = (p.y >> i) & 1;
    int shift = (bits - 1 - i) * 2;
    v |= ((x ^ y) << (shift + 1)) | (y << shift);
  }
  float denom = float(1 << (bits * 2));
  return (float(v) + 0.5) / denom;
}

void getPaletteColors(int id, vec3 sceneCol, out vec3 bgCol, out vec3 fgCol) {
  if (id == 1) {
    bgCol = vec3(0.020, 0.065, 0.035);
    fgCol = vec3(0.240, 0.980, 0.540);
  } else if (id == 2) {
    bgCol = vec3(0.075, 0.045, 0.016);
    fgCol = vec3(1.000, 0.710, 0.220);
  } else if (id == 3) {
    bgCol = vec3(0.863, 0.075, 0.106);
    fgCol = vec3(1.000, 0.980, 0.950);
  } else if (id == 4) {
    bgCol = vec3(0.055, 0.055, 0.072);
    fgCol = vec3(0.972, 0.968, 0.952);
  } else {
    // Scene Color Tinted on deep obsidian terminal backing (subtle saturation boost for vivid terminal readability)
    bgCol = vec3(0.026, 0.030, 0.044);
    float lm = luma(sceneCol);
    vec3 vivid = max(mix(vec3(lm), sceneCol, 1.6), vec3(0.0));
    fgCol = clamp(vivid * 1.28 + 0.06, vec3(0.0), vec3(1.0));
  }
}

void main() {
  vec2 px = vUv * uRes;
  vec3 rawHere = tonemapScene(texture(uSceneColor, vUv).rgb);

  // Interactive LMB cursor magnetic ripple & reveal
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  float cursorDist = length((vUv - uCursor.xy) * aspect);
  float cursorRipple = sin(cursorDist * 38.0 - uTime * 8.0) * exp(-cursorDist * 5.0) * uCursor.z;
  float cursorBoost = exp(-cursorDist * 6.5) * uCursor.z;

  // =========================================================================
  // Mode 3: 1-Bit Ordered Bayer Dither Desktop (awesome-ai-art retro-os-pixel.glsl)
  // =========================================================================
  if (uMode == 3) {
    float fatPx = clamp(floor(uCellSize * 0.45 + 0.5), 1.0, 8.0);
    vec2 cell = floor(px / fatPx);
    vec2 cellUv = ((cell + 0.5) * fatPx) / uRes;

    vec3 cCol = tonemapScene(texture(uSceneColor, cellUv).rgb);
    float g = pow(clamp(luma(cCol) * 1.08 + cursorBoost * 0.22 + cursorRipple * 0.08, 0.0, 1.0), uContrast);

    // 4-neighbor depth + luminance silhouette ink border
    vec2 stepUv = vec2(fatPx) / uRes;
    float d0 = texture(uDepthTex, cellUv).r;
    float edge = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 off = i == 0 ? vec2(1.0, 0.0) : (i == 1 ? vec2(-1.0, 0.0) : (i == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0)));
      float dn = texture(uDepthTex, clamp(cellUv + off * stepUv, vec2(0.0), vec2(1.0))).r;
      float ln = luma(tonemapScene(texture(uSceneColor, clamp(cellUv + off * stepUv, vec2(0.0), vec2(1.0))).rgb));
      edge = max(edge, smoothstep(uEdgeThresh * 0.14, uEdgeThresh * 0.28, abs(dn - d0) * 18.0));
      edge = max(edge, smoothstep(uEdgeThresh * 1.15, uEdgeThresh * 1.85, abs(ln - g)) * 0.65);
    }

    float thresh = bayerThreshold(ivec2(cell), uBayerOrder);
    float bit = step(thresh, g) * (1.0 - step(0.5, edge));

    vec3 bgCol, fgCol;
    int effPal = uPalette == 0 ? 4 : uPalette;
    getPaletteColors(effPal, cCol, bgCol, fgCol);
    // In Scene Color mode (palette 0), use 1-bit monochrome Mac default or subtle tinted highlight
    if (uPalette == 0) {
      bgCol = vec3(0.052, 0.055, 0.072);
      fgCol = mix(vec3(0.96, 0.96, 0.94), cCol * 1.25 + 0.18, 0.42);
    }
    vec3 col = mix(bgCol, fgCol, bit);

    // Optional inner decode reveal when holding LMB
    if (uCursor.z > 0.01) {
      float inside = (1.0 - smoothstep(0.11, 0.12, cursorDist)) * uCursor.z;
      float ring = smoothstep(0.004, 0.001, abs(cursorDist - 0.115)) * uCursor.z;
      col = mix(col, rawHere, inside);
      col = mix(col, fgCol, ring);
    }
    fragColor = vec4(col, 1.0);
    return;
  }

  // =========================================================================
  // Mode 2: Editorial Scaled Typography (awesome-ai-art editorial-typography.glsl)
  // =========================================================================
  if (uMode == 2) {
    vec2 cellSz = vec2(uCellSize * 1.25, uCellSize * 1.40);
    vec2 cell = floor(px / cellSz);
    vec2 cellUv = ((cell + 0.5) * cellSz) / uRes;
    vec2 f = (px - (cell + 0.5) * cellSz) / cellSz; // [-0.5, 0.5]

    vec3 cCol = tonemapScene(texture(uSceneColor, cellUv).rgb);
    float lum = pow(clamp(luma(cCol) + cursorBoost * 0.25 + cursorRipple * 0.12, 0.0, 1.0), uContrast);
    float depth = texture(uDepthTex, cellUv).r;
    bool isObj = depth < 0.996;

    float t = isObj ? (0.28 + 0.94 * lum) : (0.14 + 0.35 * lum);
    float idx = mod(cell.x + cell.y * 2.0, 8.0);
    vec2 q = f / max(t, 0.08) * 0.92 + 0.5;

    float ink = 0.0;
    if (isObj || lum > 0.22) {
      if (all(greaterThan(q, vec2(0.02))) && all(lessThan(q, vec2(0.98)))) {
        vec2 atlasUv = vec2((idx + q.x) / 8.0, q.y);
        ink = texture(uEditorialAtlas, atlasUv).r;
      }
    } else {
      // Quiet editorial period dot in dark background regions
      ink = (1.0 - smoothstep(0.07, 0.12, length(f))) * 0.65;
    }

    vec3 bgCol, fgCol;
    int effPal = uPalette == 0 ? 3 : uPalette; // default Swiss Crimson for Editorial Typography
    getPaletteColors(effPal, cCol, bgCol, fgCol);
    if (uPalette == 3 || uPalette == 0) {
      // Darken red background slightly in deeper shadow regions
      bgCol = mix(vec3(0.70, 0.04, 0.09), vec3(0.90, 0.10, 0.13), smoothstep(0.05, 0.45, lum));
    }
    vec3 col = mix(bgCol, fgCol, smoothstep(0.32, 0.65, ink));

    if (uCursor.z > 0.01) {
      float ring = smoothstep(0.004, 0.001, abs(cursorDist - 0.13)) * uCursor.z;
      col = mix(col, fgCol, ring * 0.85);
    }
    fragColor = vec4(col, 1.0);
    return;
  }

  // =========================================================================
  // Modes 0 & 1: Edge-Aware Directional ASCII & Classic Luminance ASCII
  // =========================================================================
  vec2 cellSz = vec2(uCellSize, uCellSize * 1.15);
  vec2 cell = floor(px / cellSz);
  vec2 cellUv = ((cell + 0.5) * cellSz) / uRes;
  vec2 localUv = fract(px / cellSz);

  vec3 cCol = tonemapScene(texture(uSceneColor, cellUv).rgb);
  float lum = pow(clamp(luma(cCol) + cursorBoost * 0.28 + cursorRipple * 0.10, 0.0, 1.0), uContrast);

  // Compute Sobel gradient across neighboring cells for directional edge glyph substitution
  float glyphIdx = floor(clamp(lum, 0.0, 0.999) * 10.0);
  bool isEdgeGlyph = false;

  if (uMode == 0) {
    vec2 stepUv = cellSz * 0.65 / uRes;
    float tl = luma(tonemapScene(texture(uSceneColor, cellUv + vec2(-stepUv.x,  stepUv.y)).rgb));
    float tc = luma(tonemapScene(texture(uSceneColor, cellUv + vec2(      0.0,  stepUv.y)).rgb));
    float tr = luma(tonemapScene(texture(uSceneColor, cellUv + vec2( stepUv.x,  stepUv.y)).rgb));
    float ml = luma(tonemapScene(texture(uSceneColor, cellUv + vec2(-stepUv.x,       0.0)).rgb));
    float mr = luma(tonemapScene(texture(uSceneColor, cellUv + vec2( stepUv.x,       0.0)).rgb));
    float bl = luma(tonemapScene(texture(uSceneColor, cellUv + vec2(-stepUv.x, -stepUv.y)).rgb));
    float bc = luma(tonemapScene(texture(uSceneColor, cellUv + vec2(      0.0, -stepUv.y)).rgb));
    float br = luma(tonemapScene(texture(uSceneColor, cellUv + vec2( stepUv.x, -stepUv.y)).rgb));

    float gx = (-tl - 2.0 * ml - bl + tr + 2.0 * mr + br);
    float gy = (-bl - 2.0 * bc - br + tl + 2.0 * tc + tr);
    float mag = length(vec2(gx, gy));

    if (mag > uEdgeThresh) {
      isEdgeGlyph = true;
      // Tangent runs perpendicular to gradient: (-gy, gx)
      float ang = atan(gx, -gy); // [-PI, PI]
      float deg = mod(degrees(ang) + 180.0, 180.0);
      // Map edge direction to slots 10='|', 11='-', 12='/', 13='\'
      if (deg < 22.5 || deg >= 157.5) {
        glyphIdx = 11.0; // '-' horizontal edge
      } else if (deg < 67.5) {
        glyphIdx = 12.0; // '/' ascending edge
      } else if (deg < 112.5) {
        glyphIdx = 10.0; // '|' vertical edge
      } else {
        glyphIdx = 13.0; // '\' descending edge
      }
    }
  }

  vec2 atlasUv = vec2((glyphIdx + clamp(localUv.x, 0.02, 0.98)) / 14.0, clamp(localUv.y, 0.02, 0.98));
  float glyphAlpha = texture(uAsciiAtlas, atlasUv).r;

  vec3 bgCol, fgCol;
  getPaletteColors(uPalette, cCol, bgCol, fgCol);
  if (isEdgeGlyph && uPalette == 0) {
    fgCol = mix(fgCol, vec3(1.0, 0.94, 0.78), 0.35);
  }
  vec3 col = mix(bgCol, fgCol, glyphAlpha);

  // Optional subtle CRT phosphor scanline modulation
  if (uScanline > 0.01) {
    float scan = 0.88 + 0.12 * sin(px.y * PI * 1.0);
    col *= mix(1.0, scan, uScanline);
  }

  // Interactive LMB reveal lens
  if (uCursor.z > 0.01) {
    float inside = (1.0 - smoothstep(0.115, 0.128, cursorDist)) * uCursor.z;
    float ring = smoothstep(0.004, 0.001, abs(cursorDist - 0.122)) * uCursor.z;
    col = mix(col, rawHere, inside);
    col = mix(col, fgCol, ring);
  }

  fragColor = vec4(col, 1.0);
}
