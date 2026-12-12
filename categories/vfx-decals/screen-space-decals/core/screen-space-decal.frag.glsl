#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uSceneDepth;
uniform sampler2D uDecalTex;    // Procedural 256x256 decal pattern (R: arcane seal, G: blast cracks, B: scorch soot)
uniform mat4 uInvViewProj;
uniform mat4 uInvDecalModel;    // Transforms reconstructed worldPos -> decal unit-box local space [-0.5, 0.5]^3
uniform vec3 uDecalUpAxis;      // World-space projection axis (+Y of decal box) for surface-angle stretching fade
uniform vec4 uViewportRect;     // (x, y, width, height) in physical pixels
uniform float uTime;
uniform float uOpacity;
uniform float uAngleCutoff;     // Minimum |dot(surfNormal, decalUp)| before fading vertical side walls
uniform int uDecalType;         // 0 = Rotating Arcane Seal (Emissive), 1 = Blast Scorch & Cracks, 2 = Warning AoE Ring
uniform int uAngleFade;         // 1 = Fade steep walls via dFdx/dFdy normal (kills barcode smearing!), 0 = Raw projection

out vec4 fragColor;

// Reconstruct world position from hardware depth (PORTING NOTE: Unity URP uses ComputeWorldSpacePosition + Reversed-Z!)
vec3 reconstructWorldPos(vec2 screenUv, float rawDepth) {
  vec4 clipPos = vec4(screenUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
  vec4 worldH = uInvViewProj * clipPos;
  return worldH.xyz / max(abs(worldH.w), 1e-5);
}

void main() {
  vec2 screenUv = clamp((gl_FragCoord.xy - uViewportRect.xy) / max(uViewportRect.zw, vec2(1.0)), 0.001, 0.999);
  float rawDepth = texture(uSceneDepth, screenUv).r;
  // Early out on skybox pixels
  if (rawDepth >= 0.99995) discard;

  // 1. Reconstruct world position & transform into decal unit-cube local space [-0.5, 0.5]^3
  vec3 worldPos = reconstructWorldPos(screenUv, rawDepth);
  vec3 localPos = (uInvDecalModel * vec4(worldPos, 1.0)).xyz;

  // Strictly clip everything outside the decal projector bounding cube
  vec3 absLocal = abs(localPos);
  if (absLocal.x > 0.5 || absLocal.y > 0.5 || absLocal.z > 0.5) {
    discard;
  }

  // Smooth vertical box-edge attenuation near top/bottom of projector volume (prevents sudden height popping)
  float boxFadeY = 1.0 - smoothstep(0.38, 0.50, absLocal.y);

  // 2. CRITICAL TA GUARD: Reconstruct world surface normal via dFdx/dFdy and fade steep 90-deg walls!
  // Without this guard, planar projection smears into ugly vertical barcode streaks on stair risers & pillars!
  float angleFade = 1.0;
  if (uAngleFade == 1) {
    vec3 dpdx = dFdx(worldPos);
    vec3 dpdy = dFdy(worldPos);
    vec3 surfN = normalize(cross(dpdx, dpdy) + vec3(1e-6));
    float facing = abs(dot(surfN, normalize(uDecalUpAxis)));
    angleFade = smoothstep(uAngleCutoff, min(0.98, uAngleCutoff + 0.28), facing);
  }

  vec2 decalUv = localPos.xz + 0.5;
  vec2 centered = decalUv * 2.0 - 1.0;
  float r = length(centered);

  vec3 outColor = vec3(0.0);
  float outAlpha = 0.0;

  if (uDecalType == 0) {
    // ================= DECAL 0: ROTATING ARCANE RUNE SEAL (STAIRS & FLOOR) =================
    float a = uTime * 0.35;
    float cs = cos(a), sn = sin(a);
    vec2 rotUv = vec2(centered.x * cs - centered.y * sn, centered.x * sn + centered.y * cs) * 0.5 + 0.5;
    float seal = texture(uDecalTex, clamp(rotUv, 0.002, 0.998)).r;
    float pulse = 0.84 + 0.16 * sin(uTime * 3.8 - r * 7.0);
    vec3 cyanGlow = mix(vec3(0.08, 0.62, 0.96), vec3(0.75, 0.98, 1.0), smoothstep(0.35, 0.92, seal));
    outColor = cyanGlow * (1.15 * pulse);
    outAlpha = seal * smoothstep(1.0, 0.85, r);
  } else if (uDecalType == 1) {
    // ================= DECAL 1: CHARRED BLAST SCORCH & CRACKED IMPACT CRATER =================
    vec3 tex = texture(uDecalTex, clamp(decalUv, 0.002, 0.998)).rgb;
    float cracks = tex.g;
    float soot = tex.b;
    float glowCore = exp(-r * 3.8) * cracks * (0.75 + 0.25 * sin(uTime * 4.5));
    vec3 charCol = vec3(0.04, 0.035, 0.04);
    vec3 emberCol = vec3(1.0, 0.42, 0.06) * 1.45;
    outColor = mix(charCol, emberCol, clamp(glowCore * 1.6, 0.0, 1.0));
    outAlpha = clamp(max(soot * 0.88, cracks * 0.95) * smoothstep(1.0, 0.72, r), 0.0, 0.95);
  } else {
    // ================= DECAL 2: PULSING COMBAT BOSS AoE WARNING RING (SLOPED WEDGE) =================
    float outerRing = smoothstep(0.045, 0.012, abs(r - 0.88));
    float sweepR = fract(uTime * 0.48) * 0.88;
    float sweepRing = smoothstep(0.055, 0.01, abs(r - sweepR)) * (1.0 - sweepR * 0.45);
    float innerFill = smoothstep(0.88, 0.72, r) * 0.26;
    float runes = texture(uDecalTex, clamp(decalUv, 0.002, 0.998)).r * 0.48 * smoothstep(0.86, 0.45, r);
    float pattern = clamp(max(max(outerRing, sweepRing), innerFill + runes), 0.0, 1.0);
    outColor = mix(vec3(0.95, 0.22, 0.08), vec3(1.0, 0.78, 0.24), clamp(outerRing + sweepRing, 0.0, 1.0));
    outAlpha = pattern * smoothstep(0.98, 0.90, r);
  }

  float finalAlpha = clamp(outAlpha * boxFadeY * angleFade * uOpacity, 0.0, 0.98);
  if (finalAlpha < 0.01) discard;
  fragColor = vec4(outColor, finalAlpha);
}
