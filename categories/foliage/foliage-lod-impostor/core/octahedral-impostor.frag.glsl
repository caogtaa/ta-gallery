#version 300 es
// ============================================================================
// TA Gallery — Hemi-Octahedral 3-Frame Impostor Fragment Shader + Bayer Dither
//
// Features:
//   - Smooth 3-frame barycentric blending across 8x8 Hemi-Octahedral atlas (zero view pop!)
//   - Dynamic world-space sun relighting via baked tree-local Normal + Crown AO atlas
//   - 4x4 Bayer screen-space dithered LOD cross-fade (zero alpha-sort artifacts!)
// ============================================================================
precision highp float;

in vec2 vCellUv;
in vec3 vLocalViewDir;
in float vTreeYaw;
in float vFadeAlpha;
in vec3 vWorldPos;

uniform sampler2D uImpostorAlbedoAtlas; // RGB = unlit sRGB albedo, A = silhouette alpha
uniform sampler2D uImpostorNormalAtlas; // RGB = tree-local normal*0.5+0.5, A = crown AO
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform float uGridFrames;   // 8.0 (8x8 = 64 views)
uniform float uCellRes;      // 128.0 px per cell (for half-texel bleed clamp)
uniform float uDitherFade;   // 1.0 = Bayer 4x4 dither ON
uniform float uDebugLodTint; // 1.0 = highlight 2-tri Impostors in vivid Magenta

out vec4 fragColor;

float bayer4x4(vec2 p) {
  int x = int(mod(floor(p.x), 4.0));
  int y = int(mod(floor(p.y), 4.0));
  int idx = y * 4 + x;
  const float m[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (m[idx] + 0.5) / 16.0;
}

vec2 dirToHemiOct(vec3 d) {
  d.y = max(d.y, 0.0);
  d /= max(abs(d.x) + abs(d.y) + abs(d.z), 1e-5);
  vec2 oct = vec2(d.x + d.z, d.x - d.z);
  return clamp(oct * 0.5 + 0.5, vec2(0.0), vec2(1.0));
}

vec2 frameAtlasUv(vec2 frameIdx, vec2 cellUv) {
  // Half-texel inset strictly prevents bleeding from neighboring octahedral cells!
  float pad = 0.5 / max(uCellRes, 16.0);
  vec2 safeCell = clamp(cellUv, vec2(pad), vec2(1.0 - pad));
  return (frameIdx + safeCell) / uGridFrames;
}

void main() {
  if (uDitherFade > 0.5 && vFadeAlpha < 0.999) {
    // Complementary Bayer mask for incoming Impostor (keeps bayer > 1.0 - fade) so outgoing
    // 3D LOD1 (keeps bayer <= 1.0 - fade) and incoming Impostor achieve 100% pinhole-free coverage!
    if ((1.0 - vFadeAlpha) >= bayer4x4(gl_FragCoord.xy)) {
      discard;
    }
  }

  // Locate the 3 nearest octahedral grid frames and their barycentric blend weights
  float maxIdx = uGridFrames - 1.0;
  vec2 octGrid = dirToHemiOct(normalize(vLocalViewDir)) * maxIdx;
  vec2 base = min(floor(octGrid), vec2(maxIdx - 1.0));
  vec2 f = clamp(octGrid - base, vec2(0.0), vec2(1.0));

  vec2 f1 = base;
  vec2 f2 = (f.x >= f.y) ? (base + vec2(1.0, 0.0)) : (base + vec2(0.0, 1.0));
  vec2 f3 = base + vec2(1.0, 1.0);

  float w1, w2, w3;
  if (f.x >= f.y) {
    w1 = 1.0 - f.x;
    w2 = f.x - f.y;
    w3 = f.y;
  } else {
    w1 = 1.0 - f.y;
    w2 = f.y - f.x;
    w3 = f.x;
  }

  vec2 uv1 = frameAtlasUv(f1, vCellUv);
  vec2 uv2 = frameAtlasUv(f2, vCellUv);
  vec2 uv3 = frameAtlasUv(f3, vCellUv);

  vec4 alb1 = texture(uImpostorAlbedoAtlas, uv1);
  vec4 alb2 = texture(uImpostorAlbedoAtlas, uv2);
  vec4 alb3 = texture(uImpostorAlbedoAtlas, uv3);

  float alpha = alb1.a * w1 + alb2.a * w2 + alb3.a * w3;
  if (alpha < 0.42) {
    discard;
  }

  // Alpha-weighted albedo & normal blend prevents transparent frame pixels from darkening edges
  float aSum = max(alb1.a * w1 + alb2.a * w2 + alb3.a * w3, 1e-4);
  vec3 albedoSrgb = (alb1.rgb * alb1.a * w1 + alb2.rgb * alb2.a * w2 + alb3.rgb * alb3.a * w3) / aSum;

  vec4 nrm1 = texture(uImpostorNormalAtlas, uv1);
  vec4 nrm2 = texture(uImpostorNormalAtlas, uv2);
  vec4 nrm3 = texture(uImpostorNormalAtlas, uv3);

  vec3 localN = normalize(
    (nrm1.rgb * 2.0 - 1.0) * (alb1.a * w1) +
    (nrm2.rgb * 2.0 - 1.0) * (alb2.a * w2) +
    (nrm3.rgb * 2.0 - 1.0) * (alb3.a * w3)
  );
  float crownAo = (nrm1.a * alb1.a * w1 + nrm2.a * alb2.a * w2 + nrm3.a * alb3.a * w3) / aSum;

  // Rotate baked tree-local normal back into world space (+yaw around Y) for LIVE dynamic sun relighting!
  float c = cos(vTreeYaw);
  float s = sin(vTreeYaw);
  vec3 N = normalize(vec3(c * localN.x + s * localN.z, localN.y, -s * localN.x + c * localN.z));
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);

  vec3 albedoLin = pow(max(albedoSrgb, vec3(1e-4)), vec3(2.2));
  float wrapNdotL = clamp((dot(N, L) + 0.38) / 1.38, 0.0, 1.0);
  float litBand = mix(wrapNdotL, smoothstep(0.12, 0.86, wrapNdotL), 0.42);
  vec3 direct = mix(vec3(0.11, 0.24, 0.30), vec3(2.15, 1.88, 1.32), litBand);

  // Backlit canopy translucency matches 3D hero trees seamlessly during cross-fade!
  float backGlow = pow(max(dot(V, normalize(-L + N * 0.35)), 0.0), 3.2);
  vec3 sss = vec3(0.72, 0.98, 0.22) * backGlow * 0.72;
  vec3 lit = (albedoLin * direct + sss * albedoLin) * max(crownAo, 0.42);

  float dist = length(uCameraPos - vWorldPos);
  float haze = 1.0 - exp(-pow(max(dist - 16.0, 0.0) * 0.017, 1.5));
  lit = mix(lit, vec3(0.68, 0.78, 0.88), clamp(haze * 0.62, 0.0, 0.62));

  vec3 mapped = lit / (lit + vec3(1.0));
  vec3 srgb = pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2));

  if (uDebugLodTint > 0.5) {
    // Vivid Magenta tint clearly identifies 2-triangle Hemi-Octahedral Impostors!
    srgb = mix(srgb, vec3(0.96, 0.22, 0.78), 0.55);
  }

  fragColor = vec4(srgb, 1.0);
}
