#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uGbuf;       // rg: viewNormal.xy * 0.5 + 0.5, b: height, a: mask
uniform sampler2D uShadowTex;  // g: planar ground shadow (mipmapped for soft blur)
uniform vec2 uRes;             // viewport logical/physical pixel size
uniform float uUnit;           // design unit scale (height / 600.0)
uniform vec3 uViewLightDir;    // directional light in view space
uniform float uDotCell;        // halftone cell size in design units (default 7.5)
uniform float uMisregister;    // plate misregistration magnitude in design units (default 4.0)
uniform vec2 uManualShift;     // LMB interactive drum shift in design units
uniform float uPaperGrain;     // paper fiber & ink roughness (0..1)
uniform float uKnockout;       // under-color knockout strength (0 = pure overprint, 1 = knockout)
uniform float uSunRadius;      // yellow sun disc radius in design units
uniform int uPalette;          // 0 = Classic Riso (Y/Pink/Blue), 1 = Poster (Sun/Scarlet/Indigo), 2 = Botanical (Mint/Coral/Forest), 3 = CMYK
uniform int uDebugMode;        // 0 = Full 3-Ink, 1 = Plate 1 (Pink), 2 = Plate 2 (Blue+Shadow), 3 = Base (Sun+Paper), 4 = Registration Overlay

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

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

struct Surf {
  vec3 n;
  float mask;
  float height;
};

Surf sampleSurf(vec2 p) {
  vec2 uv = clamp(p * uUnit / uRes, vec2(0.0), vec2(1.0));
  vec4 a = texture(uGbuf, uv);
  Surf s;
  s.mask = a.a;
  float m = max(a.a, 1e-3);
  vec2 xy = a.a > 0.02 ? (a.rg / m) * 2.0 - 1.0 : vec2(0.0);
  s.n = normalize(vec3(xy, sqrt(max(1.0 - dot(xy, xy), 0.02))));
  s.height = a.b / m;
  return s;
}

// 9-tap mip-blurred soft ground shadow (prevents bilinear blockiness on low mip levels)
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
  return clamp(0.10 + 0.78 * d + 0.26 * spec, 0.0, 1.0);
}

// Rotated halftone screen with area-preserving dot radius and fwidth anti-aliasing
float halftoneDots(vec2 p, float angleRad, float cell, float ink) {
  if (ink <= 0.004) return 0.0;
  vec2 q = (rot2(angleRad) * p) / max(cell, 2.0);
  vec2 f = fract(q) - 0.5;
  float dist = length(f);
  float r = sqrt(clamp(ink, 0.0, 1.0)) * 0.74;
  float fw = max(fwidth(dist) * 1.15, 0.055);
  return (1.0 - smoothstep(r - fw, r + fw, dist)) * smoothstep(0.004, 0.03, ink);
}

void getPalette(int id, out vec3 paper, out vec3 inkBase, out vec3 inkMid, out vec3 inkDark) {
  if (id == 1) {
    // Vintage Poster: Warm Ivory + Sunflower + Scarlet + Deep Indigo
    paper   = vec3(0.960, 0.938, 0.875);
    inkBase = vec3(0.990, 0.780, 0.140);
    inkMid  = vec3(0.930, 0.210, 0.180);
    inkDark = vec3(0.110, 0.170, 0.440);
  } else if (id == 2) {
    // Botanical Risograph: Cream + Mint Aqua + Bright Coral + Hunter Green
    paper   = vec3(0.962, 0.950, 0.905);
    inkBase = vec3(0.320, 0.830, 0.760);
    inkMid  = vec3(0.980, 0.340, 0.240);
    inkDark = vec3(0.080, 0.360, 0.280);
  } else if (id == 3) {
    // CMYK Process Print: Bright White Paper + Yellow + Magenta + Cyan
    paper   = vec3(0.975, 0.972, 0.955);
    inkBase = vec3(1.000, 0.900, 0.100);
    inkMid  = vec3(0.950, 0.120, 0.540);
    inkDark = vec3(0.040, 0.580, 0.880);
  } else {
    // Classic awesome-ai-art Risograph: Cream Paper + Sun Yellow + Fluo Pink + Federal Blue
    paper   = vec3(0.965, 0.945, 0.895);
    inkBase = vec3(1.000, 0.820, 0.120);
    inkMid  = vec3(1.000, 0.280, 0.560);
    inkDark = vec3(0.060, 0.330, 0.720);
  }
}

void main() {
  vec2 p = vUv * uRes / max(uUnit, 0.5);
  vec2 sz = uRes / max(uUnit, 0.5);
  vec2 center = sz * 0.5;

  vec3 paper, inkBase, inkMid, inkDark;
  getPalette(uPalette, paper, inkBase, inkMid, inkDark);

  // Uncoated cotton paper fiber & Risograph soy-ink mottling
  float nCoarse = vnoise(p * 0.85);
  float nFine = hash21(floor(p * 1.35)) - 0.5;
  float fiber = vnoise(vec2(p.x * 0.14, p.y * 1.45)) - 0.5;
  float grain = mix(1.0, 0.82 + 0.18 * nCoarse + 0.11 * nFine + 0.05 * fiber, uPaperGrain);
  vec3 paperBase = paper * mix(1.0, 0.975 + 0.035 * nCoarse + 0.02 * fiber, uPaperGrain);

  // Plate 0 (Base): Graphic yellow sun disc behind the teapot
  vec2 sunCenter = vec2(center.x, center.y + 24.0);
  float sunEdge = max(fwidth(length(p - sunCenter)), 1.4);
  float sunMask = 1.0 - smoothstep(uSunRadius - sunEdge, uSunRadius + sunEdge, length(p - sunCenter));

  // Plate 1 (Mid / Fluo Pink) & Plate 2 (Dark / Federal Blue) independent drum offsets
  vec2 offMid = vec2(1.0, -0.75) * uMisregister + uManualShift;
  vec2 offDark = vec2(-0.75, 0.55) * uMisregister - uManualShift * 0.65;
  vec2 pMid = p + offMid;
  vec2 pDark = p + offDark;

  Surf sMid = sampleSurf(pMid);
  Surf sDark = sampleSurf(pDark);

  float toneMid = evalTone(sMid);
  float toneDark = evalTone(sDark);

  // Separation curves: Pink carries midtones+body, Blue anchors core shadows + soft ground shadow
  float midInk = sMid.mask * smoothstep(1.02, 0.12, toneMid) * 1.06;
  float groundSh = softShadow(pDark, 2.0);
  float darkInk = sDark.mask * smoothstep(0.58, 0.06, toneDark) * 1.12
                + (1.0 - sDark.mask) * groundSh * 0.78;

  // Classic anti-moiré screen angles: 15 deg (0.2618 rad) for Pink, 75 deg (1.309 rad) for Blue
  float dotMid = halftoneDots(pMid, 0.2618, uDotCell, midInk) * grain;
  float dotDark = halftoneDots(pDark, 1.3090, uDotCell, darkInk) * grain;

  vec3 col = paperBase;

  if (uDebugMode == 1) {
    // Plate 1 isolation (Fluorescent Pink stencil drum)
    col *= mix(vec3(1.0), inkMid, dotMid);
  } else if (uDebugMode == 2) {
    // Plate 2 isolation (Federal Blue + cast shadow drum)
    col *= mix(vec3(1.0), inkDark, dotDark);
  } else if (uDebugMode == 3) {
    // Base plate isolation (Yellow sun disc + cotton paper)
    col *= mix(vec3(1.0), inkBase, sunMask * grain);
  } else if (uDebugMode == 4) {
    // Registration misalignment diagnostic overlay (highlights offset fringes between drums)
    Surf sRef = sampleSurf(p);
    float edgeRef = abs(sRef.mask - sMid.mask) + abs(sRef.mask - sDark.mask);
    col = mix(vec3(0.95, 0.93, 0.89), vec3(0.18, 0.20, 0.24), sRef.mask * 0.25);
    col = mix(col, inkMid, clamp(abs(sMid.mask - sRef.mask) * 1.4, 0.0, 1.0));
    col = mix(col, inkDark, clamp(abs(sDark.mask - sRef.mask) * 1.4, 0.0, 1.0));
    col = mix(col, vec3(0.98, 0.76, 0.08), clamp(edgeRef * 0.45, 0.0, 1.0) * sunMask);
  } else {
    // Full 3-ink subtractive multiply overprint with controllable under-color knockout
    col *= mix(vec3(1.0), inkBase, sunMask * grain);
    float knock = sDark.mask * (1.0 - sunMask * 0.55) * uKnockout;
    col = mix(col, paperBase, knock * 0.9);
    col *= mix(vec3(1.0), inkMid, dotMid);
    col *= mix(vec3(1.0), inkDark, dotDark);
  }

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
