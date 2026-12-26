precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uGbuf;
uniform sampler2D uSilMip;
uniform vec2 uRes;        // Full-res G-Buffer size in pixels
uniform vec2 uMipRes;     // Half-res mip pyramid base size in pixels
uniform float uUnit;      // Pixels per design unit (height / 600)
uniform float uTime;
uniform vec3 uViewLightDir;

uniform float uContourFreq;
uniform float uRippleSpeed;
uniform float uRippleSpread;
uniform float uInteriorFreq;
uniform float uLineWidth;
uniform float uOutlineStrength;
uniform int uPalette;
uniform int uDebugMode;

// Interactive LMB sonar/beacon pulse state (in UV space)
uniform vec2 uPulseUv;
uniform float uPulseAge;    // Seconds since last pulse trigger (negative = inactive)
uniform float uPointerDown; // 1.0 while dragging LMB, 0.0 otherwise

out vec4 fragColor;

// 9-tap binomial 3x3 tent filter at a chosen mip level (exact softMask technique from awesome-ai-art).
// Reading coarse mip levels with a single bilinear tap leaks blocky square grid seams;
// 9 cached taps with [1,2,1]x[1,2,1]/16 weights reconstruct a silky isotropic approximate 2D SDF.
float softMask9Tap(vec2 uv, float lodDesign) {
  // Adjust LOD for half-res mip base relative to design-unit scale
  float mipScale = uMipRes.y / 600.0;
  float lod = max(lodDesign + log2(max(mipScale, 0.01)), 0.0);
  vec2 d = exp2(lod) * 0.62 / uMipRes;
  float acc = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      float w = float((2 - abs(x)) * (2 - abs(y)));
      vec2 sampleUv = clamp(uv + vec2(float(x), float(y)) * d, vec2(0.001), vec2(0.999));
      acc += textureLod(uSilMip, sampleUv, lod).r * w;
    }
  }
  return acc * 0.0625; // / 16.0
}

// Naive 1-tap bilinear mip lookup for side-by-side artifact comparison in diagnostic mode
float softMask1Tap(vec2 uv, float lodDesign) {
  float mipScale = uMipRes.y / 600.0;
  float lod = max(lodDesign + log2(max(mipScale, 0.01)), 0.0);
  return textureLod(uSilMip, clamp(uv, vec2(0.001), vec2(0.999)), lod).r;
}

float evalApproxSdf(vec2 uv, bool singleTap) {
  float s = uRippleSpread;
  float l7 = 6.2 + s * 1.15;
  float l6 = 5.2 + s * 0.95;
  float l5 = 4.2 + s * 0.72;
  float l4 = 3.2 + s * 0.48;
  if (singleTap) {
    return softMask1Tap(uv, l7) * 0.30
         + softMask1Tap(uv, l6) * 0.30
         + softMask1Tap(uv, l5) * 0.25
         + softMask1Tap(uv, l4) * 0.15;
  }
  return softMask9Tap(uv, l7) * 0.30
       + softMask9Tap(uv, l6) * 0.30
       + softMask9Tap(uv, l5) * 0.25
       + softMask9Tap(uv, l4) * 0.15;
}

// Smooth radial beacon + expanding shockwave ring from LMB click/drag that organically merges with silhouette SDF
float evalInteractiveField(vec2 uv) {
  if (uPulseAge < 0.0 && uPointerDown < 0.5) return 0.0;
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 delta = (uv - uPulseUv) * vec2(aspect, 1.0);
  float dist = length(delta);

  float field = 0.0;
  // Live soft beacon while holding LMB: merges seamlessly with silhouette contours like metaballs
  if (uPointerDown > 0.5) {
    field += exp(-dist * dist * 24.0) * 0.72;
  }
  // Expanding sonar pulse wave after click/tap
  if (uPulseAge >= 0.0 && uPulseAge < 2.8) {
    float radius = uPulseAge * 0.42;
    float fade = exp(-uPulseAge * 1.15);
    float ring = exp(-pow((dist - radius) * 14.0, 2.0)) * fade;
    float core = exp(-dist * dist * 26.0) * exp(-uPulseAge * 2.4) * 0.65;
    field += (ring * 0.52 + core);
  }
  return field;
}

vec3 turboHeatmap(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.11, 0.07, 0.24);
  vec3 c1 = vec3(0.08, 0.45, 0.78);
  vec3 c2 = vec3(0.14, 0.78, 0.55);
  vec3 c3 = vec3(0.95, 0.76, 0.16);
  vec3 c4 = vec3(0.96, 0.24, 0.14);
  if (t < 0.25) return mix(c0, c1, t * 4.0);
  if (t < 0.50) return mix(c1, c2, (t - 0.25) * 4.0);
  if (t < 0.75) return mix(c2, c3, (t - 0.50) * 4.0);
  return mix(c3, c4, (t - 0.75) * 4.0);
}

void getPalette(int idx, out vec3 bg, out vec3 dark, out vec3 pale, out vec3 accent) {
  if (idx == 1) {
    // Tactical Sonar
    bg = vec3(0.045, 0.095, 0.155);
    dark = vec3(0.025, 0.055, 0.095);
    pale = vec3(0.24, 0.96, 0.84);
    accent = vec3(0.85, 0.99, 0.97);
  } else if (idx == 2) {
    // Arcane Pulse
    bg = vec3(0.11, 0.055, 0.19);
    dark = vec3(0.055, 0.028, 0.11);
    pale = vec3(0.97, 0.76, 0.36);
    accent = vec3(1.0, 0.93, 0.76);
  } else if (idx == 3) {
    // Swiss Editorial
    bg = vec3(0.955, 0.93, 0.885);
    dark = vec3(0.085, 0.075, 0.07);
    pale = vec3(0.86, 0.27, 0.15);
    accent = vec3(0.085, 0.075, 0.07);
  } else {
    // Classic Creative Coding (awesome-ai-art burnt orange / deep plum / warm cream)
    bg = vec3(1.0, 0.38, 0.17);
    dark = vec3(0.17, 0.05, 0.10);
    pale = vec3(1.0, 0.90, 0.80);
    accent = vec3(1.0, 0.96, 0.91);
  }
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec4 g = texture(uGbuf, vUv);
  float mask = g.a;
  float invMask = 1.0 / max(mask, 1e-3);
  vec2 nxy = mask > 0.02 ? (g.rg * invMask) * 2.0 - 1.0 : vec2(0.0);
  // Clamp xy radius slightly below 1 so MSAA edge samples keep well-defined z
  float xy2 = dot(nxy, nxy);
  if (xy2 > 0.99) nxy *= inversesqrt(xy2) * 0.995;
  vec3 viewNormal = normalize(vec3(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.02))));
  float partId = clamp(g.b * invMask, 0.0, 1.0);

  vec3 bg, dark, pale, accent;
  getPalette(uPalette, bg, dark, pale, accent);

  // Evaluate multi-octave mip-blurred silhouette SDF field
  bool useSingleTap = (uDebugMode == 2 && vUv.x > 0.5);
  float fSil = evalApproxSdf(vUv, useSingleTap);
  float fPulse = evalInteractiveField(vUv);
  // Smooth union saturating combination so pulse rings organically fuse into the silhouette field
  float f = clamp(fSil + fPulse * (1.0 - fSil * 0.55), 0.0, 1.0);

  // Animated outward-rippling iso-contours with fwidth screen-space anti-aliasing
  float v = f * uContourFreq - uTime * uRippleSpeed;
  float w = clamp(fwidth(v), 1e-4, 0.45);
  float halfDuty = clamp(uLineWidth, 0.06, 0.44);
  float line = smoothstep(halfDuty + w, halfDuty - w, abs(fract(v) - 0.5));

  // Fade outer contours smoothly toward background at the far tail of the mip field
  float fadeAlpha = smoothstep(0.42, 0.015, f) * 0.86;
  vec3 outerCol = mix(bg, mix(pale, bg, fadeAlpha), line);

  // Subtle highlight boost where interactive pulse is active
  if (fPulse > 0.02) {
    outerCol = mix(outerCol, accent, clamp(fPulse * line * 0.45, 0.0, 0.45));
  }

  // Interior normal-guided contour stripes (slowly turning direction blended with global sun light)
  vec3 orbitDir = normalize(vec3(cos(uTime * 0.25), 0.75, sin(uTime * 0.25) * 0.4 + 0.4));
  vec3 stripeDir = normalize(mix(orbitDir, normalize(uViewLightDir), 0.42));
  float u = dot(viewNormal, stripeDir) * uInteriorFreq + partId * 1.15;
  float wu = clamp(fwidth(u), 1e-4, 0.45);
  float stripe = smoothstep(0.25 - wu, 0.25 + wu, abs(fract(u) - 0.5));
  vec3 interiorCol = mix(dark, pale, stripe);

  // Crisp graphic silhouette rim line around coverage boundary
  float silhouetteEdge = 4.0 * mask * (1.0 - mask);
  float rimFactor = clamp(silhouetteEdge * 1.45 * uOutlineStrength, 0.0, 1.0);

  float inside = smoothstep(0.38, 0.62, mask);
  vec3 finalCol = mix(outerCol, interiorCol, inside);
  finalCol = mix(finalCol, dark, rimFactor * (1.0 - inside * 0.4));

  // Very subtle editorial paper/screen micro-texture so large flat areas stay rich
  float grain = (hash21(floor(gl_FragCoord.xy)) - 0.5) * 0.018;
  finalCol = clamp(finalCol + grain, 0.0, 1.0);

  // Diagnostic Views
  if (uDebugMode == 1) {
    // Approximate 2D SDF field heatmap + iso-contour ticks
    vec3 heat = turboHeatmap(f);
    float ticks = smoothstep(0.06 + w, 0.06 - w, abs(fract(f * uContourFreq) - 0.5));
    vec3 outHeat = mix(heat, vec3(1.0), ticks * 0.55);
    outHeat = mix(outHeat, vec3(0.06, 0.07, 0.09), inside * 0.85);
    outHeat = mix(outHeat, vec3(1.0), rimFactor);
    fragColor = vec4(outHeat, 1.0);
    return;
  }

  if (uDebugMode == 2) {
    // Left half: 9-tap binomial softMask; Right half: 1-tap bilinear textureLod (exposes square mip grid!)
    float divider = smoothstep(2.0 / uRes.x, 0.0, abs(vUv.x - 0.5));
    vec3 splitCol = mix(finalCol, vec3(0.18, 0.95, 1.0), divider);
    fragColor = vec4(splitCol, 1.0);
    return;
  }

  if (uDebugMode == 3) {
    // Pure exterior iso-contour ripples mask (interior darkened to isolate outer wave propagation)
    vec3 pure = mix(outerCol, dark * 0.75, inside);
    pure = mix(pure, pale, rimFactor * 0.9);
    fragColor = vec4(pure, 1.0);
    return;
  }

  if (uDebugMode == 4) {
    // G-Buffer visualization: view-space normal RGB inside silhouette + part ID tint strip
    vec3 nVis = viewNormal * 0.5 + 0.5;
    vec3 partTint = mix(vec3(0.25, 0.65, 1.0), vec3(1.0, 0.45, 0.25), partId);
    vec3 gVis = mix(vec3(0.07, 0.08, 0.11), mix(nVis, partTint, 0.28), inside);
    gVis = mix(gVis, vec3(1.0), rimFactor * 0.75);
    fragColor = vec4(gVis, 1.0);
    return;
  }

  fragColor = vec4(finalCol, 1.0);
}
