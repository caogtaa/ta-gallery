precision highp float;
precision highp int;

in vec3 vLocalPos;
in vec3 vLocalNormal;
in vec2 vUv;
in float vIsland;

out vec4 fragColor;

uniform int uPassMode;       // 0 = bake UV island mask, 1 = splat 3D brush capsule into UV space
uniform vec3 uBrushPrev;     // stroke segment start in Kitsune local space
uniform vec3 uBrushCurr;     // stroke segment end in Kitsune local space
uniform vec3 uBrushNormal;   // hit surface normal in local space (prevents front-to-back bleed)
uniform float uBrushRadius;
uniform float uBrushHardness;
uniform int uBrushStyle;     // 0: Glowing Sakura Rune, 1: Sakura Blossom Ink, 2: Kintsugi Gold, 3: Eraser
uniform float uTime;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float distToSegment3D(vec3 p, vec3 a, vec3 b) {
  vec3 pa = p - a;
  vec3 ba = b - a;
  float h = clamp(dot(pa, ba) / max(1e-6, dot(ba, ba)), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  // Pass Mode 0: One-time bake of valid UV island coverage mask & island ID
  if (uPassMode == 0) {
    fragColor = vec4(1.0, vIsland / 6.0, 0.0, 1.0);
    return;
  }

  // Pass Mode 1: Real-time 3D Object-Space Capsule Splat directly onto UV texels!
  // Because distance is measured in true 3D object space, strokes cross UV seams seamlessly with zero distortion.
  float d3d = distToSegment3D(vLocalPos, uBrushPrev, uBrushCurr);
  if (d3d > uBrushRadius * 1.45) discard;

  // Normal facing guard: prevents thin ears or opposite sides of the torso from receiving backface bleed
  float facing = smoothstep(0.05, 0.42, dot(normalize(vLocalNormal), normalize(uBrushNormal)));
  if (facing <= 0.001) discard;

  float n = noise3(vLocalPos * 14.0 + vec3(0.0, uTime * 0.1, 0.0));
  float nFine = noise3(vLocalPos * 32.0 + 4.7);

  if (uBrushStyle == 3) {
    // Eraser: overwrites existing paint with transparent (handled via blend state)
    float eraseMask = (1.0 - smoothstep(uBrushRadius * 0.5, uBrushRadius, d3d)) * facing;
    fragColor = vec4(0.0, 0.0, 0.0, eraseMask);
    return;
  }

  vec3 col = vec3(1.0);
  float alpha = 0.0;

  if (uBrushStyle == 0) {
    // Style 0: Glowing Sakura Talisman Rune (hot white-gold core + fiery vermilion halo matching #08)
    float rNorm = d3d / max(1e-4, uBrushRadius);
    float core = 1.0 - smoothstep(0.18, 0.56, rNorm);
    float mid = 1.0 - smoothstep(0.35, 0.92, rNorm);
    float halo = 1.0 - smoothstep(0.55, 1.38, rNorm);
    vec3 vermilion = vec3(1.0, 0.24, 0.10);
    vec3 goldCore = vec3(1.0, 0.92, 0.62);
    col = mix(vermilion, goldCore, core * 0.90);
    // Encode emissive boost cleanly in alpha (alpha > 0.5 triggers glowing rune emission in 3D material!)
    alpha = clamp((mid * 0.88 + halo * 0.45) * facing, 0.0, 1.0);
  } else if (uBrushStyle == 1) {
    // Style 1: Night Sakura Blossom Pigment (vivid magenta-pink ink with organic bristle edge)
    float rWarp = d3d + (n - 0.5) * uBrushRadius * 0.28;
    float edge = 1.0 - smoothstep(uBrushRadius * uBrushHardness * 0.65, uBrushRadius, rWarp);
    vec3 deepSakura = vec3(0.86, 0.16, 0.48);
    vec3 petalPink = vec3(1.0, 0.58, 0.78);
    col = mix(deepSakura, petalPink, smoothstep(0.32, 0.78, nFine));
    alpha = clamp(edge * 0.92 * facing, 0.0, 1.0);
  } else {
    // Style 2: Kintsugi Molten Gold Filigree
    float rWarp = d3d + (n - 0.5) * uBrushRadius * 0.18;
    float edge = 1.0 - smoothstep(uBrushRadius * 0.55, uBrushRadius * 0.95, rWarp);
    col = mix(vec3(0.86, 0.62, 0.14), vec3(1.0, 0.93, 0.58), nFine * 0.7 + 0.3);
    alpha = clamp(edge * 0.95 * facing, 0.0, 1.0);
  }

  if (alpha <= 0.005) discard;
  fragColor = vec4(col, alpha);
}
