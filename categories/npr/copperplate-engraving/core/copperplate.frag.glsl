#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uGbuf;       // rg: viewNormal.xy * 0.5 + 0.5, b: linearDepth, a: mask
uniform sampler2D uShadowTex;  // g: mipmapped planar cast shadow
uniform vec2 uRes;
uniform float uUnit;
uniform float uTime;
uniform vec3 uViewLightDir;
uniform float uLinePitch;      // engraving line spacing in design units (default 4.6)
uniform float uNormalBend;     // surface normal line-warping strength (default 34.0)
uniform float uCrossHatch;     // shadow cross-hatching intensity (0..1)
uniform float uBoilFps;        // quantized line-boil cadence (0, 6, 8, 12, 24, 60)
uniform float uBoilAmp;        // hand wobble amplitude in design units (default 2.0)
uniform float uRimWidth;       // 8-tap burin silhouette contour radius (default 1.8)
uniform vec3 uLoupe;           // xy in design units, z = active strength 0..1
uniform int uPalette;          // 0 = Cobalt/Cream, 1 = Dürer Parchment/Ink, 2 = Pine/Ivory, 3 = Oxblood/Cream
uniform int uDebugMode;        // 0 = Full, 1 = Primary Lines, 2 = Shadow Cross-Hatch, 3 = 8-Tap Contour, 4 = Line Boil Warp Field

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

struct Surf {
  vec3 n;
  float depth;
  float mask;
};

Surf sampleSurf(vec2 p) {
  vec2 uv = clamp(p * uUnit / uRes, vec2(0.0), vec2(1.0));
  vec4 a = texture(uGbuf, uv);
  Surf s;
  s.mask = a.a;
  float m = max(a.a, 1e-3);
  vec2 xy = a.a > 0.02 ? (a.rg / m) * 2.0 - 1.0 : vec2(0.0);
  s.n = normalize(vec3(xy, sqrt(max(1.0 - dot(xy, xy), 0.02))));
  s.depth = a.b / m;
  return s;
}

float softShadow(vec2 p, float lod) {
  float mLod = max(lod + log2(max(uUnit, 0.5)), 0.0);
  vec2 uv = p * uUnit / uRes;
  vec2 d = exp2(mLod) * 0.62 / uRes;
  float sum = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      float w = float((2 - abs(x)) * (2 - abs(y)));
      vec2 suv = clamp(uv + vec2(float(x), float(y)) * d, vec2(0.0), vec2(1.0));
      sum += textureLod(uShadowTex, suv, mLod).g * w;
    }
  }
  return sum / 16.0;
}

float evalTone(Surf s) {
  vec3 L = normalize(uViewLightDir);
  float d = max(dot(s.n, L), 0.0);
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(s.n, H), 0.0), 18.0);
  return clamp(0.10 + 0.78 * d + 0.25 * spec, 0.0, 1.0);
}

// Variable-width engraving burin stroke with derivative anti-aliasing
float burinLine(float v, float width) {
  float dist = abs(fract(v) - 0.5) * 2.0;
  float fw = clamp(fwidth(v) * 1.15, 0.12, 0.42);
  return 1.0 - smoothstep(width - fw, width + fw, dist);
}

void getPalette(int id, out vec3 plateCol, out vec3 strokeCol) {
  if (id == 1) {
    // Classical Albrecht Dürer Etching (Iron-gall ink on warm antique parchment — inverted polarity!)
    plateCol  = vec3(0.115, 0.098, 0.085);
    strokeCol = vec3(0.955, 0.918, 0.835);
  } else if (id == 2) {
    // Prussian Pine Engraving (Deep forest teal plate + warm ivory lines)
    plateCol  = vec3(0.045, 0.220, 0.195);
    strokeCol = vec3(0.968, 0.942, 0.865);
  } else if (id == 3) {
    // Venetian Oxblood Woodcut (Deep crimson plate + warm cream lines)
    plateCol  = vec3(0.365, 0.075, 0.095);
    strokeCol = vec3(0.975, 0.935, 0.855);
  } else {
    // Classic awesome-ai-art Cobalt Copperplate (#13299e cobalt + #faf1d9 cream)
    plateCol  = vec3(0.075, 0.160, 0.620);
    strokeCol = vec3(0.980, 0.945, 0.850);
  }
}

void main() {
  vec2 p = vUv * uRes / max(uUnit, 0.5);
  vec2 sz = uRes / max(uUnit, 0.5);

  // Quantized temporal line boil ("shoot on threes" at 8 fps by default)
  float k = uBoilFps > 0.5 ? floor(uTime * uBoilFps) : 0.0;
  vec2 boilOffset = uBoilAmp > 0.001
    ? (vec2(vnoise(p * 0.05 + k * 3.7), vnoise(p * 0.05 - k * 2.3)) - 0.5) * uBoilAmp
    : vec2(0.0);
  vec2 q = p + boilOffset;

  // Interactive engraver's loupe (LMB drag): locally refines burin pitch and highlights contrast
  float loupeDist = length(p - uLoupe.xy);
  float loupeMask = (1.0 - smoothstep(78.0, 92.0, loupeDist)) * uLoupe.z;
  float loupeRing = smoothstep(2.4, 0.8, abs(loupeDist - 85.0)) * uLoupe.z;
  float pitch = uLinePitch * mix(1.0, 0.72, loupeMask);

  Surf s = sampleSurf(q);
  float t = evalTone(s);
  t = clamp(mix(t, smoothstep(0.06, 0.94, t), loupeMask * 0.65), 0.0, 1.0);

  // Engraved background sky clouds (upper) & tabletop grain + cast shadow (lower)
  float sky = vnoise(vec2(p.x * 0.006 + uTime * 0.05, p.y * 0.018)) * 0.7
            + vnoise(vec2(p.x * 0.02, p.y * 0.05)) * 0.3;
  float bgw = p.y / sz.y > 0.31
    ? 0.05 + 0.62 * smoothstep(0.42, 0.78, sky)
    : 0.22 + 0.30 * vnoise(p * vec2(0.02, 0.30));
  float bgLines = burinLine(q.y / (pitch * 1.17), bgw * (1.0 - softShadow(q, 1.5)));

  // Primary normal-guided variable-width copperplate burin lines
  float along = (q.y - s.n.y * uNormalBend + s.n.x * s.n.x * uNormalBend * 0.29) / pitch;
  float primary = burinLine(along, 0.06 + 0.86 * smoothstep(0.12, 0.95, t));

  // Secondary cross-hatching cuts carved into dark shadow pockets
  float crossCoord = (q.x + s.n.x * uNormalBend * 0.76 + q.y * 0.5) / (pitch * 1.13);
  float crossCut = burinLine(crossCoord, 0.92 - 0.75 * smoothstep(0.42, 0.12, t));
  float crossMod = mix(1.0, mix(crossCut, 1.0, smoothstep(0.20, 0.45, t)), uCrossHatch);

  // 8-tap silhouette & interior depth-crease burin contour
  float rim = 0.0;
  if (uRimWidth > 0.05) {
    for (int i = 0; i < 8; i++) {
      float ang = float(i) * 0.78539816;
      Surf nb = sampleSurf(q + vec2(cos(ang), sin(ang)) * uRimWidth);
      float maskEdge = abs(nb.mask - s.mask);
      float depthEdge = s.mask > 0.5 && nb.mask > 0.5 ? smoothstep(0.06, 0.16, abs(nb.depth - s.depth)) * 0.85 : 0.0;
      rim = max(rim, max(maskEdge, depthEdge));
    }
  }
  float contour = smoothstep(0.30, 0.70, rim);

  vec3 plateCol, strokeCol;
  getPalette(uPalette, plateCol, strokeCol);

  float objMask = smoothstep(0.40, 0.60, s.mask);
  float ink = 0.0;

  if (uDebugMode == 1) {
    // Primary variable-width burin strokes only
    ink = mix(0.08, primary, objMask);
    fragColor = vec4(mix(plateCol, strokeCol, ink), 1.0);
    return;
  } else if (uDebugMode == 2) {
    // Shadow cross-hatching isolation
    ink = mix(0.06, 1.0 - crossMod, objMask);
    fragColor = vec4(mix(plateCol, strokeCol, ink), 1.0);
    return;
  } else if (uDebugMode == 3) {
    // 8-tap silhouette & crease contour isolation
    fragColor = vec4(mix(plateCol * 0.55, strokeCol, contour), 1.0);
    return;
  } else if (uDebugMode == 4) {
    // Quantized line-boil displacement vector field visualization
    vec2 normOff = clamp(boilOffset / max(uBoilAmp, 0.5) + 0.5, 0.0, 1.0);
    vec3 warpVis = vec3(normOff.x, normOff.y, 0.35 + 0.45 * objMask);
    warpVis = mix(warpVis, strokeCol, contour * 0.75);
    fragColor = vec4(warpVis, 1.0);
    return;
  }

  ink = mix(bgLines, primary * crossMod, objMask);
  ink = max(ink, contour);
  vec3 col = mix(plateCol, strokeCol, clamp(ink, 0.0, 1.0));
  float outerDarkRing = smoothstep(4.2, 2.2, abs(loupeDist - 85.0)) * uLoupe.z;
  col = mix(col, plateCol * 0.65, outerDarkRing * 0.85);
  col = mix(col, strokeCol, loupeRing * 0.95);
  fragColor = vec4(col, 1.0);
}
