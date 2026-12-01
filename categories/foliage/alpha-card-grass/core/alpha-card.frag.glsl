#version 300 es
// ============================================================================
// TA Gallery — Crossed Alpha-Test Grass Cards Fragment Shader
// Intentionally executes `discard` (Arm Mali `has_late_zs_update: true`) to
// benchmark the exact Early-Z & transparent Overdraw cost vs geometric blades!
// ============================================================================
precision highp float;

in vec3 vWorldPos;
in vec3 vCardNormal;
in vec2 vUv;
in float vTint;

uniform sampler2D uGrassCardTex;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform float uAlphaCutoff;  // Default 0.45
uniform float uSubsurface;   // Default 0.45
uniform float uOverdrawMode; // 1.0 = Additive rasterizer invocation heatmap (shows empty-pixel waste!)

out vec4 fragColor;

void main() {
  vec4 tex = texture(uGrassCardTex, vUv);

  // Overdraw Heatmap: visualizes EVERY rasterized fragment (even transparent pixels that cost
  // texture fetch + quad occupancy before discard!) — red/white = severe card stacking waste!
  if (uOverdrawMode > 0.5) {
    vec3 heat = (tex.a >= uAlphaCutoff)
      ? vec3(0.16, 0.045, 0.015) // Opaque blade hit
      : vec3(0.11, 0.025, 0.008); // Wasted discarded transparent pixel!
    fragColor = vec4(heat, 1.0);
    return;
  }

  // Classic Alpha-Test clip -> breaks hardware Early-Z (Late-ZS) on mobile TBDR GPUs!
  if (tex.a < uAlphaCutoff) {
    discard;
  }

  vec3 faceN = normalize(gl_FrontFacing ? vCardNormal : -vCardNormal);
  // Soften crossed-card crease by blending face normal heavily toward sky up
  vec3 N = normalize(mix(faceN, vec3(0.0, 1.0, 0.0), 0.72));
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);

  vec3 tintCol = mix(vec3(0.84, 0.94, 0.78), vec3(1.12, 1.06, 0.82), vTint);
  vec3 albedoLin = pow(max(tex.rgb * tintCol, vec3(1e-4)), vec3(2.2));

  // Root-to-tip ambient occlusion blends bottom edge smoothly into meadow turf
  float ao = mix(0.42, 1.08, smoothstep(0.0, 0.85, vUv.y));
  float ndotl = max(dot(N, L) * 0.65 + 0.35, 0.0);

  // Backlit translucent sun glow
  float sss = pow(max(dot(V, -L), 0.0), 3.5) * vUv.y * uSubsurface;

  vec3 sun = vec3(2.1, 1.85, 1.38) * ndotl;
  vec3 hemi = mix(vec3(0.10, 0.12, 0.08), vec3(0.32, 0.48, 0.72), N.y * 0.5 + 0.5);
  vec3 trans = vec3(0.75, 0.95, 0.25) * sss * 1.45;
  vec3 lit = (albedoLin * (sun + hemi) + trans * albedoLin) * ao;

  float dist = length(uCameraPos - vWorldPos);
  float haze = 1.0 - exp(-pow(max(dist - 16.0, 0.0) * 0.017, 1.5));
  lit = mix(lit, vec3(0.68, 0.78, 0.88), clamp(haze * 0.62, 0.0, 0.62));

  vec3 mapped = lit / (lit + vec3(1.0));
  vec3 srgb = pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, 1.0);
}
