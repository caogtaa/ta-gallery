#version 300 es
// ============================================================================
// TA Gallery — Zero-Discard Instanced Geometric Grass Fragment Shader
// ZERO `discard` (Arm Mali `has_late_zs_update: false`) + ZERO texture fetches!
// ============================================================================
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in float vHeightT;
in float vTint;
in float vWindCrest;

uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform float uSubsurface;   // Default 0.75
uniform float uOverdrawMode; // 1.0 = Additive overdraw heatmap (compare vs alpha-card-grass!)

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 43.21);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  if (uOverdrawMode > 0.5) {
    // Cool emerald-teal low overdraw unit — ZERO discarded transparent pixels!
    fragColor = vec4(0.03, 0.14, 0.08, 1.0);
    return;
  }

  // Flip normal cleanly on back-facing side of double-sided blade
  vec3 N = normalize(gl_FrontFacing ? vWorldNormal : -vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 H = normalize(L + V);

  // Match ground meadow macro tint seamlessly at blade roots (Terrain Color Blending!)
  float m1 = vnoise(vWorldPos.xz * 0.11);
  float m2 = vnoise(vWorldPos.xz * 0.28 + 7.1);
  float m = clamp(m1 * 0.7 + m2 * 0.3, 0.0, 1.0);
  vec3 rootCol = mix(vec3(0.08, 0.21, 0.045), vec3(0.18, 0.33, 0.075), m);
  vec3 tipCol = mix(vec3(0.24, 0.54, 0.11), vec3(0.56, 0.68, 0.16), clamp(vTint * 0.7 + m * 0.35, 0.0, 1.0));

  vec3 albedoSrgb = mix(rootCol, tipCol, smoothstep(0.0, 0.92, vHeightT));
  vec3 albedoLin = pow(max(albedoSrgb, vec3(1e-4)), vec3(2.2));

  // Root-to-tip self-occlusion gives deep lush meadow contrast
  float ao = mix(0.36, 1.12, smoothstep(0.0, 0.85, vHeightT));

  // Soft wrap diffuse + cylindrical sun specular + rolling wind-wave silver sheen!
  float ndotl = max(dot(N, L) * 0.65 + 0.35, 0.0);
  float ndoth = max(dot(N, H), 0.0);
  float spec = pow(ndoth, 28.0) * (0.28 + 0.52 * vWindCrest) * vHeightT;

  // Backlit subsurface scattering translucency (glowing golden-emerald sunlit tips)
  float backLight = pow(max(dot(V, -L + N * 0.28), 0.0), 3.2);
  vec3 sssCol = vec3(0.62, 0.92, 0.18) * backLight * uSubsurface * (0.25 + 0.75 * vHeightT);

  vec3 sun = vec3(2.15, 1.88, 1.38) * ndotl;
  vec3 hemi = mix(vec3(0.09, 0.11, 0.07), vec3(0.32, 0.48, 0.74), N.y * 0.5 + 0.5);
  vec3 lit = (albedoLin * (sun + hemi) + sssCol * albedoLin + vec3(1.15, 1.08, 0.78) * spec) * ao;

  // Subtle sunlit sheen boost along passing wind-wave crests (Ghost of Tsushima wind wave)
  lit *= (1.0 + vWindCrest * 0.16 * vHeightT);

  float dist = length(uCameraPos - vWorldPos);
  float haze = 1.0 - exp(-pow(max(dist - 16.0, 0.0) * 0.017, 1.5));
  lit = mix(lit, vec3(0.68, 0.78, 0.88), clamp(haze * 0.62, 0.0, 0.62));

  vec3 mapped = lit / (lit + vec3(1.0));
  vec3 srgb = pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, 1.0);
}
