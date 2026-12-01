#version 300 es
// ============================================================================
// TA Gallery — Interactive Trampling Grass Fragment Shader
// Zero-discard shading with subtle crushed-trail darkening + vector field debug view.
// ============================================================================
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in float vHeightT;
in float vTint;
in float vCrush;
in vec2 vTrailBend;

uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform float uDebugTrail; // 1.0 = visualize encoded world XZ push vector & crush trail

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
  if (uDebugTrail > 0.5) {
    vec3 dirVis = vec3(vTrailBend.x * 0.5 + 0.5, vTrailBend.y * 0.5 + 0.5, 0.25);
    vec3 idleCol = vec3(0.08, 0.16, 0.12);
    vec3 col = mix(idleCol, mix(dirVis, vec3(1.0, 0.85, 0.15), vCrush * 0.45), smoothstep(0.02, 0.85, vCrush));
    fragColor = vec4(col, 1.0);
    return;
  }

  vec3 N = normalize(gl_FrontFacing ? vWorldNormal : -vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 H = normalize(L + V);

  float m1 = vnoise(vWorldPos.xz * 0.11);
  float m2 = vnoise(vWorldPos.xz * 0.28 + 7.1);
  float m = clamp(m1 * 0.7 + m2 * 0.3, 0.0, 1.0);
  vec3 rootCol = mix(vec3(0.08, 0.21, 0.045), vec3(0.18, 0.33, 0.075), m);
  vec3 tipCol = mix(vec3(0.24, 0.54, 0.11), vec3(0.56, 0.68, 0.16), clamp(vTint * 0.7 + m * 0.35, 0.0, 1.0));

  vec3 albedoSrgb = mix(rootCol, tipCol, smoothstep(0.0, 0.92, vHeightT));
  // Subtle bruised/shaded contrast along flattened trail makes footsteps pop clearly!
  albedoSrgb *= mix(1.0, 0.78, vCrush * 0.65);
  vec3 albedoLin = pow(max(albedoSrgb, vec3(1e-4)), vec3(2.2));

  float ao = mix(0.36, 1.12, smoothstep(0.0, 0.85, vHeightT));
  float ndotl = max(dot(N, L) * 0.65 + 0.35, 0.0);
  float spec = pow(max(dot(N, H), 0.0), 26.0) * (0.28 + 0.35 * vCrush) * vHeightT;
  float backLight = pow(max(dot(V, -L + N * 0.28), 0.0), 3.2) * (1.0 - vCrush * 0.5);
  vec3 sssCol = vec3(0.62, 0.92, 0.18) * backLight * 0.72 * (0.25 + 0.75 * vHeightT);

  vec3 sun = vec3(2.15, 1.88, 1.38) * ndotl;
  vec3 hemi = mix(vec3(0.09, 0.11, 0.07), vec3(0.32, 0.48, 0.74), N.y * 0.5 + 0.5);
  vec3 lit = (albedoLin * (sun + hemi) + sssCol * albedoLin + vec3(1.15, 1.08, 0.78) * spec) * ao;

  float dist = length(uCameraPos - vWorldPos);
  float haze = 1.0 - exp(-pow(max(dist - 16.0, 0.0) * 0.017, 1.5));
  lit = mix(lit, vec3(0.68, 0.78, 0.88), clamp(haze * 0.62, 0.0, 0.62));

  vec3 mapped = lit / (lit + vec3(1.0));
  vec3 srgb = pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, 1.0);
}
