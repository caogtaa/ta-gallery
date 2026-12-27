precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vLocalPos;
in vec3 vWorldNormal;
in vec3 vLocalNormal;
in vec2 vUv;

out vec4 fragColor;

uniform vec3 uCamPos;
uniform vec2 uRes;
uniform vec2 uVpOrigin;
uniform float uTime;
uniform int uCardPreset;      // 0: THE MOON / XVIII, 1: THE STAR / XVII, 2: THE ROSE / III
uniform float uGlitterStrength;
uniform float uHoloStrength;
uniform float uParallaxDepth;
uniform int uViewMode;        // 0: Full Acrylic Quicksand, 1: Split Holo+Flake ON vs Flat OFF, 2: Parallax Depth Layers, 3: Stochastic Micro-Flake Normal BRDF, 4: Quicksand Cavity Only
uniform vec3 uCardRight;
uniform vec3 uCardUp;
uniform vec3 uCardFwd;

const float PI = 3.14159265;
const float CARD_W = 2.28;
const float CARD_H = 3.84;
const float CARD_D = 0.28;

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

vec3 hash32(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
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

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  for (int i = 0; i < 3; i++) {
    v += a * noise2(p);
    p = p * 2.08 + vec2(6.3, 11.7);
    a *= 0.45;
  }
  return v;
}

// Spectral rainbow diffraction palette (peach-gold -> pastel pink -> aqua-cyan -> lavender-violet, matching final_step_495.png!)
vec3 holoSpectrum(float t) {
  return 0.56 + 0.44 * cos(6.28318 * (t + vec3(0.02, 0.34, 0.68)));
}

// 4-point celestial diamond star SDF
float sdStar4(vec2 p, float r) {
  vec2 q = abs(p);
  return pow(q.x, 0.52) + pow(q.y, 0.52) - pow(r, 0.52);
}

// Stochastic Micro-Flake BRDF (Glitter / Flake Specular Model):
// Each cellular micro-facet stores a random 3D surface normal tilted on a hemisphere cone around +Z;
// sharp pinpoint rainbow glints ignite ONLY when half-vector H aligns tightly with N_flake!
vec3 evalMicroFlakeGlitter(vec2 p, vec3 Vtan, vec3 L1tan, vec3 L2tan, float densityScale, out vec3 outFlakeN) {
  vec2 g = p * densityScale;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;

  vec3 rnd = hash32(id);
  vec2 jitter = (rnd.xy - 0.5) * 0.58;
  float d = length(f - jitter);

  // Random tilted micro-facet normal in tangent space (cone spread ~ 0.65 rad)
  float phi = rnd.z * 6.28318;
  float tilt = sqrt(rnd.x) * 0.62;
  vec3 Nflake = normalize(vec3(cos(phi) * sin(tilt), sin(phi) * sin(tilt), cos(tilt)));
  outFlakeN = Nflake;

  vec3 H1 = normalize(L1tan + Vtan);
  vec3 H2 = normalize(L2tan + Vtan);
  float s1 = pow(max(0.0, dot(Nflake, H1)), 42.0);
  float s2 = pow(max(0.0, dot(Nflake, H2)), 36.0);

  // Crisp micro-flake disc + tiny sparkle cross
  float disc = 1.0 - smoothstep(0.14, 0.28, d);
  float crossStar = 1.0 - smoothstep(0.06, 0.18, pow(abs(f.x - jitter.x), 0.55) + pow(abs(f.y - jitter.y), 0.55));
  float mask = max(disc * 0.85, crossStar * 0.65) * step(0.28, rnd.y);

  // Iridescent flake color shifts with viewing angle + flake seed
  vec3 flakeCol = mix(holoSpectrum(rnd.z + dot(Vtan, Nflake) * 1.4), vec3(1.0, 0.96, 1.0), 0.35);
  return flakeCol * (s1 * 2.2 + s2 * 1.5) * mask;
}

// Layer 1 (Deep Backplate, z = -0.25): Midnight Starry Velvet Sky + Nebula Glow
vec3 evalBackplateLayer(vec2 p, int preset) {
  vec3 topCol = (preset == 2) ? vec3(0.07, 0.015, 0.055) : vec3(0.018, 0.015, 0.052);
  vec3 botCol = (preset == 1) ? vec3(0.025, 0.035, 0.115) : (preset == 2 ? vec3(0.16, 0.035, 0.095) : vec3(0.075, 0.032, 0.145));
  vec3 col = mix(botCol, topCol, smoothstep(-1.0, 1.0, p.y));

  // Subtle nebula mist cloud
  float neb = fbm2(p * vec2(1.8, 2.2) + vec2(0.4, -0.3));
  vec3 nebTint = (preset == 1) ? vec3(0.10, 0.28, 0.52) : (preset == 2 ? vec3(0.48, 0.10, 0.26) : vec3(0.26, 0.12, 0.45));
  col += nebTint * smoothstep(0.32, 0.82, neb) * 0.45;

  // Deep scattered pinpoint stars + four-point sparkle stars
  vec2 sg = p * vec2(14.0, 22.0);
  vec2 sid = floor(sg);
  vec2 sf = fract(sg) - 0.5;
  float sh = hash21(sid);
  if (sh > 0.78) {
    vec2 j = (hash22(sid + 4.3) - 0.5) * 0.65;
    float sd = length(sf - j);
    float twinkle = 0.65 + 0.35 * sin(uTime * 2.4 + sh * 31.0);
    float star = smoothstep(0.15, 0.02, sd) * twinkle;
    col += mix(vec3(0.95, 0.82, 0.98), vec3(0.75, 0.92, 1.0), fract(sh * 13.7)) * star * 0.95;
  }

  // Prominent 4-point celestial diamond stars
  for (int i = 0; i < 4; i++) {
    vec2 sp = (i == 0) ? vec2(-0.56, 0.62) : (i == 1 ? vec2(0.58, 0.50) : (i == 2 ? vec2(-0.62, -0.46) : vec2(0.52, -0.58)));
    float d4 = sdStar4(p - sp, 0.065);
    col += vec3(1.0, 0.92, 0.76) * (1.0 - smoothstep(-0.01, 0.02, d4)) * 0.95;
  }
  return col;
}

// Layer 2 (Midground, z = -0.17): Delicate Golden Astrolabe Rings, Twin Hairlines & Celestial Halo!
vec4 evalAstrolabeLayer(vec2 p, int preset) {
  vec2 q = p * vec2(1.0, CARD_H / CARD_W); // aspect-corrected isotropic plane
  float r = length(q - vec2(0.0, 0.12));
  float a = atan(q.y - 0.12, q.x);

  // Twin thin golden horizontal hairlines across upper third (signature of final_step_495.png!)
  float hl1 = smoothstep(0.009, 0.002, abs(q.y - 0.88)) * step(abs(q.x), 0.92);
  float hl2 = smoothstep(0.007, 0.002, abs(q.y - 0.82)) * step(abs(q.x), 0.92);
  // Thin inner golden tarot border frame
  float bx = max(abs(q.x) - 0.88, abs(q.y) - 1.54);
  float frame = smoothstep(0.010, 0.0025, abs(bx));

  // Concentric golden astrolabe circles + fine degree ticks
  float c1 = smoothstep(0.010, 0.0025, abs(r - 0.72));
  float c2 = smoothstep(0.008, 0.0020, abs(r - 0.66));
  float c3 = smoothstep(0.007, 0.0020, abs(r - 0.44));
  float ticks = step(0.66, r) * step(r, 0.72) * smoothstep(0.70, 0.94, sin((a + uTime * 0.06) * 32.0));

  // 4 cardinal 4-point star accents on outer astrolabe ring
  float stars = 0.0;
  for (int i = 0; i < 4; i++) {
    float ang = float(i) * 1.570796 + 0.785398;
    vec2 sc = vec2(0.0, 0.12) + vec2(cos(ang), sin(ang)) * 0.69;
    stars = max(stars, 1.0 - smoothstep(-0.008, 0.016, sdStar4(q - sc, 0.065)));
  }

  float lines = clamp(hl1 + hl2 * 0.75 + frame * 0.55 + c1 * 0.9 + c2 * 0.7 + c3 * 0.5 + ticks * 0.45 + stars, 0.0, 1.0);
  vec3 gold = vec3(1.0, 0.84, 0.52);

  // Soft atmospheric celestial aura behind hero subject
  vec3 auraCol = (preset == 1) ? vec3(1.0, 0.68, 0.24) : (preset == 2 ? vec3(0.95, 0.28, 0.58) : vec3(0.72, 0.52, 1.0));
  float aura = exp(-r * r * 3.2) * (preset == 1 ? 0.58 : 0.42);

  vec3 col = gold * lines * 1.15 + auraCol * aura;
  float alpha = clamp(lines * 0.88 + aura * 0.65, 0.0, 1.0);
  return vec4(col, alpha);
}

// Layer 3 (Foreground Foil Art Plate, z = -0.09): 3 Authentic #16 Tarot Centerpieces + Embossed Normal!
// Returns vec4(albedo.rgb, mask), plus outNormalXY & outHoloWeight for iridescent diffraction foil!
vec4 evalHeroFoilArtwork(vec2 p, int preset, out vec2 outNormalXY, out float outHoloWeight) {
  vec2 q = p * vec2(1.0, CARD_H / CARD_W);
  outNormalXY = vec2(0.0);
  outHoloWeight = 0.0;

  if (preset == 0) {
    // === THE MOON / XVIII: Luminous Pearl-Gold Crescent Moon, Flowing Starlight Veil & Fluttering Butterflies ===
    // 1. Sculpted Pearl-Blonde Crescent Moon Halo (upper-left arc cradling luminous stardust!)
    vec2 mp = q - vec2(-0.04, 0.28);
    float dOuter = length(mp) - 0.64;
    float dInner = length(mp - vec2(0.24, 0.06)) - 0.54;
    float crescentD = max(dOuter, -dInner);
    float crescentMask = 1.0 - smoothstep(-0.015, 0.015, crescentD);

    // 2. Cascading Iridescent Starlight Veil / Flowing Pearl-Lavender Ribbons draping downward (echoing final_step_495.png!)
    float veilMask = 0.0;
    float ribbonWave = 0.0;
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      float xCenter = -0.22 + fi * 0.14 + sin(q.y * 2.6 + fi * 1.1) * 0.16;
      float width = mix(0.28, 0.12, smoothstep(-1.4, 0.8, q.y));
      float dRib = abs(q.x - xCenter) / max(0.04, width);
      float yFade = smoothstep(0.88, 0.25, q.y) * smoothstep(-1.55, -0.85, q.y);
      float strand = exp(-dRib * dRib * 2.2) * yFade;
      veilMask = max(veilMask, strand);
      ribbonWave += sin(q.x * 24.0 + q.y * 8.0 + fi * 2.1) * strand * 0.35;
    }

    // 3. Three tiny delicate luminous golden/rose butterflies fluttering beside the moon
    float bflyMask = 0.0;
    for (int i = 0; i < 3; i++) {
      vec2 bp = (i == 0) ? vec2(0.32, 0.42) : (i == 1 ? vec2(0.18, -0.05) : vec2(-0.36, -0.22));
      float rot = (i == 0) ? -0.35 : (i == 1 ? 0.42 : -0.55);
      float c = cos(rot), s = sin(rot);
      vec2 bq = (mat2(c, -s, s, c) * (q - bp)) * 7.2;
      float ba = atan(bq.y, abs(bq.x));
      float br = length(bq);
      float wing = 0.55 + 0.42 * sin(ba * 2.0 + 0.5) * smoothstep(-1.2, 0.8, ba);
      bflyMask = max(bflyMask, 1.0 - smoothstep(wing - 0.12, wing + 0.06, br));
    }

    // Pearl-cream top -> warm rose-blush mid -> starry lavender-violet gown bottom (matching final_step_495.png!)
    vec3 pearlGold = vec3(1.00, 0.94, 0.84);
    vec3 blushRose = vec3(0.96, 0.68, 0.82);
    vec3 starViolet = vec3(0.46, 0.30, 0.84);
    vec3 veilCol = mix(starViolet, blushRose, smoothstep(-1.2, 0.1, q.y));
    veilCol = mix(veilCol, pearlGold, smoothstep(-0.1, 0.72, q.y));

    vec3 moonCol = mix(vec3(1.0, 0.88, 0.72), vec3(1.0, 0.98, 0.94), smoothstep(-0.4, 0.5, mp.y));
    vec3 col = veilCol;
    col = mix(col, moonCol, crescentMask);
    col = mix(col, vec3(1.0, 0.82, 0.58), bflyMask);

    float mask = clamp(max(max(crescentMask, veilMask * 0.92), bflyMask), 0.0, 1.0);
    outNormalXY = normalize(vec2(mp.x + ribbonWave * 0.6, mp.y * 0.7 + 0.001)) * 0.42;
    outHoloWeight = clamp(veilMask * 0.95 + crescentMask * 0.75 + bflyMask * 1.0, 0.0, 1.0);
    return vec4(col, mask);
  }

  if (preset == 1) {
    // === THE STAR / XVII: Symmetrical Iridescent Swallowtail Butterfly with 4-Point Star Eyespots ===
    vec2 bq = q - vec2(0.0, 0.08);
    vec2 sym = vec2(abs(bq.x), bq.y);
    float a = atan(sym.y, sym.x);
    float r = length(sym);
    // Upper forewing + scalloped lower swallowtail hindwing
    float upperWing = smoothstep(-0.12, 0.25, sym.y) * (0.62 + 0.28 * sin(a * 2.2 + 0.4));
    float lowerWing = smoothstep(0.18, -0.25, sym.y) * (0.48 + 0.16 * cos(a * 4.0));
    float wingRad = max(upperWing, lowerWing) * smoothstep(0.02, 0.14, sym.x);
    float wingMask = 1.0 - smoothstep(wingRad - 0.025, wingRad + 0.015, r);
    // Delicate golden wing vein filigree
    float veins = smoothstep(0.88, 0.97, abs(sin(a * 9.0 + r * 4.5))) * wingMask;
    // Glowing 4-point star eyespots on upper wings
    float spot = 1.0 - smoothstep(-0.01, 0.02, sdStar4(sym - vec2(0.38, 0.26), 0.11));
    // Slender body & antennae
    float body = 1.0 - smoothstep(0.045, 0.065, length(vec2(bq.x * 1.4, bq.y * 0.32)));

    vec3 wingCol = mix(vec3(0.10, 0.68, 0.96), vec3(0.42, 0.24, 0.88), smoothstep(0.12, 0.75, r));
    wingCol = mix(wingCol, vec3(1.0, 0.88, 0.56), veins * 0.85);
    wingCol = mix(wingCol, vec3(1.0, 0.96, 0.82), spot);
    vec3 col = mix(wingCol, vec3(0.95, 0.82, 0.52), body);

    float mask = clamp(max(wingMask, body), 0.0, 1.0);
    outNormalXY = vec2(bq.x * 0.85, bq.y * 0.55 + veins * 0.35);
    outHoloWeight = clamp(wingMask * 1.0 + body * 0.6, 0.0, 1.0);
    return vec4(col, mask);
  }

  // === THE ROSE / III: Sculpted Layered Pastel-Pink Crystalline Rose + Teal Iridescent Leaves ===
  vec2 rq = q - vec2(0.0, 0.12);
  float r = length(rq);
  float a = atan(rq.y, rq.x);
  float roseShade = 0.0;
  float roseMask = 0.0;
  float petalRidges = 0.0;
  for (int i = 3; i >= 0; i--) {
    float fi = float(i);
    float ringR = 0.14 + fi * 0.145;
    float lobes = 0.068 * cos((a + fi * 0.92) * (5.0 + fi));
    float dRing = r - (ringR + lobes);
    float inside = 1.0 - smoothstep(-0.015, 0.015, dRing);
    float rimHighlight = smoothstep(0.055, 0.005, abs(dRing)) * inside;
    float radialGrad = smoothstep(ringR - 0.14, ringR + 0.05, r);
    float layerTone = mix(0.22 + 0.16 * fi, 0.92, radialGrad) + rimHighlight * 0.35;
    if (inside > 0.05) {
      roseShade = mix(roseShade, layerTone, inside);
      roseMask = max(roseMask, inside);
      petalRidges = max(petalRidges, rimHighlight);
    }
  }
  vec2 lq = vec2(abs(rq.x) - 0.38, rq.y + 0.52);
  float leafD = length(vec2(lq.x * 0.85 + lq.y * 0.55, lq.y * 1.35 - lq.x * 0.45)) - 0.32;
  float leafMask = (1.0 - smoothstep(-0.02, 0.02, leafD)) * (1.0 - roseMask);

  vec3 roseCol = mix(vec3(0.52, 0.08, 0.26), vec3(1.0, 0.78, 0.88), clamp(roseShade, 0.0, 1.0));
  roseCol += vec3(1.0, 0.92, 0.96) * petalRidges * 0.38;
  vec3 leafCol = mix(vec3(0.05, 0.36, 0.48), vec3(0.28, 0.86, 0.88), smoothstep(-0.3, 0.3, lq.y));
  vec3 col = mix(leafCol, roseCol, roseMask);

  float mask = clamp(max(roseMask, leafMask), 0.0, 1.0);
  outNormalXY = vec2(cos(a) * petalRidges * 0.65, sin(a) * petalRidges * 0.65);
  outHoloWeight = clamp(roseMask * 0.85 + leafMask * 0.95, 0.0, 1.0);
  return vec4(col, mask);
}

// Ornate Golden Tarot Backplate (visible when user orbits behind or flips the 3D slab!)
vec3 evalCardBackplate(vec2 p, vec3 Vtan, vec3 L1tan, vec3 L2tan) {
  vec2 q = p * vec2(1.0, CARD_H / CARD_W);
  vec3 col = mix(vec3(0.04, 0.025, 0.09), vec3(0.09, 0.045, 0.16), smoothstep(-1.2, 1.2, q.y));
  float bx = max(abs(q.x) - 0.84, abs(q.y) - 1.50);
  float border = smoothstep(0.016, 0.004, abs(bx)) + smoothstep(0.012, 0.003, abs(bx + 0.08));
  float r = length(q);
  float rings = smoothstep(0.014, 0.003, abs(r - 0.62)) + smoothstep(0.010, 0.003, abs(r - 0.32));
  float star = 1.0 - smoothstep(-0.01, 0.02, sdStar4(q, 0.45));
  float ornament = clamp(border + rings + star * 0.85, 0.0, 1.0);
  vec3 dummyN;
  vec3 glitter = evalMicroFlakeGlitter(p, Vtan, L1tan, L2tan, 28.0, dummyN);
  return col + vec3(0.96, 0.78, 0.44) * ornament * 0.95 + glitter * uGlitterStrength * 0.45;
}

void main() {
  vec2 screenUv = (gl_FragCoord.xy - uVpOrigin) / max(vec2(1.0), uRes);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  float ndv = max(0.0, dot(N, V));
  float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 4.2);

  // Two studio lights (overhead key + cool rim) transformed into card tangent space
  vec3 L1 = normalize(vec3(0.35, 0.88, 0.58));
  vec3 L2 = normalize(vec3(-0.68, 0.32, 0.65));

  // === Side Acrylic Bevel Walls (thickness edges of the 3D 流麻 slab!) ===
  if (abs(vLocalNormal.z) < 0.5) {
    // Dark smoky translucent acrylic slab edge with glossy Fresnel rim & internal rainbow edge dispersion!
    vec3 H1 = normalize(L1 + V);
    float spec = pow(max(0.0, dot(N, H1)), 96.0) * 1.15;
    float edgeBand = 1.0 - smoothstep(0.0, CARD_D * 0.48, abs(vLocalPos.z));
    vec3 tirIridescence = holoSpectrum(ndv * 1.6 + vLocalPos.y * 0.4) * edgeBand * uHoloStrength * 0.38;
    vec3 sideCol = vec3(0.035, 0.028, 0.055) + vec3(0.45, 0.42, 0.56) * fresnel * 0.52 + tirIridescence + vec3(1.0, 0.96, 0.92) * spec;
    sideCol = (sideCol * (2.51 * sideCol + 0.03)) / (sideCol * (2.43 * sideCol + 0.59) + 0.14);
    sideCol = pow(clamp(sideCol, 0.0, 1.0), vec3(1.0 / 2.2));
    fragColor = vec4(sideCol, 0.92);
    return;
  }

  // Transform view & lights into exact card tangent basis
  bool isFront = (vLocalNormal.z > 0.0);
  vec3 T = isFront ? uCardRight : -uCardRight;
  vec3 B = uCardUp;
  vec3 F = isFront ? uCardFwd : -uCardFwd;
  vec3 Vtan = normalize(vec3(dot(V, T), dot(V, B), max(0.15, dot(V, F))));
  vec3 L1tan = normalize(vec3(dot(L1, T), dot(L1, B), dot(L1, F)));
  vec3 L2tan = normalize(vec3(dot(L2, T), dot(L2, B), dot(L2, F)));

  // Normalized [-1, 1] card coordinates
  vec2 cardP = vec2(vLocalPos.x / (CARD_W * 0.5), vLocalPos.y / (CARD_H * 0.5));
  if (!isFront) cardP.x = -cardP.x;

  // Back side of the acrylic slab
  if (!isFront) {
    vec3 backCol = evalCardBackplate(cardP, Vtan, L1tan, L2tan);
    backCol += vec3(0.75, 0.80, 0.95) * fresnel * 0.25;
    backCol = (backCol * (2.51 * backCol + 0.03)) / (backCol * (2.43 * backCol + 0.59) + 0.14);
    backCol = pow(clamp(backCol, 0.0, 1.0), vec3(1.0 / 2.2));
    fragColor = vec4(backCol, 0.96);
    return;
  }

  // === FRONT ACRYLIC FACE: True Snell-Refracted Multi-Layer Parallax Mapping! ===
  // Refract view ray into PMMA acrylic (IOR = 1.49) to compute exact physical parallax shift per Z-plane!
  vec3 Rtan = refract(-Vtan, vec3(0.0, 0.0, 1.0), 1.0 / 1.49);
  vec2 parallaxSlope = (Rtan.xy / min(-0.22, Rtan.z)) * uParallaxDepth;
  // Convert metric parallax offset into normalized [-1, 1] card space
  vec2 pScale = vec2(2.0 / CARD_W, 2.0 / CARD_H);

  vec2 uvFoil  = cardP + parallaxSlope * 0.10 * pScale;
  vec2 uvAstro = cardP + parallaxSlope * 0.22 * pScale;
  vec2 uvBack  = cardP + parallaxSlope * 0.36 * pScale;

  // Diagnostic View 4: Quicksand Cavity Only (translucent smoky acrylic shell showing ONLY 3D drifting particles inside!)
  if (uViewMode == 4) {
    vec3 H1 = normalize(L1 + V);
    float glassSpec = pow(max(0.0, dot(N, H1)), 120.0) * 0.65;
    vec3 col = vec3(0.025, 0.020, 0.045) + vec3(0.55, 0.65, 0.90) * fresnel * 0.35 + vec3(1.0) * glassSpec;
    fragColor = vec4(col, 0.24 + fresnel * 0.35);
    return;
  }

  // Diagnostic View 2: Multi-Layer Parallax Z-Depth Separation Visualizer
  if (uViewMode == 2) {
    vec2 dummyNxy;
    float dummyHolo;
    vec4 hero = evalHeroFoilArtwork(uvFoil, uCardPreset, dummyNxy, dummyHolo);
    vec4 astro = evalAstrolabeLayer(uvAstro, uCardPreset);
    vec2 gBack = floor((uvBack + 1.0) * 10.0);
    float chk = mod(gBack.x + gBack.y, 2.0);
    vec3 col = mix(vec3(0.06, 0.10, 0.28), vec3(0.10, 0.16, 0.38), chk);       // Z = -0.36 Deep Backplate (Blue)
    col = mix(col, vec3(0.12, 0.92, 0.58), astro.a * 0.85);                    // Z = -0.22 Mid Astrolabe (Green)
    col = mix(col, vec3(1.00, 0.32, 0.56), hero.a * 0.92);                     // Z = -0.10 Foreground Art (Magenta)
    fragColor = vec4(col, 0.95);
    return;
  }

  // Evaluate Stochastic Micro-Flake Normal & Glint BRDF across two physical scales!
  vec3 flakeN1, flakeN2;
  vec3 glitterFine = evalMicroFlakeGlitter(uvFoil, Vtan, L1tan, L2tan, 38.0, flakeN1);
  vec3 glitterBold = evalMicroFlakeGlitter(uvAstro + vec2(0.17, -0.23), Vtan, L1tan, L2tan, 19.0, flakeN2);

  // Diagnostic View 3: Stochastic Micro-Flake Normal Hemisphere & Half-Vector Alignment Heatmap
  if (uViewMode == 3) {
    vec3 H1 = normalize(L1tan + Vtan);
    float align = pow(max(0.0, dot(flakeN1, H1)), 18.0);
    vec3 col = flakeN1 * 0.5 + 0.5;
    col = mix(col * 0.65, vec3(1.0, 0.95, 0.35), clamp(align * 2.5, 0.0, 1.0));
    fragColor = vec4(col, 0.98);
    return;
  }

  // Composite all 3 refracted parallax artwork layers cleanly
  vec3 backCol = evalBackplateLayer(uvBack, uCardPreset);
  vec4 astro   = evalAstrolabeLayer(uvAstro, uCardPreset);
  vec2 foilNxy;
  float holoWeight;
  vec4 hero    = evalHeroFoilArtwork(uvFoil, uCardPreset, foilNxy, holoWeight);

  vec3 col = backCol;
  col = mix(col, col + astro.rgb, astro.a);
  col = mix(col, hero.rgb, hero.a);

  // Split Mode (View 1): Left = Micro-Flake + Holo Diffraction ON, Right = Flat Ordinary Card OFF!
  bool disableEffects = (uViewMode == 1 && screenUv.x > 0.5);

  if (!disableEffects) {
    // 1. View-Angle-Dependent Holographic Diffraction Foil Sheen (vivid rainbow sweep matching final_step_495.png!)
    vec3 foilN = normalize(vec3(foilNxy, 1.0));
    float viewShift = dot(Vtan, foilN) * 2.4 + uvFoil.x * 0.85 - uvFoil.y * 0.75 + uTime * 0.10;
    vec3 rainbow = holoSpectrum(viewShift);
    vec3 H1 = normalize(L1tan + Vtan);
    float sheenBand = pow(max(0.0, dot(foilN, H1)), 5.0) * 0.85 + pow(1.0 - max(0.0, dot(foilN, Vtan)), 2.0) * 0.55;
    col += rainbow * holoWeight * sheenBand * uHoloStrength * 1.15;

    // 2. Two-scale Stochastic Micro-Flake BRDF Sparkles across hero foil & starry sky
    float flakeMask = 0.25 + 0.85 * hero.a + 0.45 * astro.a;
    col += (glitterFine * 0.85 + glitterBold * 0.95) * flakeMask * uGlitterStrength;
  }

  // Outer glossy PMMA acrylic front cover specular reflection + crisp chamfer rim
  vec3 H1w = normalize(L1 + V);
  float glassSpec = pow(max(0.0, dot(N, H1w)), 140.0) * 0.58;
  float edgeRim = smoothstep(0.92, 1.0, max(abs(cardP.x), abs(cardP.y)));
  col += vec3(0.75, 0.82, 1.0) * fresnel * 0.22 + vec3(1.0, 0.98, 0.95) * glassSpec;
  col = mix(col, vec3(0.28, 0.24, 0.34), edgeRim * 0.55);

  // Subtle dark acrylic inner frame border so outer rim reads razor-crisp like final_step_495.png
  float outerBorder = smoothstep(0.96, 0.995, max(abs(cardP.x), abs(cardP.y)));
  col *= 1.0 - outerBorder * 0.72;

  // Filmic ACES tonemap + sRGB
  col = max(col, vec3(0.0));
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));

  if (uViewMode == 1 && abs(screenUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) {
    col = vec3(0.65, 0.92, 1.0);
  }

  // Slight transparency (~0.84) when viewing front so real 3D viscous quicksand particles floating right in front
  // and inside the acrylic cavity blend seamlessly with physical depth!
  fragColor = vec4(col, 0.94);
}
