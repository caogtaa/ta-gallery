#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
in float vViewDepth;

uniform sampler2D uSceneColor;
uniform sampler2D uSceneDepth;
uniform sampler2D uNoiseTex;
uniform vec4 uViewportRect; // (x, y, width, height) in physical pixels
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform float uDistortStrength;
uniform float uChromaticDispersion;
uniform float uPulsePhase;       // [0..1] shockwave expansion cycle
uniform int uShapeType;          // 0 = Rising Forge Heat Haze Plume, 1 = Expanding Arcane Shockwave Ring
uniform int uDepthGuard;         // 1 = Reject foreground occluder bleed, 0 = Naive unguarded distortion
uniform int uShowDebugVector;    // 1 = Visualize screen-space RG UV displacement vectors

out vec4 fragColor;

// Linearize OpenGL/WebGL2 [0..1] depth (PORTING NOTE: Use LinearEyeDepth in Unity URP!)
float linearizeDepth(float rawDepth) {
  float ndcZ = rawDepth * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(1e-5, (uFar + uNear - ndcZ * (uFar - uNear)));
}

void main() {
  vec2 screenUv = clamp((gl_FragCoord.xy - uViewportRect.xy) / max(uViewportRect.zw, vec2(1.0)), 0.001, 0.999);
  float aspect = uViewportRect.z / max(uViewportRect.w, 1.0);

  vec2 centered = vUv * 2.0 - 1.0;
  float r = length(centered);
  if (r > 1.0) discard;

  vec2 offsetDir = vec2(0.0);
  float mask = 0.0;
  vec3 tintLinear = vec3(0.0);

  if (uShapeType == 0) {
    // ================= SHAPE 0: RISING FORGE HEAT HAZE PLUME =================
    // Taper plume smoothly at bottom, top, and lateral edges
    float vertMask = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.58, 1.0, vUv.y));
    float horizMask = 1.0 - smoothstep(0.20, 0.96, abs(centered.x) / max(0.35, 1.0 - vUv.y * 0.28));
    mask = vertMask * horizMask;
    if (mask < 0.01) discard;

    // Derive continuous 2D refractive slope from scrolling dual-octave wispy turbulence
    vec2 uvA = vec2(vUv.x * 1.45, vUv.y * 1.65 - uTime * 0.62);
    vec2 uvB = vec2(vUv.x * 2.40 + 0.37, vUv.y * 2.75 - uTime * 0.94);
    float eps = 0.018;
    float hC = texture(uNoiseTex, uvA).b * 0.62 + texture(uNoiseTex, uvB).r * 0.38;
    float hX = texture(uNoiseTex, uvA + vec2(eps, 0.0)).b * 0.62 + texture(uNoiseTex, uvB + vec2(eps, 0.0)).r * 0.38;
    float hY = texture(uNoiseTex, uvA + vec2(0.0, eps)).b * 0.62 + texture(uNoiseTex, uvB + vec2(0.0, eps)).r * 0.38;

    offsetDir = vec2(hX - hC, hY - hC) * 4.2 * mask;
    // Subtle warm incandescent shimmer near the hot brazier base
    tintLinear = vec3(0.95, 0.34, 0.06) * mask * (1.0 - vUv.y) * 0.14;
  } else {
    // ================= SHAPE 1: EXPANDING ARCANE SHOCKWAVE RING =================
    float ringRadius = mix(0.14, 0.94, uPulsePhase);
    float ringWidth = mix(0.18, 0.11, uPulsePhase);
    float distToRing = r - ringRadius;
    float waveProfile = exp(-pow(distToRing / max(0.02, ringWidth), 2.0));
    float fadeOut = smoothstep(0.0, 0.08, uPulsePhase) * (1.0 - smoothstep(0.72, 1.0, uPulsePhase));

    // Radial derivative pushes pixels outward ahead of the wave and pulls inward behind it!
    float radialSlope = -distToRing / max(0.02, ringWidth);
    mask = waveProfile * fadeOut;
    if (mask < 0.015) discard;

    float turb = (texture(uNoiseTex, vUv * 2.5 + vec2(uTime * 0.3, -uTime * 0.25)).b - 0.5) * 0.35;
    vec2 radDir = centered / max(r, 1e-4);
    offsetDir = radDir * (radialSlope + turb) * mask * 1.45;
    // Crisp cyan-gold refractive rim highlight right on the shockwave crest
    tintLinear = vec3(0.24, 0.82, 1.0) * pow(waveProfile, 3.0) * fadeOut * 0.42;
  }

  // Distance-attenuated screen-space UV offset (aspect-corrected!)
  float distScale = 0.048 * uDistortStrength / max(vViewDepth * 0.12, 0.45);
  vec2 uvOffset = vec2(offsetDir.x / max(aspect, 0.5), offsetDir.y) * distScale;

  if (uShowDebugVector == 1) {
    vec2 vis = clamp(uvOffset * 18.0 + 0.5, 0.0, 1.0);
    fragColor = vec4(vis.x, vis.y, 0.28, clamp(mask * 1.25, 0.0, 0.92));
    return;
  }

  // Chromatic dispersion offsets for R / G / B channels (dramatic prism split on shockwaves!)
  float disp = (uShapeType == 1) ? (0.28 * uChromaticDispersion) : (0.08 * uChromaticDispersion);
  vec2 uvR = clamp(screenUv + uvOffset * (1.0 + disp), 0.002, 0.998);
  vec2 uvG = clamp(screenUv + uvOffset,                0.002, 0.998);
  vec2 uvB = clamp(screenUv + uvOffset * (1.0 - disp), 0.002, 0.998);

  // CRITICAL TA GUARD: Reject displaced UV samples that hit FOREGROUND objects IN FRONT OF the distortion plane!
  if (uDepthGuard == 1) {
    float rawDG = texture(uSceneDepth, uvG).r;
    float eyeDG = (rawDG >= 0.99995) ? 999.0 : linearizeDepth(rawDG);
    if (eyeDG < vViewDepth - 0.04) {
      uvG = screenUv;
      uvR = screenUv;
      uvB = screenUv;
    } else {
      float rawDR = texture(uSceneDepth, uvR).r;
      float eyeDR = (rawDR >= 0.99995) ? 999.0 : linearizeDepth(rawDR);
      if (eyeDR < vViewDepth - 0.04) uvR = uvG;

      float rawDB = texture(uSceneDepth, uvB).r;
      float eyeDB = (rawDB >= 0.99995) ? 999.0 : linearizeDepth(rawDB);
      if (eyeDB < vViewDepth - 0.04) uvB = uvG;
    }
  }

  // Sample linear background scene color with optional RGB dispersion + glowing tint
  vec3 colLinear = vec3(
    texture(uSceneColor, uvR).r,
    texture(uSceneColor, uvG).g,
    texture(uSceneColor, uvB).b
  ) + tintLinear;

  // Encode linear -> sRGB for WebGL2 default framebuffer (OMIT in Unity URP Linear pipeline!)
  vec3 srgb = pow(max(colLinear, vec3(0.0)), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, clamp(smoothstep(0.01, 0.22, mask), 0.0, 1.0));
}
