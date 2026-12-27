precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vLocalPos;
in vec3 vWorldNormal;
in vec2 vUv;
in float vLayer;

out vec4 fragColor;

uniform vec3 uCamPos;
uniform vec2 uRes;
uniform vec2 uVpOrigin;
uniform vec3 uKeyLightDir;
uniform vec3 uBackLightDir;
uniform vec3 uBaseTint;       // Supports golden ivory / pale silver / muted taupe in multi-cocoon mode!
uniform float uTranslucency;
uniform float uFiberDensity;
uniform float uSheenGain;
uniform int uViewMode;        // 0: Full Silk Cocoon, 1: Split Fiber Shell ON vs Bare Thin-Shell OFF, 2: Thickness & Transmission Heatmap, 3: Anisotropic Silk Sheen, 4: Outer 3D Fiber Silhouette Only

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

// Crisscrossing curved silkworm figure-8 woven micro-fiber density field
float evalSilkWeave(vec2 uv, float layer, out float outAniso) {
  // Rotate fiber orientation differently on each concentric radial shell so spun threads weave organically in 3D!
  float ang1 = 0.52 + layer * 1.15;
  float ang2 = -0.68 + layer * 0.85;
  mat2 r1 = mat2(cos(ang1), -sin(ang1), sin(ang1), cos(ang1));
  mat2 r2 = mat2(cos(ang2), -sin(ang2), sin(ang2), cos(ang2));

  // Periodic wrapped cylinder coords so zero seam appears on cocoon equator
  vec2 p = vec2(uv.x * 6.283185, uv.y * 5.2);
  vec2 w1 = r1 * p;
  vec2 w2 = r2 * p;

  float curl1 = noise2(w1 * 1.4 + layer * 3.1) * 1.6;
  float curl2 = noise2(w2 * 1.6 - layer * 2.7) * 1.6;

  // Fine high-frequency spun silk filaments
  float s1 = pow(0.5 + 0.5 * sin(w1.y * 28.0 + curl1 * 5.5), 4.0);
  float s2 = pow(0.5 + 0.5 * sin(w2.y * 34.0 + curl2 * 5.0), 4.0);
  float s3 = pow(0.5 + 0.5 * sin((w1.x - w2.y) * 22.0 + (curl1 + curl2) * 3.5), 5.0);

  outAniso = clamp((s1 + s2) * 0.55, 0.0, 1.0);
  return clamp(max(max(s1, s2 * 0.92), s3 * 0.85), 0.0, 1.0);
}

void main() {
  vec2 screenUv = (gl_FragCoord.xy - uVpOrigin) / max(vec2(1.0), uRes);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 Lkey = normalize(uKeyLightDir);
  vec3 Lback = normalize(uBackLightDir);

  float ndv = max(0.0, dot(N, V));
  float fresnel = pow(1.0 - ndv, 2.8);

  // Split Mode (View 1): Left = Full 3D Fiber Shell, Right = Bare Thin-Shell ("按住看裸茧" matching #78!)
  bool bareRight = (uViewMode == 1 && screenUv.x > 0.5);
  if ((bareRight || uViewMode == 2 || uViewMode == 3) && vLayer > 0.005) {
    discard;
  }
  if (uViewMode == 4 && vLayer < 0.005) {
    discard;
  }

  // Organic non-uniform thin-shell wall thickness (thinner golden amber center-right, denser lower-right pupa shadow matching final_step_561.png!)
  float thickNoise = noise2(vec2(vLocalPos.x * 2.4 + 1.4, vLocalPos.y * 2.0 - 0.6)) * 0.45
                   + noise2(vec2(vLocalPos.z * 3.8, vLocalPos.y * 3.2)) * 0.25;
  float pupaD = length((vLocalPos - vec3(0.18, -0.24, 0.05)) * vec3(1.15, 0.88, 1.25));
  float pupaShadow = exp(-pupaD * pupaD * 2.2);
  float thickness = clamp(0.24 + thickNoise * 0.46 + pupaShadow * 0.62, 0.10, 1.0);

  // Barré-Brisebois / GDC Thin-Shell Translucency (backlit warm golden-amber glow radiating through thinner silk walls!)
  vec3 Hback = normalize(Lback + N * 0.48);
  float backTrans = pow(clamp(dot(V, -Hback), 0.0, 1.0), 2.4);
  vec3 HkeyTrans = normalize(Lkey + N * 0.55);
  float wrapTrans = pow(clamp(dot(V, -HkeyTrans), 0.0, 1.0), 2.8) * 0.40;
  float thinGlow = (1.0 - thickness * 0.78) * (0.28 + backTrans * 1.15 + wrapTrans) * uTranslucency;

  // Diagnostic View 2: Thin-Shell Wall Thickness & Backlight Transmission Heatmap
  if (uViewMode == 2) {
    vec3 heat = mix(vec3(0.06, 0.03, 0.14), vec3(1.0, 0.52, 0.10), clamp(thinGlow * 0.85, 0.0, 1.0));
    heat = mix(heat, vec3(1.0, 0.95, 0.65), smoothstep(0.85, 1.45, thinGlow));
    fragColor = vec4(heat, 1.0);
    return;
  }

  float anisoWave;
  float fiberMask = evalSilkWeave(vUv, vLayer, anisoWave);

  // Dual-tangent anisotropic silk Sheen (woven horizontal + vertical spun silk fibers!)
  vec3 T1 = normalize(cross(N, vec3(0.0, 1.0, 0.0)) + vec3(1e-4));
  vec3 T2 = normalize(cross(N, T1));
  vec3 Hkey = normalize(Lkey + V);
  float sinT1 = sqrt(max(0.0, 1.0 - pow(dot(T1, Hkey), 2.0)));
  float sinT2 = sqrt(max(0.0, 1.0 - pow(dot(T2, Hkey), 2.0)));
  float silkSheen = (pow(sinT1, 22.0) * 0.62 + pow(sinT2, 16.0) * 0.48) * (0.55 + 0.75 * anisoWave) * uSheenGain;

  // Diagnostic View 3: Pure Anisotropic Woven Silk Sheen & Fiber Micro-Structure
  if (uViewMode == 3) {
    vec3 viz = vec3(0.04, 0.04, 0.08) + vec3(1.0, 0.86, 0.52) * silkSheen * 1.45 + vec3(0.28, 0.78, 0.96) * fresnel * 0.45;
    fragColor = vec4(viz, 1.0);
    return;
  }

  // Rich golden-ivory to warm roasted-taupe shading progression matching final_step_561.png!
  float ndl = max(0.0, dot(N, Lkey));
  float wrapNdl = clamp((dot(N, Lkey) + 0.16) / 1.16, 0.0, 1.0);

  vec3 ivoryLit   = vec3(0.96, 0.86, 0.66) * uBaseTint;
  vec3 honeyGlow  = vec3(0.76, 0.36, 0.09) * uBaseTint;
  vec3 taupeShade = vec3(0.045, 0.022, 0.011) * uBaseTint;

  // Inner fiber AO darkens valleys between woven threads for crisp organic tactile depth!
  float fiberAO = mix(0.62, 1.08, fiberMask);
  vec3 baseCol = mix(taupeShade, ivoryLit, pow(wrapNdl, 1.15) * (1.0 - pupaShadow * 0.68));
  baseCol += honeyGlow * thinGlow * (0.46 + 0.54 * (1.0 - ndl));
  baseCol += vec3(0.95, 0.82, 0.56) * silkSheen * (0.28 + 0.72 * ndl) * 0.45;
  // Soft backlit luminous fuzzy silk silhouette halo!
  baseCol += mix(honeyGlow, vec3(0.98, 0.90, 0.72), 0.50) * fresnel * (0.36 + 0.38 * uTranslucency);

  // === INNER BARE THIN-SHELL CORE (vLayer == 0.0) ===
  if (vLayer < 0.005) {
    baseCol *= fiberAO;
    baseCol = max(baseCol, vec3(0.0));
    baseCol = (baseCol * (2.51 * baseCol + 0.03)) / (baseCol * (2.43 * baseCol + 0.59) + 0.14);
    baseCol = pow(clamp(baseCol, 0.0, 1.0), vec3(1.0 / 2.2));
    if (uViewMode == 1 && abs(screenUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) baseCol = vec3(1.0, 0.82, 0.42);
    fragColor = vec4(baseCol, 1.0);
    return;
  }

  // === OUTER CONCENTRIC 3D SILK MICRO-FIBER SHELLS (vLayer in (0..1]) ===
  float layerThresh = mix(0.24, 0.80, pow(vLayer, 0.88)) / max(0.35, uFiberDensity);
  float strandAlpha = smoothstep(layerThresh, layerThresh + 0.22, fiberMask);
  if (strandAlpha < 0.02) discard;

  // Preserve full amber-taupe shading across fiber depth so shadowed fibers stay warm brown-gold, NOT solid white!
  float depthShade = mix(0.68, 1.06, vLayer);
  float shellFade = (1.0 - vLayer * 0.68) * (0.36 + 0.82 * fresnel);
  vec3 fiberCol = baseCol * depthShade + vec3(0.92, 0.78, 0.52) * uBaseTint * fresnel * vLayer * 0.32;

  fiberCol = max(fiberCol, vec3(0.0));
  fiberCol = (fiberCol * (2.51 * fiberCol + 0.03)) / (fiberCol * (2.43 * fiberCol + 0.59) + 0.14);
  fiberCol = pow(clamp(fiberCol, 0.0, 1.0), vec3(1.0 / 2.2));

  float alpha = clamp(strandAlpha * shellFade * (0.44 + 0.30 * uFiberDensity), 0.0, 0.78);
  fragColor = vec4(fiberCol, alpha);
}
