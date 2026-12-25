#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec4 vColorMask;
in float vViewZ;

uniform vec3 cameraPosition;
uniform vec3 uLightDir;
uniform int uViewMode;
uniform float uSolidMode; // 1.0 in Guide Strands diagnostic view so base SDF head is fully opaque

uniform vec3 uMainRoot;
uniform vec3 uMainMid;
uniform vec3 uAccentRoot;
uniform vec3 uAccentMid;
uniform vec3 uDetailRoot;
uniform vec3 uDetailMid;

layout(location = 0) out vec4 outColor;

void main() {
  vec3 N = normalize(vWorldNorm);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndotv = clamp(dot(N, V), 0.0, 1.0);

#ifdef DEPTH_PASS
  // Soft grazing occluder: full occlusion facing camera, smooth fade at cheek silhouette so outer fur never clips hard
  float occ = smoothstep(0.06, 0.48, ndotv);
  outColor = vec4(vViewZ, occ, 0.0, 1.0);
#else
  vec3 L = normalize(uLightDir);
  float wrapDiff = clamp((dot(N, L) + 0.55) / 1.55, 0.0, 1.0);

  vec3 wMask = vColorMask.rgb / max(vColorMask.r + vColorMask.g + vColorMask.b, 1e-4);
  vec3 cMain = mix(uMainRoot, uMainMid, uSolidMode > 0.5 ? 0.85 : 0.42);
  vec3 cAcc = mix(uAccentRoot, uAccentMid, uSolidMode > 0.5 ? 0.85 : 0.45);
  vec3 cDet = mix(uDetailRoot, uDetailMid, uSolidMode > 0.5 ? 0.88 : 0.55);
  vec3 albedo = cMain * wMask.r + cAcc * wMask.g + cDet * wMask.b;

  float eyeAo = 1.0 - vColorMask.a * 0.45;
  vec3 skyAmb = mix(vec3(0.18, 0.16, 0.30), vec3(0.42, 0.40, 0.58), N.y * 0.5 + 0.5);
  vec3 color = albedo * (vec3(1.05, 1.02, 1.10) * wrapDiff + skyAmb * 0.62) * eyeAo;

  if (uViewMode == 2) {
    color = vec3(0.18, 0.14, 0.28) * (0.6 + 0.4 * wrapDiff);
  } else if (uViewMode == 3) {
    color = wMask;
  } else if (uViewMode == 4) {
    color = N * 0.5 + 0.5;
  }

  float silAlpha = uSolidMode > 0.5 ? 1.0 : smoothstep(0.10, 0.56, ndotv);
  outColor = vec4(color, silAlpha);
#endif
}
