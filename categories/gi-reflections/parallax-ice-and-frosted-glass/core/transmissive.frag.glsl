precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vLocalPos;
in vec3 vWorldNormal;
in vec3 vLocalNormal;
in vec2 vUv;

out vec4 fragColor;

uniform sampler2D uSceneTex;
uniform vec3 uCamPos;
uniform vec2 uRes;
uniform vec2 uVpOrigin;
uniform float uTime;
uniform int uMaterialType;     // 0: Parallax Glacial Ice (#37/#216), 1: Wired Frosted Glass (#71)
uniform float uRoughness;      // 0..1 Mip blur & frosted micro-grain roughness
uniform float uRefractStrength;
uniform float uCrackDepth;
uniform float uWireDensity;
uniform float uFlutedRibs;
uniform int uViewMode;         // 0: Full, 1: Split Mip Blur vs Sharp Grab, 2: Ice 4-Layer Parallax Cracks, 3: Refraction UV Shift Heatmap, 4: Wire Mesh & Frost Normal
uniform vec3 uObjRight;
uniform vec3 uObjUp;
uniform vec3 uObjFwd;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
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

// Voronoi edge distance (F2 - F1) for razor-crisp crystalline ice fracture planes!
float voronoiEdge(vec2 p, out float outCellRand) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  float bestH = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bestH = o.x;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  outCellRand = bestH;
  return sqrt(d2) - sqrt(d1);
}

// Hardware Mip-filtered + 7-tap golden-angle stochastic frosted grab sample (eliminates square mip blocking!)
vec3 sampleFrostedGrab(vec2 baseUv, float rough, float grainSeed, float dispersion, vec2 refrDir) {
  float mipLod = rough * 4.6;
  float spread = rough * 0.018;

  // Chromatic dispersion shift along refraction direction (R/G/B slightly separated like real crown glass/ice!)
  vec2 dispOff = refrDir * dispersion * 0.008;

  if (rough < 0.03) {
    float r = textureLod(uSceneTex, clamp(baseUv + dispOff, 0.004, 0.996), 0.0).r;
    float g = textureLod(uSceneTex, clamp(baseUv,           0.004, 0.996), 0.0).g;
    float b = textureLod(uSceneTex, clamp(baseUv - dispOff, 0.004, 0.996), 0.0).b;
    return vec3(r, g, b);
  }

  vec3 acc = vec3(0.0);
  float baseAng = grainSeed * 6.2831853;
  // 7-tap golden spiral + hardware mip level -> silky frosted stipple blur matching #71 final_step_517.png!
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float ang = baseAng + fi * 2.3999632;
    float rad = sqrt((fi + 0.5) / 7.0) * spread;
    vec2 off = vec2(cos(ang), sin(ang)) * rad;
    vec2 suv = clamp(baseUv + off, 0.004, 0.996);
    float cr = textureLod(uSceneTex, clamp(suv + dispOff, 0.004, 0.996), mipLod).r;
    float cg = textureLod(uSceneTex, suv,                                mipLod).g;
    float cb = textureLod(uSceneTex, clamp(suv - dispOff, 0.004, 0.996), mipLod).b;
    acc += vec3(cr, cg, cb);
  }
  return acc / 7.0;
}

// Compute robust tangent basis from world normal so cube faces & glass pane share exact tangent-space Snell parallax!
void buildTangentBasis(vec3 N, out vec3 T, out vec3 B) {
  vec3 up = abs(N.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  T = normalize(cross(up, N));
  B = cross(N, T);
}

void main() {
  vec2 screenUv = (gl_FragCoord.xy - uVpOrigin) / max(vec2(1.0), uRes);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  float ndv = max(0.0, dot(N, V));
  float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 4.2);

  vec3 L1 = normalize(vec3(0.45, 0.82, 0.55));
  vec3 L2 = normalize(vec3(-0.62, 0.35, 0.68));

  bool sharpGrabRight = (uViewMode == 1 && screenUv.x > 0.5);
  float effRough = sharpGrabRight ? 0.0 : uRoughness;

  // =========================================================================
  // MATERIAL 0: MULTI-LAYER PARALLAX GLACIAL ICE (#37 冰材质2 / #216 冰效果)
  // =========================================================================
  if (uMaterialType == 0) {
    vec3 T, B;
    buildTangentBasis(N, T, B);
    vec3 Vtan = normalize(vec3(dot(V, T), dot(V, B), max(0.18, dot(V, N))));
    // Snell refraction inside ice (IOR = 1.31)
    vec3 Rtan = refract(-Vtan, vec3(0.0, 0.0, 1.0), 1.0 / 1.31);
    vec2 parallaxSlope = (Rtan.xy / min(-0.22, Rtan.z)) * uCrackDepth;

    // Triplanar/face-local planar UV for seamless cracks across all 6 faces of the beveled ice monolith
    vec3 ap = abs(vLocalNormal);
    vec2 baseIceUv = (ap.y > ap.x && ap.y > ap.z)
      ? vLocalPos.xz
      : (ap.x > ap.z ? vLocalPos.zy : vLocalPos.xy);

    // Surface micro-frost bump normal
    float fEps = 0.025;
    float fn0 = noise2(baseIceUv * 9.5);
    float fnx = noise2(baseIceUv * 9.5 + vec2(fEps, 0.0));
    float fny = noise2(baseIceUv * 9.5 + vec2(0.0, fEps));
    vec3 bumpN = normalize(N + (T * (fn0 - fnx) + B * (fn0 - fny)) * (0.28 + effRough * 0.45) / fEps * 0.04);

    // Evaluate 4 internal Snell-refracted Voronoi fracture layers + trapped micro air bubbles!
    vec3 crackAccum = vec3(0.0);
    float crackDensity = 0.0;
    vec3 crackLayerViz = vec3(0.0);

    for (int layer = 0; layer < 4; layer++) {
      float fl = float(layer);
      float depth = 0.07 + fl * 0.115;
      vec2 layerUv = baseIceUv * (2.6 + fl * 0.65) + parallaxSlope * depth * 1.45 + vec2(fl * 3.7, -fl * 2.1);

      float cellH;
      float edge = voronoiEdge(layerUv, cellH);
      // Razor-thin luminous fracture vein + subtle frosted facet scatter
      float vein = 1.0 - smoothstep(0.012, 0.055 + fl * 0.012, edge);
      float facet = smoothstep(0.65, 0.96, cellH) * 0.14;

      // Tiny trapped frozen air bubbles along deeper strata
      vec2 bg = fract(layerUv * 3.2) - 0.5;
      float bh = hash21(floor(layerUv * 3.2) + fl * 17.0);
      float bubble = (1.0 - smoothstep(0.06, 0.14, length(bg - (hash22(floor(layerUv * 3.2)) - 0.5) * 0.5))) * step(0.84, bh);

      // Beer-Lambert glacial depth tint: shallow cracks = icy white-cyan, deep cracks = rich turquoise-cobalt!
      vec3 absorption = exp(-depth * vec3(4.2, 1.35, 0.55));
      float weight = exp(-fl * 0.42);
      vec3 layerCol = mix(vec3(0.08, 0.62, 0.88), vec3(0.86, 0.98, 1.0), absorption.r * 0.8 + 0.2);

      crackAccum += layerCol * (vein * 0.95 + bubble * 0.72 + facet) * weight;
      crackDensity += (vein * 0.65 + bubble * 0.35) * weight;

      vec3 debugCol = (layer == 0) ? vec3(1.0, 0.95, 0.98) : (layer == 1 ? vec3(0.25, 0.92, 1.0) : (layer == 2 ? vec3(0.15, 0.52, 1.0) : vec3(0.45, 0.20, 0.95)));
      crackLayerViz += debugCol * (vein + bubble * 0.8) * weight;
    }

    // Diagnostic View 2: Pure 4-Layer Snell Parallax Ice Fracture Strata
    if (uViewMode == 2) {
      vec3 dbg = vec3(0.01, 0.04, 0.09) + crackLayerViz * 1.15;
      fragColor = vec4(dbg, 1.0);
      return;
    }

    // Screen-space refraction UV offset driven by view-space bent normal!
    vec3 viewN = normalize(vec3(dot(bumpN, uObjRight), dot(bumpN, uObjUp), dot(bumpN, uObjFwd)));
    vec2 refrShift = -bumpN.xy * 0.055 * uRefractStrength;
    vec2 refrUv = clamp(screenUv + refrShift, 0.004, 0.996);

    if (uViewMode == 3) {
      vec3 heat = vec3(refrShift * 10.0 + 0.5, length(refrShift) * 14.0);
      fragColor = vec4(clamp(heat, 0.0, 1.0), 1.0);
      return;
    }

    float grain = hash21(gl_FragCoord.xy + fract(uTime) * 0.0);
    vec3 refrBg = sampleFrostedGrab(refrUv, effRough * 0.62 + clamp(crackDensity * 0.18, 0.0, 0.35), grain, uRefractStrength, normalize(refrShift + vec2(1e-4)));

    // Glacial subsurface cyan-teal absorption + internal bottom-to-top volume gradient (matching #37!)
    float volGrad = smoothstep(-0.85, 0.85, vLocalPos.y);
    vec3 iceTint = mix(vec3(0.018, 0.14, 0.30), vec3(0.14, 0.48, 0.72), volGrad);
    vec3 bodyCol = refrBg * mix(vec3(0.32, 0.76, 0.94), vec3(0.12, 0.46, 0.74), 1.0 - volGrad) + iceTint * 0.36;

    // Add glowing internal parallax cracks + micro-frost
    bodyCol += crackAccum * 0.64;

    // Crisp beveled edge glow & icy specular highlights (signature of #37 冰材质2!)
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);
    float spec = pow(max(0.0, dot(bumpN, H1)), 128.0) * 1.45 + pow(max(0.0, dot(bumpN, H2)), 72.0) * 0.55;
    vec3 edgeCoord = abs(vLocalPos) / vec3(0.90, 0.90, 0.90);
    float bevelEdge = smoothstep(0.78, 0.98, max(max(edgeCoord.x, edgeCoord.y), edgeCoord.z))
                    * smoothstep(0.70, 0.94, min(max(edgeCoord.x, edgeCoord.y), max(min(edgeCoord.x, edgeCoord.y), edgeCoord.z)));

    vec3 col = bodyCol + vec3(0.56, 0.90, 1.0) * (fresnel * 0.62 + bevelEdge * 0.42) + vec3(0.95, 0.99, 1.0) * spec;

    // Avoid unused warning on viewN
    col += viewN.z * 0.0;

    col = max(col, vec3(0.0));
    col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
    col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
    if (uViewMode == 1 && abs(screenUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) col = vec3(0.55, 0.94, 1.0);
    fragColor = vec4(col, 1.0);
    return;
  }

  // =========================================================================
  // MATERIAL 1: WIRED & FLUTED FROSTED GLASS (#71 夹丝玻璃 · 朦胧折射!)
  // =========================================================================
  vec3 T = uObjRight;
  vec3 B = uObjUp;
  vec3 F = uObjFwd;
  // Handle side glass thickness bevel edges crisply
  if (abs(vLocalNormal.z) < 0.5) {
    vec3 H1 = normalize(L1 + V);
    float spec = pow(max(0.0, dot(N, H1)), 96.0) * 1.1;
    vec3 rimCol = vec3(0.08, 0.28, 0.38) + vec3(0.55, 0.90, 0.98) * fresnel * 0.65 + vec3(1.0) * spec;
    rimCol = (rimCol * (2.51 * rimCol + 0.03)) / (rimCol * (2.43 * rimCol + 0.59) + 0.14);
    rimCol = pow(clamp(rimCol, 0.0, 1.0), vec3(1.0 / 2.2));
    fragColor = vec4(rimCol, 1.0);
    return;
  }

  vec3 Vtan = normalize(vec3(dot(V, T), dot(V, B), max(0.18, abs(dot(V, F)))));
  vec3 Rtan = refract(-Vtan, vec3(0.0, 0.0, 1.0), 1.0 / 1.52); // Crown glass IOR = 1.52
  vec2 wireParallax = (Rtan.xy / min(-0.22, Rtan.z)) * 0.085;

  // Aspect-correct planar coordinates on the glass pane
  vec2 paneP = vLocalPos.xy;
  vec2 wireP = paneP + wireParallax;

  // 1. 45°-Rotated Embedded Diamond Wire-Mesh Lattice (signature of #71 final_step_517.png!)
  mat2 rot45 = mat2(0.70710678, -0.70710678, 0.70710678, 0.70710678);
  vec2 dGrid = (rot45 * wireP) * (uWireDensity * 0.55);
  vec2 df = abs(fract(dGrid) - 0.5);
  float distWire = min(0.5 - df.x, 0.5 - df.y);
  // Crisp wire core + bright metallic bevel highlight flanking each wire!
  float wireCore  = 1.0 - smoothstep(0.018, 0.042, distWire);
  float wireBevel = (1.0 - smoothstep(0.042, 0.095, distWire)) * (1.0 - wireCore);

  // 2. High-Frequency Stochastic Frosted Micro-Grain + Optional Vertical Fluted/Reeded Glass Ribs!
  float grain1 = hash21(floor(paneP * 140.0));
  float grain2 = noise2(paneP * 48.0);
  vec2 frostNormalXY = (vec2(grain1, hash21(floor(paneP * 140.0) + 19.7)) - 0.5) * (0.14 * effRough);

  // Optional vertical architectural fluted/reeded glass lens distortion!
  float flutePhase = paneP.x * 26.0;
  float fluteSlope = cos(flutePhase) * uFlutedRibs * 0.42;
  frostNormalXY.x += fluteSlope;

  // Wire-bevel subtle meniscus glass lensing around each embedded steel filament
  vec2 wireGrad = vec2(dFdx(distWire), dFdy(distWire));
  vec2 totalRefr = (frostNormalXY * 0.24 + vec2(fluteSlope * 0.045, 0.0) - wireGrad * wireBevel * 0.45) * uRefractStrength;

  // Diagnostic View 4: Wire-Mesh Lattice + Frosted Micro-Grain Normal Map
  if (uViewMode == 4) {
    vec3 dbg = vec3(frostNormalXY * 2.5 + 0.5, 0.85);
    dbg = mix(dbg, vec3(0.05, 0.08, 0.14), wireCore);
    dbg = mix(dbg, vec3(0.45, 0.96, 1.0), wireBevel * 0.9);
    fragColor = vec4(dbg, 1.0);
    return;
  }

  if (uViewMode == 3) {
    vec3 heat = vec3(totalRefr * 16.0 + 0.5, length(totalRefr) * 18.0);
    fragColor = vec4(clamp(heat, 0.0, 1.0), 1.0);
    return;
  }

  // Sample Mip-Blurred + Stochastic Frosted Grab Buffer (recreates #71's grainy feathered bokeh orbs!)
  vec2 grabUv = clamp(screenUv + totalRefr, 0.004, 0.996);
  vec3 refrScene = sampleFrostedGrab(grabUv, effRough, grain1, uRefractStrength * 0.85, normalize(totalRefr + vec2(1e-4)));

  // Deep jewel-teal to midnight-navy architectural wired-glass tint (preserving vivid orange/violet orb glow like final_step_517.png!)
  float diagGrad = clamp((paneP.x + paneP.y) * 0.26 + 0.52, 0.0, 1.0);
  vec3 glassTint = mix(vec3(0.008, 0.032, 0.075), vec3(0.025, 0.165, 0.245), diagGrad);
  vec3 refrVivid = pow(max(vec3(0.0), refrScene), vec3(1.22)) * 1.18;
  vec3 col = refrVivid * mix(vec3(0.84, 0.90, 0.96), vec3(0.96, 0.98, 1.0), diagGrad) + glassTint * 0.48;

  // Prominent Diagonal Specular Glare Streak sweeping top-left -> bottom-right (exact signature of final_step_517.png!)
  float streakDist = abs((paneP.x + paneP.y * 0.78) - sin(uTime * 0.42) * 0.35 + 0.18);
  float glareStreak = exp(-streakDist * streakDist * 18.0) * (0.68 + 0.32 * grain2);
  col += vec3(0.24, 0.66, 0.80) * glareStreak * (0.42 + effRough * 0.28);

  // Subtle frosted grain sparkle along the illuminated glass surface
  col += vec3(0.16, 0.42, 0.52) * (grain1 - 0.5) * effRough * 0.14;

  // Composite embedded 45° dark steel wire lattice + bright cyan-white wire specular bevels!
  vec3 wireMetal = vec3(0.015, 0.035, 0.062);
  col = mix(col, wireMetal, wireCore * 0.88);
  col += vec3(0.32, 0.78, 0.92) * wireBevel * (0.34 + glareStreak * 0.95);

  // Outer Fresnel glass gloss & subtle chamfer frame
  vec3 H1 = normalize(L1 + V);
  float spec = pow(max(0.0, dot(normalize(N + T * frostNormalXY.x + B * frostNormalXY.y), H1)), 96.0) * 0.42;
  col += vec3(0.42, 0.82, 0.96) * fresnel * 0.28 + vec3(0.95, 0.99, 1.0) * spec;

  col = max(col, vec3(0.0));
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  if (uViewMode == 1 && abs(screenUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) col = vec3(0.55, 0.94, 1.0);
  fragColor = vec4(col, 1.0);
}
