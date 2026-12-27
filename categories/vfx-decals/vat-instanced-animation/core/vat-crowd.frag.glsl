precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vVatNormal;
in vec3 vStaticNormal;
in float vPartId;
in float vPhase;
in float vShockGlow;
in float vDispMag;
in float vHueSeed;

out vec4 fragColor;

uniform vec3 uCamPos;
uniform vec2 uRes;
uniform int uColorStyle; // 0: Magenta Legion (#123 signature), 1: Phase Spectrum, 2: Cyber Squads
uniform int uViewMode;   // 0: Full Legion, 1: Split VAT Normals (L) vs Static Rest Normals (R), 2: 2D Atlas (screen), 3: Phase Heatmap, 4: Vertex Displacement Map

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

vec3 turboRamp(float x) {
  x = clamp(x, 0.0, 1.0);
  vec3 a = vec3(0.08, 0.16, 0.48);
  vec3 b = vec3(0.10, 0.78, 0.74);
  vec3 c = vec3(0.96, 0.80, 0.16);
  vec3 d = vec3(0.92, 0.22, 0.14);
  if (x < 0.33) return mix(a, b, x / 0.33);
  if (x < 0.66) return mix(b, c, (x - 0.33) / 0.33);
  return mix(c, d, (x - 0.66) / 0.34);
}

void main() {
  vec2 screenUv = gl_FragCoord.xy / max(vec2(1.0), uRes);

  // Split View 1 compares VAT-Baked Animated Normals (Left) vs Static Rest-Pose Normals (Right)
  bool useStaticNormal = (uViewMode == 1 && screenUv.x > 0.5);
  vec3 N = normalize(useStaticNormal ? vStaticNormal : vVatNormal);
  vec3 V = normalize(uCamPos - vWorldPos);

  vec3 Lkey = normalize(vec3(0.42, 0.86, 0.38));
  vec3 Lrim = normalize(vec3(-0.55, 0.35, -0.75));
  float ndl = max(0.0, dot(N, Lkey));
  float wrap = clamp((dot(N, Lkey) + 0.22) / 1.22, 0.0, 1.0);
  vec3 H = normalize(Lkey + V);
  float spec = pow(max(0.0, dot(N, H)), 36.0) * 0.42;
  float fresnel = pow(1.0 - max(0.0, dot(N, V)), 2.8);

  // Diagnostic View 3: Per-Instance Independent VAT Phase Map (proves 1 DrawCall desynced animation!)
  if (uViewMode == 3) {
    vec3 phaseCol = hsv2rgb(vec3(vPhase, 0.82, 0.95));
    vec3 col = phaseCol * (0.45 + 0.55 * wrap) + vec3(0.25) * fresnel;
    fragColor = vec4(col, 1.0);
    return;
  }

  // Diagnostic View 4: VAT Vertex Displacement Magnitude Heatmap (ΔPos from rest pose)
  if (uViewMode == 4) {
    vec3 heat = turboRamp(clamp(vDispMag / 1.15, 0.0, 1.0));
    vec3 col = heat * (0.55 + 0.45 * wrap);
    fragColor = vec4(col, 1.0);
    return;
  }

  // Base Character Albedo:
  // Part 1 (Head/Crown) gets signature luminous Magenta-Violet (#123 cover look!),
  // Torso gets rich plum-slate, Arms/Legs get deep graphite-slate for instant silhouette readability across thousands of units!
  vec3 crownCol, bodyCol, limbCol;
  if (uColorStyle == 1) {
    crownCol = hsv2rgb(vec3(fract(vPhase + 0.82), 0.78, 1.0));
    bodyCol = crownCol * 0.48;
    limbCol = vec3(0.18, 0.20, 0.26);
  } else if (uColorStyle == 2) {
    vec3 squad = (vHueSeed < 0.33)
      ? vec3(0.20, 0.86, 1.0)
      : (vHueSeed < 0.66) ? vec3(1.0, 0.34, 0.82) : vec3(1.0, 0.78, 0.24);
    crownCol = squad;
    bodyCol = squad * 0.42 + vec3(0.10, 0.12, 0.18);
    limbCol = vec3(0.15, 0.18, 0.24);
  } else {
    // Default 0: Signature #123 GPU+VAT Magenta-Violet Legion over cool slate armor!
    crownCol = mix(vec3(0.98, 0.36, 0.92), vec3(0.84, 0.42, 1.0), vHueSeed * 0.65);
    bodyCol = vec3(0.32, 0.24, 0.38);
    limbCol = vec3(0.19, 0.21, 0.27);
  }

  vec3 albedo = limbCol;
  if (vPartId > 0.5 && vPartId < 1.5) albedo = crownCol;
  else if (vPartId < 0.5) albedo = bodyCol;

  // Ambient sky-ground hemisphere + crisp directional key + violet-cyan rim highlight
  vec3 hemi = mix(vec3(0.11, 0.12, 0.16), vec3(0.34, 0.32, 0.42), N.y * 0.5 + 0.5);
  vec3 col = albedo * (hemi * 0.65 + vec3(1.12, 1.06, 1.15) * wrap * 0.92);
  col += mix(vec3(1.0, 0.85, 1.0), crownCol, 0.4) * spec;
  col += vec3(0.55, 0.78, 1.0) * fresnel * (0.28 + 0.32 * max(0.0, dot(N, Lrim)));

  // LMB Kinetic Shockwave energy pulse highlight across affected legion ring!
  col += mix(vec3(0.18, 0.92, 1.0), vec3(1.0, 0.48, 0.96), 0.45) * vShockGlow * 0.85;

  // Subtle distance atmospheric depth fog into Unity-style slate-indigo horizon (#303642)
  float dist = length(uCamPos - vWorldPos);
  float fog = smoothstep(26.0, 88.0, dist);
  vec3 fogCol = vec3(0.19, 0.21, 0.26);
  col = mix(col, fogCol, fog * 0.82);

  if (uViewMode == 1 && abs(screenUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) {
    col = vec3(0.35, 0.92, 1.0);
  }

  // Gentle highlight rolloff
  col = col / (1.0 + max(vec3(0.0), col - 1.0) * 0.45);
  fragColor = vec4(col, 1.0);
}
