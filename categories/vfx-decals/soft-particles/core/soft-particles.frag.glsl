#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
in float vViewDepth;
in float vLifeAlpha;
in float vTintMix;
in float vPhase;

uniform sampler2D uNoiseTex;
uniform sampler2D uSceneDepth;
uniform vec4 uViewportRect; // (x, y, width, height) in physical pixels
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform float uSoftDistance;
uniform float uOpacity;
uniform int uFadeMode;      // 0 = Hard Cut (0-RT baseline), 1 = Linear Depth Fade, 2 = NVIDIA S-Curve Soft Fade
uniform int uShowOverdraw;  // 1 = Additive overdraw heatmap visualizing mobile fill-rate stacking

out vec4 fragColor;

// Linearize OpenGL/WebGL2 [0..1] depth (PORTING NOTE: Unity URP uses LinearEyeDepth(raw, _ZBufferParams)!)
float linearizeDepth(float rawDepth) {
  float ndcZ = rawDepth * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(1e-5, (uFar + uNear - ndcZ * (uFar - uNear)));
}

// NVIDIA GPU Gems 3 Contrast S-Curve (smooth C1 derivative at both 0 and 1 -> zero visible banding!)
float contrastSCurve(float x, float power) {
  float t = clamp(x, 0.0, 1.0);
  float side = (t < 0.5) ? t : (1.0 - t);
  float curve = 0.5 * pow(2.0 * side, power);
  return (t < 0.5) ? curve : (1.0 - curve);
}

void main() {
  if (uShowOverdraw == 1) {
    // Each rendered billboard fragment adds a warm pulse -> reveals stacked transparent overdraw cost!
    fragColor = vec4(0.14, 0.055, 0.015, 1.0);
    return;
  }

  // Procedural billowy smoke & ember mist density from radial falloff + scrolling fBM noise
  vec2 centered = vUv * 2.0 - 1.0;
  float r = length(centered);
  if (r > 1.0) discard;

  float n1 = texture(uNoiseTex, vUv * 1.15 + vec2(uTime * 0.06, -uTime * 0.09) + vPhase).r;
  float n2 = texture(uNoiseTex, vUv * 2.10 + vec2(-uTime * 0.08, uTime * 0.05) - vPhase * 1.7).b;
  float radial = smoothstep(1.0, 0.14, r);
  float puff = clamp(radial * (0.62 + n1 * 0.52 + n2 * 0.24 - 0.18), 0.0, 1.0);

  // Hardware depth intersection fade (Soft Particles!)
  float depthFade = 1.0;
  if (uFadeMode > 0) {
    vec2 screenUv = clamp((gl_FragCoord.xy - uViewportRect.xy) / max(uViewportRect.zw, vec2(1.0)), 0.001, 0.999);
    float rawSceneDepth = texture(uSceneDepth, screenUv).r;
    bool isSky = rawSceneDepth >= 0.99995;
    float sceneEyeZ = linearizeDepth(rawSceneDepth);
    float delta = isSky ? 20.0 : (sceneEyeZ - vViewDepth);
    float x = clamp(delta / max(0.05, uSoftDistance), 0.0, 1.0);
    depthFade = (uFadeMode == 2) ? contrastSCurve(x, 2.2) : x;
  }

  // Warm glowing forge embers near brazier + cool arcane turquoise mist around stairs/pillars
  vec3 warmSmoke = mix(vec3(0.32, 0.24, 0.22), vec3(1.0, 0.58, 0.22), smoothstep(0.35, 0.95, puff) * 0.72);
  vec3 coolMist  = mix(vec3(0.16, 0.34, 0.46), vec3(0.45, 0.88, 1.0), smoothstep(0.25, 0.92, puff) * 0.65);
  vec3 col = mix(warmSmoke, coolMist, vTintMix);

  // Subtle top-lit volumetric rim cue
  float topLit = 0.78 + 0.32 * vUv.y;
  col *= topLit;

  float alpha = clamp(puff * vLifeAlpha * depthFade * uOpacity, 0.0, 0.96);
  fragColor = vec4(col, alpha);
}
