precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneTex;
uniform sampler2D uFogMaskTex;
uniform vec2 uRes;
uniform float uTime;
uniform float uRainDensity;
uniform float uDropSpeed;
uniform float uFogBlur;
uniform float uRefractStrength;
uniform float uRimIntensity;
uniform float uChromatic;
uniform int uViewMode; // 0: Full, 1: Split ON/OFF, 2: Normals+Trail, 3: Layer RGB, 4: Focus LOD Heatmap

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

struct DropSample {
  vec2 normalXY;   // analytical convex dome XY gradient in screen space
  float mask;      // [0, 1] droplet coverage
  float radial;    // [0, 1] normalized distance from droplet center (for crisp glass rim)
  float trailClear;// [0, 1] wiped condensation wake behind sliding drops
  float trailBead; // [0, 1] trailing micro-bead mask (diagnostic)
};

// Analytical sleek oval/teardrop dome normal (no dFdx quad blocks, no 3x finite-difference ALU cost)
void evalTeardrop(
  vec2 delta,
  float radius,
  float taper,
  float elongY,
  float dropWeight,
  inout DropSample acc,
  bool isTrailBead
) {
  // Subtle natural water-bead teardrop: plump gravity-sagging base, gently narrowed upper neck
  float yNorm = delta.y / max(1e-4, radius);
  float pinch = 1.0 + smoothstep(-0.25, 0.95, yNorm) * taper;
  float yScale = ((delta.y > 0.0) ? (1.0 - taper * 0.24) : 1.04) / max(0.7, elongY);

  vec2 u = vec2(delta.x * pinch, delta.y * yScale) / max(1e-4, radius);
  float r2 = dot(u, u);
  if (r2 >= 1.0) return;

  float r = sqrt(r2);
  // Crisp anti-aliased water boundary
  float m = smoothstep(1.0, 0.87, r) * dropWeight;
  if (m <= 0.001) return;

  // Analytical outward slope of spherical meniscus dome
  vec2 nxy = vec2(u.x * pinch, u.y * yScale) * mix(0.75, 1.38, r2);

  if (m > acc.mask) {
    float blend = smoothstep(acc.mask - 0.12, acc.mask + 0.12, m);
    acc.normalXY = mix(acc.normalXY, nxy, blend);
    acc.radial = mix(acc.radial, r, blend);
    acc.mask = max(acc.mask, m);
  }
  if (isTrailBead) {
    acc.trailBead = max(acc.trailBead, m);
  }
}

// Organic static condensation beads (rotated coordinate domains prevent grid rows)
DropSample evalStaticBeads(vec2 uvAspect, float t, float gridScale, float angle, float density, float minR, float maxR, float seedOffset) {
  DropSample res = DropSample(vec2(0.0), 0.0, 0.0, 0.0, 0.0);
  float c = cos(angle);
  float s = sin(angle);
  mat2 rot = mat2(c, -s, s, c);
  mat2 invRot = mat2(c, s, -s, c);

  vec2 p = rot * uvAspect * gridScale;
  vec2 id = floor(p);
  vec2 gv = fract(p) - 0.5;

  float spawn = hash12(id + seedOffset);
  if (spawn > density) return res;

  vec2 rnd = hash22(id + seedOffset + 37.2);
  vec2 pos = (rnd - 0.5) * 0.54;

  // Gentle organic appearance/evaporation cycle
  float life = fract(t * 0.025 + hash12(id + seedOffset + 91.0));
  float fade = smoothstep(0.0, 0.07, life) * smoothstep(1.0, 0.82, life);

  float rad = mix(minR, maxR, hash12(id + seedOffset + 153.4)) * (0.85 + 0.15 * fade);
  float elong = mix(1.02, 1.24, hash12(id + seedOffset + 211.7));
  vec2 deltaScreen = invRot * (gv - pos);
  evalTeardrop(deltaScreen, rad, 0.12, elong, fade, res, false);
  return res;
}

// Gravity-sliding meandering teardrops + pinched trailing micro-beads + fog-clearing wake
DropSample evalSlidingLayer(vec2 uvAspect, float t, vec2 cellCount, float density, float minR, float maxR, float seedOffset) {
  DropSample res = DropSample(vec2(0.0), 0.0, 0.0, 0.0, 0.0);

  vec2 p = uvAspect * cellCount;
  float scrollY = t * 0.24;
  p.y += scrollY;

  vec2 id = floor(p);
  vec2 gv = fract(p) - 0.5;

  float colRand = hash12(vec2(id.x, seedOffset));
  float cellRand = hash12(id + seedOffset * 13.7);
  if (cellRand > density) return res;

  float localT = t * (0.68 + 0.44 * hash12(id + 5.1)) + colRand * 6.28318 + cellRand * 12.566;

  // Stick-slip gravity motion bounded safely within [-0.31, +0.31] so teardrop never clips top/bottom cell borders
  float y = -sin(localT + sin(localT + sin(localT) * 0.52)) * 0.31;

  // Lateral meandering wiggle bounded safely within [-0.24, +0.24] so drop never clips left/right cell borders
  float wPhase = uvAspect.y * cellCount.y * 0.65 + colRand * 19.3;
  float wiggle = sin(wPhase * 3.2) * pow(sin(wPhase * 1.6 + 0.7), 2.0) * 0.13;
  float x = (hash12(id + 73.9) - 0.5) * 0.22 + wiggle;

  float cellAspect = cellCount.y / cellCount.x;
  vec2 dropPos = vec2(x, y);
  vec2 dMain = (gv - dropPos) * vec2(cellAspect, 1.0);

  float mainRad = mix(minR, maxR, hash12(id + 141.2));
  // Natural sleek oval/teardrop silhouette strictly inside cell bounds
  evalTeardrop(dMain, mainRad, 0.20, 1.20, 1.0, res, false);

  // Fog-clearing wake strictly above the descending drop (gv.y > dropPos.y)
  float aboveDrop = smoothstep(dropPos.y - 0.02, dropPos.y + 0.05, gv.y);
  float trailFade = smoothstep(0.50, dropPos.y, gv.y);
  float dxTrail = abs((gv.x - x) * cellAspect);
  float trailWidth = mainRad * mix(0.82, 0.36, clamp((gv.y - dropPos.y) / 0.85, 0.0, 1.0));
  float trailMask = (1.0 - smoothstep(trailWidth * 0.52, trailWidth * 1.15, dxTrail)) * aboveDrop * trailFade;
  res.trailClear = clamp(trailMask * 0.92, 0.0, 1.0);

  // Delicate pinched trailing micro-beads left in the wake above the sliding drop
  if (gv.y > dropPos.y + 0.03) {
    float trailSteps = 7.0;
    float ty = fract((gv.y - scrollY) * trailSteps) - 0.5;
    float tid = floor((gv.y - scrollY) * trailSteps);
    float beadAlive = step(0.36, hash12(vec2(id.x * 17.0 + seedOffset, tid)));
    if (beadAlive > 0.5) {
      float jitterX = (hash12(vec2(tid, id.x + 9.3)) - 0.5) * 0.032;
      vec2 dBead = vec2((gv.x - (x + jitterX)) * cellAspect, ty / trailSteps);
      float beadRad = mainRad * mix(0.42, 0.20, clamp((gv.y - dropPos.y) / 0.85, 0.0, 1.0));
      float beadWeight = smoothstep(0.49, dropPos.y + 0.06, gv.y) * smoothstep(dropPos.y + 0.01, dropPos.y + 0.12, gv.y);
      evalTeardrop(dBead, beadRad, 0.10, 1.08, beadWeight, res, true);
    }
  }

  return res;
}

// Fast 5-tap Vogel disc mipmap fetch: buttery frosted bokeh with zero bilinear mip blockiness
vec3 sampleFrostedGlass(vec2 uv, float lod) {
  if (lod < 0.04) {
    return textureLod(uSceneTex, clamp(uv, 0.002, 0.998), 0.0).rgb;
  }
  float r = (0.0012 + lod * 0.0026);
  float aspect = uRes.x / max(1.0, uRes.y);
  vec2 scale = vec2(r / aspect, r);

  vec3 acc = textureLod(uSceneTex, clamp(uv, 0.002, 0.998), lod).rgb * 0.32;
  acc += textureLod(uSceneTex, clamp(uv + vec2( 0.866,  0.500) * scale, 0.002, 0.998), lod).rgb * 0.17;
  acc += textureLod(uSceneTex, clamp(uv + vec2(-0.866,  0.500) * scale, 0.002, 0.998), lod).rgb * 0.17;
  acc += textureLod(uSceneTex, clamp(uv + vec2( 0.500, -0.866) * scale, 0.002, 0.998), lod).rgb * 0.17;
  acc += textureLod(uSceneTex, clamp(uv + vec2(-0.500, -0.866) * scale, 0.002, 0.998), lod).rgb * 0.17;
  return acc;
}

vec3 turboRamp(float x) {
  x = clamp(x, 0.0, 1.0);
  vec3 a = vec3(0.11, 0.24, 0.65);
  vec3 b = vec3(0.10, 0.78, 0.72);
  vec3 c = vec3(0.96, 0.78, 0.16);
  vec3 d = vec3(0.88, 0.20, 0.12);
  if (x < 0.33) return mix(a, b, x / 0.33);
  if (x < 0.66) return mix(b, c, (x - 0.33) / 0.33);
  return mix(c, d, (x - 0.66) / 0.34);
}

void main() {
  float aspect = uRes.x / max(1.0, uRes.y);
  vec2 uvAspect = (vUv - 0.5) * vec2(aspect, 1.0);
  float t = uTime * uDropSpeed;

  // Interactive LMB wiper mask (smooth bilinear 0.25x ping-pong RT, zero blocky dFdx!)
  vec2 fogMaskSample = texture(uFogMaskTex, vUv).rg;
  float wiperClear = smoothstep(0.08, 0.92, fogMaskSample.r);
  float wiperEdgeDamp = fogMaskSample.g;

  float dStatic = clamp(0.45 + uRainDensity * 0.45, 0.0, 0.96);
  float dSlide  = clamp(0.36 + uRainDensity * 0.50, 0.0, 0.92);

  // Layer 1 & 2: Two rotated organic static condensation layers (fine micro-beads + mid-small oval beads)
  DropSample stFine = evalStaticBeads(uvAspect, t, 20.5, 0.41, dStatic, 0.09, 0.19, 11.0);
  DropSample stMid  = evalStaticBeads(uvAspect + vec2(0.17, -0.23), t, 12.2, -0.54, dStatic * 0.88, 0.13, 0.24, 73.0);

  // Layer 3 & 4: Sleek medium & hero gravity-sliding teardrops + trailing micro-beads (100% clip-free bounds)
  DropSample slMed   = evalSlidingLayer(uvAspect + vec2(0.08, 0.0), t * 0.92, vec2(8.0, 4.0), dSlide, 0.068, 0.102, 31.0);
  DropSample slLarge = evalSlidingLayer(uvAspect - vec2(0.21, 0.13), t * 0.74, vec2(5.2, 2.6), dSlide * 0.90, 0.064, 0.098, 107.0);

  // Combine fog-clearing trails from sliding drops + interactive LMB wiper
  float trailClear = max(slMed.trailClear, slLarge.trailClear);
  float totalClear = clamp(max(trailClear, wiperClear), 0.0, 1.0);

  // Sliding drops & LMB finger wiper sweep away fine condensation beads in their path
  float staticKeep = 1.0 - smoothstep(0.15, 0.65, totalClear);
  stFine.mask *= staticKeep;
  stMid.mask  *= staticKeep;

  // Priority merge: Hero sliding > Medium sliding > Mid static > Fine static
  vec2 nxy = stFine.normalXY * stFine.mask;
  float dropMask = stFine.mask;
  float radial = stFine.radial * stFine.mask;

  if (stMid.mask > 0.01) {
    float w = smoothstep(dropMask - 0.10, dropMask + 0.12, stMid.mask);
    nxy = mix(nxy, stMid.normalXY, w);
    radial = mix(radial, stMid.radial, w);
    dropMask = max(dropMask, stMid.mask);
  }
  if (slMed.mask > 0.01) {
    float w = smoothstep(0.0, 0.30, slMed.mask);
    nxy = mix(nxy, slMed.normalXY, w);
    radial = mix(radial, slMed.radial, w);
    dropMask = max(dropMask, slMed.mask);
  }
  if (slLarge.mask > 0.01) {
    float w = smoothstep(0.0, 0.30, slLarge.mask);
    nxy = mix(nxy, slLarge.normalXY, w);
    radial = mix(radial, slLarge.radial, w);
    dropMask = max(dropMask, slLarge.mask);
  }

  float effectiveLod = uFogBlur * (1.0 - totalClear) * (1.0 - dropMask);

  // Diagnostic Views 2, 3, 4
  if (uViewMode == 2) {
    vec2 encN = nxy * 0.5 + 0.5;
    vec3 viz = mix(vec3(0.04, 0.06, 0.10), vec3(encN, 0.55), dropMask);
    viz.b = max(viz.b, totalClear * 0.90);
    viz.g = max(viz.g, wiperClear * 0.52);
    fragColor = vec4(viz, 1.0);
    return;
  }

  if (uViewMode == 3) {
    float slideMain = max(slMed.mask * (1.0 - slMed.trailBead), slLarge.mask * (1.0 - slLarge.trailBead));
    float trailComp = max(max(slMed.trailBead, slLarge.trailBead), trailClear * 0.42);
    float staticComp = max(stFine.mask, stMid.mask);
    vec3 viz = vec3(0.03, 0.04, 0.07)
      + vec3(1.0, 0.28, 0.20) * slideMain
      + vec3(0.20, 0.96, 0.55) * trailComp
      + vec3(0.24, 0.62, 1.00) * staticComp
      + vec3(0.95, 0.85, 0.30) * wiperClear * 0.35;
    fragColor = vec4(viz, 1.0);
    return;
  }

  if (uViewMode == 4) {
    float lodNorm = clamp(effectiveLod / max(0.5, uFogBlur), 0.0, 1.0);
    vec3 viz = turboRamp(lodNorm);
    viz += vec3(0.18) * smoothstep(0.75, 0.98, radial) * dropMask;
    fragColor = vec4(viz, 1.0);
    return;
  }

  // Split comparison mode (View 1): Left = Full Rain on Glass, Right = Frosted Glass Only
  if (uViewMode == 1 && vUv.x > 0.5) {
    vec3 fogCol = sampleFrostedGlass(vUv, uFogBlur);
    fogCol = mix(fogCol, fogCol * 0.95 + vec3(0.015, 0.023, 0.038), clamp(uFogBlur / 3.8, 0.0, 1.0) * 0.58);
    if (abs(vUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) fogCol = vec3(0.45, 0.85, 1.0);
    fragColor = vec4(fogCol, 1.0);
    return;
  }

  // 1. Frosted / wiped exterior window glass (completely smooth, zero blocky displacement!)
  float glassLod = uFogBlur * (1.0 - totalClear);
  vec3 glassCol = sampleFrostedGlass(vUv, glassLod);

  // Subtle translucent mist veil only on un-wiped frosted regions
  float frostVeil = (1.0 - totalClear) * clamp(uFogBlur / 3.8, 0.0, 1.0);
  glassCol = mix(glassCol, glassCol * 0.95 + vec3(0.015, 0.023, 0.038), frostVeil * 0.58);
  // Very delicate wet sheen around the LMB wiped boundary
  glassCol += vec3(0.022, 0.036, 0.056) * wiperEdgeDamp * 0.35;

  // 2. Crystal-clear water droplet interior: 180-deg inverted lens refraction + razor-thin glass rim
  vec3 finalCol = glassCol;
  if (dropMask > 0.002) {
    vec2 aspectFix = vec2(1.0 / aspect, 1.0);
    vec2 refrOffset = nxy * uRefractStrength * aspectFix;
    vec2 uvR = clamp(vUv - refrOffset * (1.0 + uChromatic), 0.002, 0.998);
    vec2 uvG = clamp(vUv - refrOffset, 0.002, 0.998);
    vec2 uvB = clamp(vUv - refrOffset * (1.0 - uChromatic), 0.002, 0.998);

    vec3 refrCol;
    refrCol.r = textureLod(uSceneTex, uvR, 0.0).r;
    refrCol.g = textureLod(uSceneTex, uvG, 0.0).g;
    refrCol.b = textureLod(uSceneTex, uvB, 0.0).b;

    // Slight clarity boost inside liquid lens while keeping dark midnight navy deeply transparent
    refrCol *= 1.15;

    // Unit 3D water dome normal
    float len2 = min(0.95, dot(nxy, nxy) * 0.58);
    vec3 N = normalize(vec3(nxy * 0.76, sqrt(max(0.05, 1.0 - len2))));
    vec3 V = vec3(0.0, 0.0, 1.0);

    // Subtle dark TIR meniscus edge right at bottom-outer perimeter so drops stand out cleanly over bright yellow bokeh
    float rimOuter = smoothstep(0.68, 0.96, radial);
    float bottomArc = clamp(-N.y * 0.75 + 0.35, 0.0, 1.0);
    refrCol *= (1.0 - rimOuter * (0.28 + 0.24 * bottomArc));

    // Hair-thin luminous glass-bead Fresnel rim (keeps droplet center dark & transparent like real glass water!)
    float NdotV = clamp(N.z, 0.0, 1.0);
    float thinRim = pow(1.0 - NdotV, 4.4) * smoothstep(0.42, 0.94, radial);

    // Directional top-left & upper-right glass rim crescents matching reference lighting
    vec3 L1 = normalize(vec3(-0.48, 0.66, 0.58));
    vec3 H1 = normalize(L1 + V);
    float specPinpoint = pow(max(0.0, dot(N, H1)), 92.0) * 1.45;
    float specCrescent = pow(max(0.0, dot(N, L1)), 4.0) * smoothstep(0.62, 0.95, radial) * 0.58;

    // Opposite lower-right internal caustic focus (picks up bright backlit neon color!)
    vec3 L2 = normalize(vec3(0.40, -0.68, 0.61));
    float causticArc = pow(max(0.0, dot(N, L2)), 7.0) * smoothstep(0.56, 0.94, radial);

    // Rim reflects cool icy night sky over dark regions, and glows with vivid backlit neon over bokeh discs
    vec3 skyTint = vec3(0.46, 0.68, 0.96);
    vec3 rimCol = (skyTint * 0.58 + refrCol * 1.55) * thinRim * 1.15 * uRimIntensity;
    vec3 specCol = (vec3(0.92, 0.97, 1.0) * specPinpoint + (skyTint * 0.75 + refrCol * 0.85) * specCrescent) * uRimIntensity;
    vec3 causticCol = (refrCol * 1.25 + vec3(0.20, 0.32, 0.50)) * causticArc * 0.72 * uRimIntensity;

    vec3 dropCol = refrCol + rimCol + specCol + causticCol;
    finalCol = mix(glassCol, dropCol, dropMask);
  }

  if (uViewMode == 1 && abs(vUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) {
    finalCol = vec3(0.45, 0.85, 1.0);
  }

  // Gentle hue-safe highlight shoulder
  float hi = max(finalCol.r, max(finalCol.g, finalCol.b));
  if (hi > 1.0) {
    finalCol *= (1.0 + (hi - 1.0) * 0.25) / hi;
  }
  fragColor = vec4(finalCol, 1.0);
}
