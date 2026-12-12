#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;

uniform sampler2D uNoiseTex; // R: fBM, G: Voronoi cellular, B: wispy high-freq
uniform vec3 uCameraPos;
uniform vec3 uLightDir;
uniform float uTime;
uniform float uDissolve;     // [0..1] dissolve threshold
uniform float uEdgeWidth;    // Width of glowing emissive burn front
uniform float uCharWidth;    // Width of carbonized ash darkening band behind the glow
uniform int uNoiseMode;      // 0 = 2D UV fBM, 1 = Voronoi Crystal, 2 = Directional World Wipe, 3 = 3D Triplanar fBM
uniform int uEdgeTheme;      // 0 = Molten Ember, 1 = Arcane Cyan, 2 = Shadow Void

out vec4 fragColor;

// Triplanar projection eliminates UV seams and stretching on complex curved geometry!
float sampleTriplanarNoise(vec3 pos, vec3 nrm, float scale, int channel) {
  vec3 w = pow(abs(nrm), vec3(4.0));
  w /= max(w.x + w.y + w.z, 1e-4);
  vec3 p = pos * scale;
  vec3 sx = texture(uNoiseTex, p.yz).rgb;
  vec3 sy = texture(uNoiseTex, p.xz).rgb;
  vec3 sz = texture(uNoiseTex, p.xy).rgb;
  vec3 blended = sx * w.x + sy * w.y + sz * w.z;
  return (channel == 1) ? blended.g : blended.r;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uLightDir);

  // 1. Evaluate noise / spatial dissolve field
  float fieldVal = 0.5;
  if (uNoiseMode == 0) {
    // Classic 2D UV noise (cheapest 1-tap, can show UV seams on curved meshes)
    fieldVal = texture(uNoiseTex, vUv * 2.2).r;
  } else if (uNoiseMode == 1) {
    // Voronoi cellular crystal fracture dissolve (triplanar so crystals stay isotropic)
    fieldVal = sampleTriplanarNoise(vLocalPos, normalize(vWorldNormal), 0.72, 1);
  } else if (uNoiseMode == 2) {
    // Directional vertical wipe + organic noise edge perturbation (teleport / summon scan!)
    float heightNorm = clamp((vWorldPos.y - 1.25) / 2.95, 0.0, 1.0);
    float perturb = (sampleTriplanarNoise(vWorldPos, normalize(vWorldNormal), 0.55, 0) - 0.5) * 0.28;
    fieldVal = clamp(heightNorm + perturb, 0.0, 1.0);
  } else {
    // 3D Triplanar seamless fBM dissolve (zero UV seam distortion!)
    // Contrast-stretch after 3-axis triplanar averaging so fieldVal spans the full [0..1] range cleanly.
    float coarse = sampleTriplanarNoise(vLocalPos, normalize(vWorldNormal), 0.45, 0);
    float fine   = sampleTriplanarNoise(vLocalPos + vec3(0.37), normalize(vWorldNormal), 1.25, 0);
    float rawFbm = coarse * 0.74 + fine * 0.26;
    fieldVal = clamp((rawFbm - 0.26) / 0.48, 0.0, 1.0);
  }

  // Remap threshold slightly past [0..1] so 0.0 is 100% solid and 1.0 is 100% vanished!
  float threshold = uDissolve * (1.0 + uEdgeWidth + uCharWidth) - uEdgeWidth * 0.5;
  float delta = fieldVal - threshold;
  if (delta < 0.0) {
    discard;
  }

  // 2. Sculpted Obsidian-Bronze Relic PBR-lite Base Shading
  float ndotl = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float ndoth = max(dot(N, H), 0.0);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);

  vec3 frontAlbedo = mix(vec3(0.18, 0.17, 0.22), vec3(0.46, 0.34, 0.22), smoothstep(0.2, 0.85, vUv.y));
  vec3 backAlbedo  = vec3(0.11, 0.05, 0.03); // Dark smoldering hollow interior
  vec3 albedo = gl_FrontFacing ? frontAlbedo : backAlbedo;

  vec3 lit = albedo * (vec3(0.14, 0.16, 0.24) + vec3(1.55, 1.32, 1.08) * ndotl);
  lit += vec3(0.95, 0.82, 0.65) * pow(ndoth, 56.0) * (gl_FrontFacing ? 0.85 : 0.15);
  lit += vec3(0.24, 0.52, 0.78) * fresnel * 0.35;

  // 3. Two-Stage Physical Burn Front: Carbonized Char Band + HDR Emissive Rim!
  float edgeT = 1.0 - smoothstep(0.0, max(0.005, uEdgeWidth), delta);
  float charT = 1.0 - smoothstep(uEdgeWidth * 0.4, uEdgeWidth + max(0.005, uCharWidth), delta);

  // Darken surface right behind the advancing flame front (charred ash look!)
  lit = mix(lit, lit * 0.14, charT * 0.88);

  // Emissive color ramp (outermost hot white core -> mid vivid glow -> inner deep glow)
  vec3 colHot, colMid, colOuter;
  if (uEdgeTheme == 1) {
    // Arcane Cyan Plasma
    colHot   = vec3(0.88, 1.00, 1.00) * 3.4;
    colMid   = vec3(0.12, 0.86, 1.00) * 2.4;
    colOuter = vec3(0.06, 0.28, 0.85) * 1.4;
  } else if (uEdgeTheme == 2) {
    // Shadow Void Violet
    colHot   = vec3(1.00, 0.86, 1.00) * 3.2;
    colMid   = vec3(0.76, 0.18, 0.98) * 2.3;
    colOuter = vec3(0.28, 0.04, 0.55) * 1.4;
  } else {
    // Molten Ember Fire
    colHot   = vec3(1.00, 0.96, 0.72) * 3.6;
    colMid   = vec3(1.00, 0.44, 0.05) * 2.5;
    colOuter = vec3(0.75, 0.08, 0.02) * 1.5;
  }

  vec3 emissive = mix(colOuter, colMid, smoothstep(0.12, 0.58, edgeT));
  emissive = mix(emissive, colHot, smoothstep(0.62, 0.96, edgeT));

  // Subtle flickering ember pulse along the burning edge
  float flicker = 0.88 + 0.12 * sin(uTime * 11.0 + fieldVal * 28.0);
  vec3 finalLinear = lit + emissive * smoothstep(0.0, 0.25, edgeT) * flicker;

  // Filmic ACES-lite shoulder preserves HDR ember hue without flat clipping
  finalLinear = (finalLinear * (2.51 * finalLinear + 0.03)) / (finalLinear * (2.43 * finalLinear + 0.59) + 0.14);
  vec3 srgb = pow(clamp(finalLinear, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, 1.0);
}
