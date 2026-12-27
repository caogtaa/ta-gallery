precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vLocalPos;
in vec3 vWorldNormal;
in vec3 vLocalNormal;
in vec2 vUv;
in float vIsland;

out vec4 fragColor;

uniform sampler2D uPaintDilated;
uniform sampler2D uPaintRaw;
uniform sampler2D uUvMaskTex;
uniform vec3 uCamPos;
uniform vec2 uRes;
uniform vec2 uVpOrigin;
uniform float uTime;
uniform int uCoatPreset;      // 0: 夜樱 (default matching #08!), 1: 蜜柑, 2: 青瓷, 3: 草莓, 4: 雪团
uniform float uRuneGlow;
uniform int uViewMode;        // 0: Full 3D, 1: Split Dilated vs Raw Seam, 2: 2D UV Atlas, 3: UV Islands + Seams, 4: 3D Brush Guard
uniform vec3 uHoverLocalPos;
uniform vec3 uHoverLocalNormal;
uniform float uHoverActive;
uniform float uBrushRadius;

vec3 islandColor(float id) {
  int idx = int(floor(id + 0.5));
  if (idx == 0) return vec3(0.24, 0.58, 0.92);
  if (idx == 1) return vec3(0.95, 0.42, 0.58);
  if (idx == 2) return vec3(0.96, 0.72, 0.22);
  if (idx == 3) return vec3(0.32, 0.88, 0.62);
  if (idx == 4) return vec3(0.68, 0.44, 0.96);
  if (idx == 5) return vec3(0.96, 0.48, 0.26);
  return vec3(0.26, 0.88, 0.96);
}

// Crisp slender 5-petal sakura blossom SDF in repeating pattern space (matching #08 夜樱!)
float sakuraBlossomPattern(vec2 p) {
  vec2 id = floor(p);
  vec2 g = fract(p) - 0.5;
  float h = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5);
  // Sparse graceful placement so blossoms sit cleanly on deep twilight violet fur
  if (h < 0.36) return 0.0;
  vec2 jitter = (vec2(fract(h * 19.3), fract(h * 37.7)) - 0.5) * 0.30;
  g -= jitter;
  float rot = h * 6.28318;
  float c = cos(rot);
  float s = sin(rot);
  g = mat2(c, -s, s, c) * g;
  float a = atan(g.y, g.x);
  float r = length(g);
  // TRUE 5-fold rounded cherry-blossom petals (soft sakura silhouette, NOT spiky needles!)
  float lobes = pow(0.5 + 0.5 * cos(a * 5.0), 1.35);
  float petalShape = 0.085 + 0.165 * lobes;
  float flower = 1.0 - smoothstep(petalShape - 0.018, petalShape + 0.014, r);
  float centerDot = 1.0 - smoothstep(0.025, 0.050, r);
  return clamp(flower * (1.0 - centerDot * 0.45), 0.0, 1.0);
}

// Glossy domed anime sapphire eye shader (matching #08 蓝瞳!)
vec3 evalSapphireEye(vec3 p, vec3 N, vec3 V) {
  float side = (p.x < 0.0) ? -1.0 : 1.0;
  vec3 eyeCenter = vec3(side * 0.295, 1.90, 0.695);
  vec3 rel = p - eyeCenter;
  // Project onto local eye tangent axes matching kitsune-mesh.ts rotateY(side * 0.36)
  float cy = cos(-side * 0.36);
  float sy = sin(-side * 0.36);
  vec2 e = vec2(rel.x * cy - rel.z * sy, rel.y) / vec2(0.195, 0.222);
  float r = length(e);

  // Plush dark-indigo upper eyelash arch & outer cat-eye wing framing the glossy sapphire iris
  float archCurve = e.y + 0.26 * (e.x * e.x) - 0.10 * (side * e.x);
  float upperLash = smoothstep(0.45, 0.66, archCurve) + smoothstep(0.84, 0.95, r);
  vec3 sclera = vec3(0.95, 0.95, 0.99);

  // Deep midnight-indigo top -> radiant royal sapphire middle -> luminous ice-cyan lower crescent!
  vec3 irisTop = vec3(0.015, 0.03, 0.14);
  vec3 irisMid = vec3(0.04, 0.25, 0.88);
  vec3 irisBot = vec3(0.24, 0.80, 1.00);
  vec3 iris = mix(irisBot, irisMid, smoothstep(-0.76, 0.02, e.y));
  iris = mix(iris, irisTop, smoothstep(-0.08, 0.48, e.y));

  // Crisp glowing cyan crescent glow right along the lower iris rim
  float lowerCrescent = smoothstep(-0.15, -0.58, e.y) * smoothstep(0.78, 0.45, r);
  iris += vec3(0.20, 0.72, 1.0) * lowerCrescent * 0.55;

  // Deep dark anime pupil core
  float pupil = 1.0 - smoothstep(0.22, 0.40, length(e - vec2(0.0, 0.06)));
  iris = mix(iris, vec3(0.01, 0.02, 0.08), pupil * 0.90);

  float irisMask = 1.0 - smoothstep(0.75, 0.83, r);
  vec3 col = mix(sclera, iris, irisMask);
  col = mix(col, vec3(0.03, 0.018, 0.06), clamp(upperLash, 0.0, 1.0) * 0.96);

  // Big glossy anime upper-left specular highlight + twin starry catchlights + glass dome Fresnel
  float sp1 = 1.0 - smoothstep(0.14, 0.22, length((e - vec2(-0.24, 0.28)) * vec2(1.0, 0.82)));
  float sp2 = 1.0 - smoothstep(0.055, 0.105, length(e - vec2(0.26, -0.26)));
  float sp3 = 1.0 - smoothstep(0.04, 0.08, length(e - vec2(0.20, 0.36)));
  vec3 H = normalize(normalize(vec3(0.42, 0.70, 0.68)) + V);
  float domeSpec = pow(max(0.0, dot(N, H)), 110.0) * 0.95;
  float fresnel = pow(1.0 - max(0.0, dot(N, V)), 3.0) * 0.48;

  col += vec3(1.20, 1.24, 1.32) * (sp1 * 1.15 + sp2 * 0.90 + sp3 * 0.70 + domeSpec);
  col += vec3(0.38, 0.68, 1.0) * fresnel;
  return col;
}

// Anatomical fur coat & 5 authentic #08 Sakura Bell presets (preserving cream muzzle, inner ears, chest bib & white tail tip!)
vec3 evalBaseCoat(vec3 p, vec3 n, vec2 uv, float island) {
  vec3 creamFur = vec3(0.95, 0.90, 0.80);
  vec3 darkBrown = vec3(0.12, 0.065, 0.08);

  // 1. Patterned primary coat color across all 5 #08 presets
  vec3 coat = vec3(0.11, 0.052, 0.30);
  if (uCoatPreset == 0) {
    // 夜樱 (Default — rich velvety deep twilight violet with slender pink 5-petal sakura blossoms matching final_step_403.png!)
    vec3 violet = vec3(0.11, 0.052, 0.30);
    float flw = sakuraBlossomPattern(uv * 9.5);
    coat = mix(violet, vec3(0.94, 0.34, 0.64), flw * 0.92);
  } else if (uCoatPreset == 1) {
    // 蜜柑 (Warm Mandarin Orange-Gold Fox)
    coat = mix(vec3(0.76, 0.30, 0.07), vec3(0.90, 0.46, 0.14), clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
  } else if (uCoatPreset == 2) {
    // 青瓷 (Celadon Ceramic Teal with pale cyan concentric rings)
    vec3 jade = vec3(0.11, 0.38, 0.40);
    vec2 g = fract(uv * 12.0) - 0.5;
    float d = length(g);
    float rings = (smoothstep(0.42, 0.36, d) - smoothstep(0.28, 0.22, d))
                + (smoothstep(0.18, 0.13, d) - smoothstep(0.08, 0.04, d));
    coat = mix(jade, vec3(0.68, 0.94, 0.92), clamp(rings, 0.0, 1.0) * 0.62);
  } else if (uCoatPreset == 3) {
    // 草莓 (Strawberry Pink & Cream Gingham Plaid)
    vec2 g = fract(uv * 16.0);
    float sx = step(0.5, g.x);
    float sy = step(0.5, g.y);
    float plaid = (sx + sy) * 0.5;
    coat = mix(vec3(0.92, 0.84, 0.82), vec3(0.86, 0.24, 0.44), plaid);
  } else {
    // 雪团 (Snow White Fur with delicate pale-gold 4-point star sparkles)
    vec3 snow = vec3(0.88, 0.84, 0.82);
    vec2 g = abs(fract(uv * 13.0) - 0.5);
    float star = 1.0 - smoothstep(0.06, 0.12, pow(g.x, 0.55) + pow(g.y, 0.55));
    coat = mix(snow, vec3(0.94, 0.72, 0.36), star * 0.55);
  }

  // 2. Anatomical Fur Masks (matching final_step_403.png's iconic plush chibi fox markings!)
  // Head (Island 1): Curved plush cream-white lower muzzle & soft cheeks right below the eyes & button nose!
  if (abs(island - 1.0) < 0.4) {
    float cheekWave = 1.72 + 0.065 * cos(p.x * 5.8) - 0.12 * smoothstep(0.42, -0.32, p.z);
    float muzzleMask = (1.0 - smoothstep(cheekWave - 0.028, cheekWave + 0.028, p.y)) * smoothstep(-0.22, 0.16, p.z);
    coat = mix(coat, creamFur, muzzleMask);
  }

  // Tall Fox Ears (Islands 3 & 4): Dark espresso-brown tips + warm blush-cream inner ear hollow!
  if (island > 2.5 && island < 4.5) {
    float tipMask = smoothstep(2.86, 3.04, p.y);
    coat = mix(coat, darkBrown, tipMask * 0.92);
    float side = (island < 3.5) ? -1.0 : 1.0;
    float earLocalX = abs(p.x - side * 0.36);
    float innerMask = smoothstep(0.18, 0.55, n.z) * smoothstep(2.90, 2.74, p.y) * smoothstep(2.28, 2.40, p.y) * smoothstep(0.19, 0.09, earLocalX);
    coat = mix(coat, mix(creamFur, vec3(0.94, 0.74, 0.76), 0.30), innerMask);
  }

  // Torso (Island 0): Cute cream-white chest V-bib on upper front chest!
  if (island < 0.5) {
    float bibTop = smoothstep(0.86, 1.24, p.y);
    float bibWidth = smoothstep(0.22 * bibTop + 0.03, 0.10 * bibTop, abs(p.x));
    float bibMask = bibTop * bibWidth * smoothstep(0.10, 0.30, p.z);
    coat = mix(coat, creamFur, bibMask);
  }

  // Bushy Swept Tail (Island 2): Crisp snow-white pointed tail tip!
  if (abs(island - 2.0) < 0.4) {
    float tipMask = smoothstep(0.98, 1.14, p.x);
    coat = mix(coat, creamFur, tipMask);
  }

  // Arms & Standing Legs (Island 5): Dark cocoa-brown paws & feet!
  if (abs(island - 5.0) < 0.4) {
    float footMask = smoothstep(0.25, 0.12, p.y);
    float handMask = smoothstep(0.48, 0.60, abs(p.x));
    coat = mix(coat, darkBrown, max(footMask, handMask) * 0.90);
  }

  return coat;
}

void main() {
  vec2 screenUv = (gl_FragCoord.xy - uVpOrigin) / max(vec2(1.0), uRes);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCamPos - vWorldPos);

  // Diagnostic View 3: UV Island Charts + Checkerboard Texel Density + Seam Gutter Highlight
  if (uViewMode == 3) {
    vec3 ic = islandColor(vIsland);
    vec2 chk = floor(vUv * 40.0);
    float pattern = mod(chk.x + chk.y, 2.0);
    float mMin = min(
      min(texture(uUvMaskTex, vUv + vec2(0.004, 0.0)).r, texture(uUvMaskTex, vUv - vec2(0.004, 0.0)).r),
      min(texture(uUvMaskTex, vUv + vec2(0.0, 0.004)).r, texture(uUvMaskTex, vUv - vec2(0.0, 0.004)).r)
    );
    float seam = 1.0 - smoothstep(0.2, 0.95, mMin);
    float ndl = max(0.0, dot(N, normalize(vec3(0.4, 0.8, 0.5)))) * 0.6 + 0.4;
    vec3 col = ic * (0.78 + 0.22 * pattern) * ndl;
    col = mix(col, vec3(1.0, 0.92, 0.25), seam * 0.92);
    fragColor = vec4(col, 1.0);
    return;
  }

  // Diagnostic View 4: 3D Capsule Brush Distance & Normal Backface Guard
  if (uViewMode == 4) {
    float ndl = max(0.0, dot(N, normalize(vec3(0.4, 0.8, 0.5)))) * 0.55 + 0.35;
    vec3 col = vec3(0.18, 0.22, 0.30) * ndl;
    vec3 refP = uHoverActive > 0.5 ? uHoverLocalPos : vec3(0.0, 0.92, 0.42);
    vec3 refN = uHoverActive > 0.5 ? normalize(uHoverLocalNormal) : vec3(0.0, 0.1, 1.0);
    float d3 = length(vLocalPos - refP);
    float facing = smoothstep(0.05, 0.42, dot(normalize(vLocalNormal), refN));
    float rings = smoothstep(0.86, 0.98, abs(sin(d3 * 36.0)));
    float insideBrush = 1.0 - smoothstep(uBrushRadius * 0.85, uBrushRadius, d3);
    col = mix(col, vec3(0.15, 0.82, 0.95), rings * 0.35 * facing);
    col = mix(col, vec3(1.0, 0.42, 0.16), insideBrush * facing * 0.85);
    col = mix(col, vec3(0.68, 0.12, 0.45), insideBrush * (1.0 - facing) * 0.75);
    fragColor = vec4(col, 1.0);
    return;
  }

  // Cute Glossy Dark-Cocoa 3D Button Nose (Island 7)
  if (vIsland > 6.5) {
    vec3 L = normalize(vec3(0.40, 0.78, 0.65));
    vec3 H = normalize(L + V);
    float spec = pow(max(0.0, dot(N, H)), 42.0) * 0.55;
    vec3 noseCol = vec3(0.055, 0.042, 0.062) * (0.55 + 0.45 * max(0.0, dot(N, L))) + vec3(0.65, 0.60, 0.72) * spec;
    noseCol = (noseCol * (2.51 * noseCol + 0.03)) / (noseCol * (2.43 * noseCol + 0.59) + 0.14);
    noseCol = pow(clamp(noseCol, 0.0, 1.0), vec3(1.0 / 2.2));
    fragColor = vec4(noseCol, 1.0);
    return;
  }

  // Special Glossy Sapphire Eyes (Island 6 — never smeared by paint strokes)
  if (vIsland > 5.5) {
    vec3 eyeCol = evalSapphireEye(vLocalPos, N, V);
    eyeCol = max(eyeCol, vec3(0.0));
    eyeCol = (eyeCol * (2.51 * eyeCol + 0.03)) / (eyeCol * (2.43 * eyeCol + 0.59) + 0.14);
    eyeCol = pow(clamp(eyeCol, 0.0, 1.0), vec3(1.0 / 2.2));
    fragColor = vec4(eyeCol, 1.0);
    return;
  }

  // Sample painted UV atlas (View 1 splits Dilated vs Raw Unpadded at Mip Bias 2.2)
  bool useRawUnpadded = (uViewMode == 1 && screenUv.x > 0.5);
  float mipBias = (uViewMode == 1) ? 2.2 : 0.0;
  vec4 paint = useRawUnpadded
    ? texture(uPaintRaw, vUv, mipBias)
    : texture(uPaintDilated, vUv, mipBias);

  vec3 baseAlbedo = evalBaseCoat(vLocalPos, vLocalNormal, vUv, vIsland);
  float pAlpha = clamp(paint.a, 0.0, 1.0);
  vec3 paintedAlbedo = mix(baseAlbedo, paint.rgb, pAlpha);

  // Fiery glowing neon talisman emission (matches #08 全屏画符 incandescent gold-orange halo!)
  float warmth = max(0.0, paint.r - paint.b * 0.55);
  float emissiveMask = pAlpha * smoothstep(0.24, 0.72, warmth) * uRuneGlow;

  // Soft plush matte-velvet shrine lighting matching final_step_403.png (zero harsh plastic sheen!)
  vec3 Lkey = normalize(vec3(0.45, 0.82, 0.65));
  vec3 Lfill = normalize(vec3(-0.72, 0.28, -0.38));
  float wrapKey = clamp((dot(N, Lkey) + 0.45) / 1.45, 0.0, 1.0);
  float ndlFill = max(0.0, dot(N, Lfill));

  // Soft velvet sheen & warm magenta-gold shrine rim light
  float fresnel = pow(1.0 - max(0.0, dot(N, V)), 2.6);
  vec3 ambUp = vec3(0.32, 0.25, 0.44);
  vec3 ambDown = vec3(0.40, 0.20, 0.26); // warm lantern + floor magic circle bounce
  vec3 ambient = mix(ambDown, ambUp, N.y * 0.5 + 0.5);

  vec3 lit = paintedAlbedo * (ambient * 0.62 + vec3(1.12, 0.94, 0.84) * wrapKey * 0.86 + vec3(0.42, 0.46, 0.78) * ndlFill * 0.34);
  lit += vec3(0.95, 0.56, 0.78) * fresnel * 0.36;
  // Blazing glowing talisman paint self-emission!
  lit += paint.rgb * emissiveMask * 1.65;

  // Subtle golden brush ring preview on surface during LMB painting
  if (uHoverActive > 0.5 && uViewMode < 2) {
    float dh = length(vLocalPos - uHoverLocalPos);
    float ring = smoothstep(uBrushRadius * 0.82, uBrushRadius * 0.95, dh) * (1.0 - smoothstep(uBrushRadius * 0.95, uBrushRadius * 1.08, dh));
    lit += vec3(1.0, 0.86, 0.40) * ring * 0.72;
  }

  lit = max(lit, vec3(0.0));
  lit = (lit * (2.51 * lit + 0.03)) / (lit * (2.43 * lit + 0.59) + 0.14);
  lit = pow(clamp(lit, 0.0, 1.0), vec3(1.0 / 2.2));

  if (uViewMode == 1 && abs(screenUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) {
    lit = vec3(0.45, 0.85, 1.0);
  }

  fragColor = vec4(lit, 1.0);
}
