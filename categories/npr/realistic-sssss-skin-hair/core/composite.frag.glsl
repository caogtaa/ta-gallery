precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSssTex;
uniform sampler2D uRawDiffTex;
uniform sampler2D uSpecHairTex;
uniform sampler2D uDepthTex;
uniform vec2 uRes;
uniform vec2 uVpOrigin;
uniform float uTime;
uniform int uViewMode; // 0: Full 5S + Hair, 1: Split 5S ON vs Plain Diffuse OFF, 2: SSSSS Red-Shift Delta Heatmap, 3: Hair Lobe Viz, 4: Pore GGX Viz

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Split-Temperature Studio Bokeh Backdrop matching #57 (Warm Amber-Orange Bokeh Left, Cool Sapphire Bokeh Right!)
vec3 evalStudioBokeh(vec2 uv) {
  float aspect = uRes.x / max(1.0, uRes.y);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec3 bg = mix(vec3(0.025, 0.015, 0.014), vec3(0.010, 0.018, 0.038), smoothstep(-0.6, 0.6, p.x));
  bg *= 1.0 - smoothstep(0.25, 1.05, length(p)) * 0.45;

  // Soft out-of-focus bokeh discs (warm amber left, cool sapphire blue right!)
  for (int i = 0; i < 14; i++) {
    float fi = float(i);
    float side = (i < 7) ? -1.0 : 1.0;
    float h1 = hash21(vec2(fi, 3.1));
    float h2 = hash21(vec2(fi, 9.7));
    float h3 = hash21(vec2(fi, 17.3));
    vec2 c = vec2(side * (0.28 + h1 * 0.56), (h2 - 0.5) * 0.92 + sin(uTime * 0.3 + fi) * 0.02);
    float rad = 0.055 + h3 * 0.11;
    float d = length(p - c);
    float disc = (1.0 - smoothstep(rad * 0.72, rad, d)) * (0.75 + 0.25 * smoothstep(rad * 0.4, rad * 0.85, d));
    vec3 tint = (side < 0.0) ? vec3(0.82, 0.36, 0.10) : vec3(0.10, 0.32, 0.88);
    bg += tint * disc * (0.14 + 0.18 * h1);
  }
  return bg;
}

void main() {
  vec2 screenUv = (gl_FragCoord.xy - uVpOrigin) / max(vec2(1.0), uRes);
  float depth = texture(uDepthTex, vUv).r;

  if (depth >= 0.9999) {
    vec3 bg = evalStudioBokeh(vUv);
    bg = (bg * (2.51 * bg + 0.03)) / (bg * (2.43 * bg + 0.59) + 0.14);
    bg = pow(clamp(bg, 0.0, 1.0), vec3(1.0 / 2.2));
    if (uViewMode == 1 && abs(screenUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) bg = vec3(1.0, 0.72, 0.36);
    fragColor = vec4(bg, 1.0);
    return;
  }

  vec4 sssDiff  = texture(uSssTex, vUv);
  vec4 rawDiff  = texture(uRawDiffTex, vUv);
  vec4 specHair = texture(uSpecHairTex, vUv);

  // Views 3 & 4 already computed diagnostic colors directly into rawDiff
  if (uViewMode == 3 || uViewMode == 4) {
    vec3 dbg = rawDiff.rgb;
    dbg = (dbg * (2.51 * dbg + 0.03)) / (dbg * (2.43 * dbg + 0.59) + 0.14);
    dbg = pow(clamp(dbg, 0.0, 1.0), vec3(1.0 / 2.2));
    fragColor = vec4(dbg, 1.0);
    return;
  }

  // Diagnostic View 2: Pure Subsurface Red-Shift Delta Heatmap (SSSSS - Raw Diffuse)
  if (uViewMode == 2) {
    vec3 delta = (sssDiff.rgb - rawDiff.rgb) * 5.5;
    vec3 col = vec3(0.03, 0.03, 0.06) + max(vec3(0.0), delta) * vec3(1.8, 0.65, 0.45) + max(vec3(0.0), -delta) * vec3(0.15, 0.55, 1.0);
    col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
    col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
    fragColor = vec4(col, 1.0);
    return;
  }

  // Split View 1: Left = Jimenez 5S Skin + Dual-Lobe Hair, Right = Plain Unscattered Lambert Diffuse!
  bool disableSss = (uViewMode == 1 && screenUv.x > 0.5);
  vec3 col = disableSss
    ? (rawDiff.rgb + specHair.rgb * (1.0 - specHair.a * 0.75))
    : (sssDiff.rgb + specHair.rgb);

  // Subtle Filmic ACES tonemap + sRGB encode
  col = max(col, vec3(0.0));
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));

  if (uViewMode == 1 && abs(screenUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) {
    col = vec3(1.0, 0.72, 0.36);
  }

  fragColor = vec4(col, 1.0);
}
