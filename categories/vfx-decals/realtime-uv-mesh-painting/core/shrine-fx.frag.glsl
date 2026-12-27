precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform int uMode; // 0: Rich Night Sakura Shrine Backdrop, 1: Floor Ritual Circle, 2: 2D UV Atlas, 3: Vertical Floating 3D Golden Magic Halo!
uniform float uTime;
uniform vec2 uRes;
uniform sampler2D uPaintDilated;
uniform sampler2D uUvMaskTex;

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

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise2(p);
    p = p * 2.04 + vec2(7.3, 13.1);
    a *= 0.5;
  }
  return v;
}

// True 5-petal rounded cherry-blossom icon SDF (used on golden magic circle rim & shrine lanterns!)
float sakuraIcon(vec2 p, float rad) {
  float a = atan(p.y, p.x);
  float r = length(p);
  float shape = rad * (0.44 + 0.56 * pow(0.5 + 0.5 * cos(a * 5.0), 1.35));
  return 1.0 - smoothstep(shape - 0.012, shape + 0.010, r);
}

// Delicate Translucent Antique-Gold Vertical 3D Magic Halo behind the Spirit Fox (matching final_step_403.png!)
vec4 evalVerticalMagicHalo(vec2 uv) {
  vec2 p = uv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float a = atan(p.y, p.x);
  float rotSlow = a + uTime * 0.14;

  // Wafer-thin concentric champagne-gold sacred rings (zero blown-out white!)
  float outerRing = smoothstep(0.0085, 0.0022, abs(r - 0.90))
                  + smoothstep(0.0065, 0.0018, abs(r - 0.84))
                  + smoothstep(0.0060, 0.0018, abs(r - 0.65));

  // Two interlocking thin golden squares -> delicate 8-pointed celestial star
  float star = 0.0;
  for (int sq = 0; sq < 2; sq++) {
    float ang = uTime * (sq == 0 ? 0.10 : -0.10) + float(sq) * 0.785398;
    float c = cos(ang);
    float s = sin(ang);
    vec2 q = abs(mat2(c, -s, s, c) * p);
    float boxD = abs(max(q.x, q.y) - 0.62);
    star = max(star, smoothstep(0.0075, 0.0020, boxD));
  }

  // Fine engraved celestial degree ticks between r=0.84 and r=0.90
  float ticks = step(0.84, r) * step(r, 0.90) * smoothstep(0.72, 0.94, sin(rotSlow * 36.0));

  // 4 delicate translucent 5-petal sakura emblems orbiting on the outer ring
  float emblems = 0.0;
  float emblemCore = 0.0;
  for (int i = 0; i < 4; i++) {
    float ang = float(i) * 1.570796 + 0.62 + uTime * 0.12;
    vec2 c = vec2(cos(ang), sin(ang)) * 0.86;
    emblems = max(emblems, sakuraIcon(p - c, 0.095));
    emblemCore = max(emblemCore, 1.0 - smoothstep(0.015, 0.032, length(p - c)));
  }

  // Tiny 4-point diamond sparkles floating along the ring
  float sparkles = 0.0;
  for (int i = 0; i < 6; i++) {
    float ang = float(i) * 1.04719 + uTime * -0.15;
    vec2 sc = vec2(cos(ang), sin(ang)) * 0.74;
    vec2 sp = abs(p - sc);
    sparkles = max(sparkles, 1.0 - smoothstep(0.018, 0.042, pow(sp.x, 0.55) + pow(sp.y, 0.55)));
  }

  float lineMask = clamp(outerRing * 0.72 + star * 0.52 + ticks * 0.34, 0.0, 1.0);
  float softGlow = exp(-pow((r - 0.86) * 12.0, 2.0)) * 0.10 + exp(-r * r * 3.8) * 0.07;

  vec3 goldCol = vec3(0.88, 0.72, 0.42);
  vec3 blossomCol = mix(vec3(0.92, 0.68, 0.48), vec3(0.92, 0.42, 0.52), emblemCore);
  vec3 col = goldCol * (lineMask * 0.64 + softGlow + sparkles * 0.65) + blossomCol * emblems * 0.56;
  float alpha = clamp(lineMask * 0.52 + emblems * 0.55 + sparkles * 0.55 + softGlow, 0.0, 0.72);
  return vec4(col, alpha);
}

// Delicate dark-plum shrine floor stage & subtle antique-gold magic circle (blends smoothly into dark bushes!)
vec4 evalFloorMagicCircle(vec2 uv) {
  vec2 p = uv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float a = atan(p.y, p.x);
  vec3 stageCol = mix(vec3(0.24, 0.10, 0.22), vec3(0.10, 0.04, 0.13), smoothstep(0.08, 0.92, r));

  float rings = smoothstep(0.010, 0.0025, abs(r - 0.88))
              + smoothstep(0.008, 0.0020, abs(r - 0.80))
              + smoothstep(0.008, 0.0020, abs(r - 0.52));

  float starLine = 0.0;
  for (int i = 0; i < 5; i++) {
    float ang0 = float(i) * 1.256637 + uTime * 0.06;
    float ang1 = float(i + 2) * 1.256637 + uTime * 0.06;
    vec2 pa = vec2(cos(ang0), sin(ang0)) * 0.78;
    vec2 pb = vec2(cos(ang1), sin(ang1)) * 0.78;
    vec2 e = pb - pa;
    float h = clamp(dot(p - pa, e) / max(1e-5, dot(e, e)), 0.0, 1.0);
    starLine = max(starLine, smoothstep(0.009, 0.0022, length(p - pa - e * h)));
  }

  float blossoms = 0.0;
  for (int i = 0; i < 6; i++) {
    float ang = float(i) * 1.04719 - uTime * 0.05;
    blossoms = max(blossoms, sakuraIcon(p - vec2(cos(ang), sin(ang)) * 0.66, 0.08));
  }

  float ticks = step(0.80, r) * step(r, 0.88) * smoothstep(0.65, 0.92, sin((a + uTime * 0.08) * 28.0));
  vec3 gold = vec3(0.88, 0.68, 0.36);
  vec3 col = stageCol + gold * (rings * 0.42 + starLine * 0.28 + ticks * 0.24 + blossoms * 0.34);

  return vec4(col, (1.0 - smoothstep(0.76, 1.0, r)) * 0.86);
}

// Hanging glowing red shrine lantern (chochin) with sakura crest
void drawLantern(vec2 q, vec2 center, float scale, inout vec3 col) {
  vec2 d = (q - center) / scale;
  // Warm radial lantern glow in night air
  col += vec3(0.95, 0.30, 0.18) * exp(-dot(d, d) * 1.8) * 0.32;
  // Oval lantern paper body
  vec2 body = d * vec2(1.18, 0.92);
  float bd = length(body);
  if (bd < 0.82) {
    float shade = 1.0 - smoothstep(0.0, 0.82, bd) * 0.45;
    float ribs = 0.92 + 0.08 * cos(d.y * 22.0);
    vec3 paper = mix(vec3(0.88, 0.18, 0.16), vec3(1.0, 0.62, 0.24), exp(-dot(d, d) * 3.8));
    // Dark sakura crest medallion in center of lantern
    float crest = sakuraIcon(d * 1.5, 0.36);
    paper = mix(paper * shade * ribs, vec3(0.45, 0.06, 0.10), crest * 0.65);
    col = mix(col, paper, smoothstep(0.82, 0.74, bd));
  }
  // Top & bottom dark-gold wooden caps + hanging tassel
  if (abs(d.x) < 0.34 && (abs(d.y - 0.84) < 0.11 || abs(d.y + 0.84) < 0.11)) {
    col = vec3(0.32, 0.14, 0.12);
  }
  if (abs(d.x) < 0.06 && d.y < -0.92 && d.y > -1.45) {
    col = vec3(0.85, 0.46, 0.22);
  }
}

// Rich procedural Night Sakura Shrine backdrop matching final_step_403.png & final_step_338.png!
vec3 renderSakuraShrineBackdrop(vec2 uv) {
  float aspect = uRes.x / max(1.0, uRes.y);
  vec2 q = (uv - 0.5) * vec2(aspect, 1.0);

  // 1. Deep twilight indigo-plum moonlit sky
  vec3 col = mix(vec3(0.24, 0.11, 0.28), vec3(0.09, 0.06, 0.20), smoothstep(0.15, 0.95, uv.y));

  // Soft pale full moon upper-left
  vec2 moonPos = vec2(-0.34, 0.22);
  col += vec3(0.48, 0.38, 0.54) * exp(-dot(q - moonPos, q - moonPos) * 18.0) * 0.42;
  col = mix(col, vec3(0.76, 0.66, 0.60), smoothstep(0.115, 0.102, length(q - moonPos)) * 0.45);

  // Distant layered twilight misty shrine mountains
  float m1 = -0.02 + 0.14 * sin(q.x * 3.1 + 0.8) + 0.06 * cos(q.x * 7.4);
  if (q.y < m1) col = mix(col, vec3(0.18, 0.10, 0.28), 0.78);

  // 2. Vermilion Shrine Torii Gate Pillars + Curved Crossbeam + Shimenawa Rope & White Shide Zigzags
  float pillarL = smoothstep(0.044, 0.036, abs(q.x + 0.44)) * step(q.y, 0.38);
  float pillarR = smoothstep(0.044, 0.036, abs(q.x - 0.44)) * step(q.y, 0.38);
  float beamY = 0.36 + 0.045 * pow(abs(q.x), 1.6);
  float topBeam = smoothstep(0.034, 0.026, abs(q.y - beamY)) * step(abs(q.x), 0.66);
  float subBeam = smoothstep(0.020, 0.014, abs(q.y - 0.27)) * step(abs(q.x), 0.54);
  float torii = clamp(pillarL + pillarR + topBeam + subBeam, 0.0, 1.0);
  vec3 toriiCol = mix(vec3(0.46, 0.10, 0.18), vec3(0.68, 0.18, 0.22), smoothstep(-0.3, 0.4, q.y));
  col = mix(col, toriiCol, torii * 0.90);

  // Hanging golden shimenawa rope curving between torii pillars
  float ropeY = 0.28 + 0.09 * pow(abs(q.x) / 0.45, 2.0);
  float rope = smoothstep(0.011, 0.004, abs(q.y - ropeY)) * step(abs(q.x), 0.46);
  col = mix(col, vec3(0.76, 0.58, 0.34), rope);

  // Warm shrine lanterns left & right (2 larger outer + 2 smaller inner)
  drawLantern(q, vec2(-0.66, 0.18), 0.088, col);
  drawLantern(q, vec2( 0.66, 0.18), 0.088, col);
  drawLantern(q, vec2(-0.34, 0.08), 0.052, col);
  drawLantern(q, vec2( 0.34, 0.08), 0.052, col);

  // 3. Moody Deep Nocturnal Cherry-Blossom Canopy & Shrine Shrubs (fine micro-blossoms, zero giant pink polka dots!)
  float edgeX = smoothstep(0.40, 0.88, abs(q.x));
  float edgeTop = smoothstep(0.32, 0.56, q.y);
  float edgeBot = smoothstep(-0.24, -0.52, q.y);
  float canopyNoise = fbm2(q * 5.2 + vec2(2.1, -1.3));
  float foliageZone = clamp(edgeX * 0.92 + edgeTop * 0.85 + edgeBot * 0.72, 0.0, 1.0);
  float foliageMask = smoothstep(0.32, 0.66, foliageZone * (0.68 + 0.52 * canopyNoise));

  if (foliageMask > 0.01) {
    // Rich dark nocturnal plum-violet leaf depth
    float midCloud = fbm2(q * 11.5 + vec2(-3.4, 4.7));
    vec3 shadowPlum = vec3(0.09, 0.03, 0.14);
    vec3 midMauve = vec3(0.24, 0.08, 0.22);
    vec3 dustySakura = vec3(0.46, 0.16, 0.33);
    vec3 leafCol = mix(shadowPlum, midMauve, smoothstep(0.28, 0.76, midCloud));

    // Fine multi-scale delicate cherry blossom speckles (q * 36 & q * 64)
    vec2 f1 = fract(q * 36.0) - 0.5;
    vec2 id1 = floor(q * 36.0);
    float h1 = hash21(id1);
    float spec1 = (1.0 - smoothstep(0.18, 0.42, length(f1 - (vec2(hash21(id1 + 3.1), hash21(id1 + 9.7)) - 0.5) * 0.45)))
                * smoothstep(0.48, 0.88, h1);

    vec2 f2 = fract(q * 64.0) - 0.5;
    vec2 id2 = floor(q * 64.0);
    float h2 = hash21(id2);
    vec2 j2 = (vec2(hash21(id2 + 5.7), hash21(id2 + 13.3)) - 0.5) * 0.68;
    float spec2 = (1.0 - smoothstep(0.14, 0.36, length(f2 - j2))) * smoothstep(0.56, 0.92, h2);

    leafCol = mix(leafCol, dustySakura, clamp(spec1 * 0.55 + spec2 * 0.42, 0.0, 1.0));
    leafCol += vec3(0.68, 0.32, 0.50) * spec2 * smoothstep(0.55, 0.90, midCloud) * 0.32;

    // Subtle warm glow cast by the 4 hanging shrine lanterns onto nearby dark petals
    float lanternWarm = exp(-dot(q - vec2(-0.66, 0.18), q - vec2(-0.66, 0.18)) * 9.0)
                      + exp(-dot(q - vec2( 0.66, 0.18), q - vec2( 0.66, 0.18)) * 9.0);
    leafCol += vec3(0.32, 0.11, 0.15) * lanternWarm;
    col = mix(col, leafCol, foliageMask * 0.92);
  }

  // Soft warm dusty-violet aura behind the 3D golden halo & spirit fox
  col += vec3(0.28, 0.13, 0.28) * exp(-dot(q * vec2(1.1, 1.3), q * vec2(1.1, 1.3)) * 2.8) * 0.48;
  return col;
}

void main() {
  if (uMode == 1) {
    fragColor = evalFloorMagicCircle(vUv);
    return;
  }

  if (uMode == 3) {
    fragColor = evalVerticalMagicHalo(vUv);
    return;
  }

  if (uMode == 2) {
    // Diagnostic View 2: Live 2D UV Paint Atlas + UV Island Mask + Gutter Dilation Visualization
    float aspect = uRes.x / max(1.0, uRes.y);
    vec2 p = (vUv - 0.5) * vec2(aspect, 1.0) * 1.12 + 0.5;
    if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) {
      fragColor = vec4(0.06, 0.05, 0.09, 1.0);
      return;
    }
    vec4 paint = texture(uPaintDilated, p);
    vec2 maskInfo = texture(uUvMaskTex, p).rg;
    float inside = maskInfo.r;

    vec2 grid = floor(p * 32.0);
    float chk = mod(grid.x + grid.y, 2.0);
    vec3 gutterBg = mix(vec3(0.06, 0.05, 0.09), vec3(0.09, 0.08, 0.13), chk);
    vec3 islandBg = mix(vec3(0.16, 0.18, 0.28), vec3(0.20, 0.22, 0.34), chk);
    vec3 bg = mix(gutterBg, islandBg, inside);

    float isDilatedGutter = (1.0 - inside) * step(0.02, paint.a);
    vec3 col = mix(bg, paint.rgb, paint.a);
    col = mix(col, mix(paint.rgb, vec3(0.22, 0.92, 1.0), 0.45), isDilatedGutter * 0.85);

    float border = step(0.992, max(abs(p.x - 0.5), abs(p.y - 0.5)) * 2.0);
    col = mix(col, vec3(0.85, 0.72, 0.42), border);
    fragColor = vec4(col, 1.0);
    return;
  }

  fragColor = vec4(renderSakuraShrineBackdrop(vUv), 1.0);
}
