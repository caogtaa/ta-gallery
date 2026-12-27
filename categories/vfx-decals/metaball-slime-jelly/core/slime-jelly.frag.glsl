precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform mat4 uInvProj;
uniform mat4 uInvView;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uSmoothK;
uniform float uAbsorption;
uniform float uBubbles;
uniform float uIor;
uniform float uSodaMode;
uniform int uViewMode;
uniform int uMaxSteps;

uniform vec3 uBoundsCenter;
uniform float uBoundsRadius;
uniform vec4 uBlobs[4];     // xyz = center, w = radius (<= 0 disables lobe)
uniform vec4 uDeform[4];    // x = xzScale, y = yScale, z = wobblePhase, w = jellyAmp
uniform vec2 uFacing[4];    // normalized xz facing direction for glowing oval eyes
uniform vec4 uDews[6];      // xyz = golden teardrop world pos, w = brightness / pulse
uniform vec4 uHoverCursor;  // xyz = courtyard cursor, w = alpha

const float PI = 3.14159265;
const float COURT_RADIUS = 4.25;

// --- Compact deterministic hashes & smooth noise ---
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}

float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  v += 0.65 * vnoise2(p);
  v += 0.35 * vnoise2(p * 2.13 + vec2(17.1, 9.7));
  return v;
}

// --- Smooth-Min (C2 Cubic Polynomial, Inigo Quilez) & Smooth-Max ---
float sminCubic(float a, float b, float k, out float hOut) {
  float kk = max(k, 1e-4);
  float h = max(kk - abs(a - b), 0.0) / kk;
  hOut = h;
  return min(a, b) - h * h * h * kk * (1.0 / 6.0);
}

float smaxQuad(float a, float b, float k) {
  float kk = max(k, 1e-4);
  float h = max(kk - abs(a - b), 0.0) / kk;
  return max(a, b) + h * h * kk * 0.25;
}

// --- Ray-Sphere intersection for tight bounding-sphere early-out ---
vec2 intersectSphere(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  float cc = dot(oc, oc) - r * r;
  float h = b * b - cc;
  if (h < 0.0) return vec2(1e9, -1e9);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

// --- Plump Mochi-Dome Lobe SDF with volume-preserving elastic squash & ground fillet ---
float sdMochiLobe(vec3 p, vec4 blob, vec4 def) {
  float r = blob.w;
  vec3 q = p - blob.xyz;
  q.xz /= max(def.x, 0.45);
  q.y  /= max(def.y, 0.45);

  // Plump teardrop-mochi profile: wider lush belly near bottom, gently rounded crown
  float hNorm = clamp((q.y + r * 0.65) / max(r * 1.65, 1e-3), 0.0, 1.0);
  float bellyProfile = mix(1.20, 0.78, smoothstep(0.0, 1.0, hNorm));
  q.xz /= bellyProfile;

  float d = length(q) - r;

  // Elastic jelly jiggle & effervescent soda ripple waves
  float waveAmp = def.w * (1.0 + uSodaMode * 0.55);
  if (waveAmp > 0.001) {
    float ripple = sin(q.y * 6.8 - uTime * 5.4 + def.z) * 0.019
                 + sin(q.x * 5.2 + q.z * 4.6 + uTime * 4.0 + def.z) * 0.012
                 + uSodaMode * sin(length(q.xz) * 9.0 - uTime * 7.2) * 0.014;
    d += ripple * waveAmp * r * (0.35 + 0.65 * hNorm);
  }

  // Smooth ground flattening so the jelly skirt hugs y = 0 organically
  float groundPlane = -p.y + 0.012;
  d = smaxQuad(d, groundPlane, 0.17 * r);
  return d * 0.76; // Conservative Lipschitz factor for zero overshooting
}

// --- 4-Lobe Smooth-Min Metaball Jelly Field ---
float mapSlime(vec3 p, out float bridgeFactor) {
  float d = sdMochiLobe(p, uBlobs[0], uDeform[0]);
  float bridge = 0.0;
  float k = uSmoothK * (1.0 + uSodaMode * 0.22);

  for (int i = 1; i < 4; i++) {
    if (uBlobs[i].w > 0.01) {
      float di = sdMochiLobe(p, uBlobs[i], uDeform[i]);
      float h = 0.0;
      d = sminCubic(d, di, k, h);
      bridge = max(bridge, h);
    }
  }
  bridgeFactor = bridge;
  return d;
}

float mapSlimeOnly(vec3 p) {
  float dummy;
  return mapSlime(p, dummy);
}

vec3 calcNormal(vec3 p) {
  const float e = 0.0032;
  const vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * mapSlimeOnly(p + k.xyy * e) +
    k.yyx * mapSlimeOnly(p + k.yyx * e) +
    k.yxy * mapSlimeOnly(p + k.yxy * e) +
    k.xxx * mapSlimeOnly(p + k.xxx * e)
  );
}

// --- True Linear-Space Courtyard Canopy & Sky Backdrop (for reflections & upper vista) ---
vec3 sampleCanopySky(vec3 rd, vec3 L) {
  float up = clamp(rd.y, 0.0, 1.0);
  vec3 mistHorizon = vec3(0.055, 0.115, 0.105);
  vec3 sunlitSage  = vec3(0.110, 0.210, 0.155);
  vec3 zenithTeal  = vec3(0.025, 0.075, 0.088);
  vec3 col = mix(mistHorizon, sunlitSage, smoothstep(0.0, 0.28, up));
  col = mix(col, zenithTeal, smoothstep(0.24, 0.88, up));

  // Warm sun bloom through garden canopy
  float sunAmt = max(dot(rd, L), 0.0);
  col += vec3(0.85, 0.78, 0.42) * pow(sunAmt, 16.0) * 0.55;
  col += vec3(0.45, 0.52, 0.30) * pow(sunAmt, 3.0) * 0.16;

  // Stylized dark-emerald bush silhouettes & distant steps near horizon
  float az = atan(rd.x, -rd.z);
  float bushH = 0.09 + 0.055 * sin(az * 7.0 + 0.6) + 0.04 * cos(az * 13.0 - 1.2);
  float canopyMask = smoothstep(bushH + 0.03, bushH - 0.015, rd.y);
  vec3 bushCol = mix(vec3(0.012, 0.045, 0.038), vec3(0.048, 0.125, 0.068), smoothstep(-0.3, 0.7, sin(az * 9.0 + 1.1)));
  col = mix(col, bushCol, canopyMask * 0.90);

  return col;
}

// --- True Linear-Space Sunlit Mossy Circular Stone Courtyard (faithful to #20 露团 · 萤庭!) ---
vec3 shadeCourtyard(vec3 hitP, vec3 rd, vec3 L, bool insideRefract) {
  float r = length(hitP.xz);
  float ang = atan(hitP.z, hitP.x);

  // 1. Concentric circular stone slabs + staggered radial mortar joints
  float ringW = 1.02;
  float ringF = r / ringW;
  float ringId = floor(ringF);
  float ringFrac = fract(ringF);
  float segCount = max(8.0, floor(ringId * 6.0 + 8.0));
  float angShift = mod(ringId, 2.0) * 0.5;
  float segF = (ang / (2.0 * PI) + 0.5) * segCount + angShift;
  float segId = floor(segF);
  float segFrac = fract(segF);

  float tileRand = hash12(vec2(ringId * 13.7, segId * 7.3));
  float grain = vnoise2(hitP.xz * 2.7);
  float mossNoise = fbm2(hitP.xz * 0.85 + vec2(3.1, -1.7));

  float distFade = 1.0 - smoothstep(4.1, 5.4, r);
  float ringJoint = 1.0 - smoothstep(0.014, 0.048, min(ringFrac, 1.0 - ringFrac));
  float radWidth = 0.038 / max(1.0, ringId * 0.44);
  float radJoint = (1.0 - smoothstep(radWidth * 0.35, radWidth, min(segFrac, 1.0 - segFrac))) * step(0.50, r);
  float mortar = clamp(max(ringJoint, radJoint), 0.0, 1.0) * distFade;

  // Deep physical linear-space mossy limestone albedo (calibrated so sRGB matches #20!)
  vec3 stoneBase = vec3(0.105, 0.150, 0.118) + (tileRand - 0.5) * 0.022 + (grain - 0.5) * 0.034;
  vec3 mossCrevice = vec3(0.024, 0.058, 0.045);
  vec3 baseAlbedo = mix(stoneBase, mossCrevice, mortar * 0.85);

  // Patchy velvet garden moss & lush outer stone trim
  float mossPatch = smoothstep(0.42, 0.78, mossNoise);
  float outerMoss = smoothstep(COURT_RADIUS - 0.85, COURT_RADIUS + 0.15, r);
  baseAlbedo = mix(baseAlbedo, vec3(0.052, 0.115, 0.055), mossPatch * 0.48 + outerMoss * 0.55);

  // Tiny scattered cream/ochre pebbles around mid/outer stone tiles (skip inside refraction)
  if (!insideRefract && r > 1.25 && r < COURT_RADIUS + 0.10) {
    vec2 pebCell = floor(hitP.xz * 3.6);
    float pebSeed = hash12(pebCell + 19.3);
    if (pebSeed > 0.85) {
      vec2 pebLocal = fract(hitP.xz * 3.6) - 0.5;
      vec2 jitter = (vec2(hash12(pebCell + 1.1), hash12(pebCell + 5.7)) - 0.5) * 0.52;
      float pebble = smoothstep(0.09, 0.04, length(pebLocal - jitter));
      baseAlbedo = mix(baseAlbedo, vec3(0.42, 0.38, 0.22), pebble * 0.88);
    }
  }

  // Organic mossy forest hedge & distant stone steps beyond courtyard curb (zero Cartesian grid!)
  if (r > COURT_RADIUS) {
    float curb = smoothstep(COURT_RADIUS, COURT_RADIUS + 0.14, r) * (1.0 - smoothstep(COURT_RADIUS + 0.22, COURT_RADIUS + 0.50, r));
    baseAlbedo = mix(baseAlbedo, vec3(0.088, 0.118, 0.106), curb * 0.88);

    // Subtle mossy forest clearing steps at back center (-Z) framed by side stone piers
    float stairMask = smoothstep(1.22, 0.82, abs(hitP.x)) * smoothstep(-COURT_RADIUS - 0.05, -COURT_RADIUS - 0.35, hitP.z);
    float stepStripe = smoothstep(0.30, 0.70, fract(-hitP.z * 2.2));
    vec3 stairCol = mix(vec3(0.050, 0.078, 0.082), vec3(0.105, 0.150, 0.142), stepStripe);

    // Organic multi-scale backlit garden bushes (smooth warped FBM, completely grid-free!)
    float bushMacro = fbm2(hitP.xz * 0.58 + vec2(mossNoise * 1.4, -mossNoise * 1.1));
    float bushDetail = vnoise2(hitP.xz * 1.85 + vec2(4.2, 1.9));
    vec3 darkBush = vec3(0.010, 0.036, 0.034);
    vec3 midBush  = vec3(0.028, 0.082, 0.050);
    vec3 litBush  = vec3(0.068, 0.142, 0.066);
    vec3 foliageCol = mix(darkBush, midBush, smoothstep(0.25, 0.62, bushMacro));
    foliageCol = mix(foliageCol, litBush, smoothstep(0.55, 0.88, bushMacro * 0.65 + bushDetail * 0.45));

    vec3 perimeterCol = mix(foliageCol, stairCol, stairMask * 0.85);
    baseAlbedo = mix(baseAlbedo, perimeterCol, smoothstep(COURT_RADIUS + 0.14, COURT_RADIUS + 0.62, r));
  }

  // 2. High-contrast diagonal canopy shadows & warm golden-olive sunbeams (key mood of #20!)
  vec2 sunFlat = normalize(L.xz + vec2(1e-4));
  vec2 sunPerp = vec2(-sunFlat.y, sunFlat.x);
  float across = dot(hitP.xz, sunPerp);
  float bandWave = sin(across * 1.05 + 0.55) * 0.5 + 0.5;
  float canopyShadow = smoothstep(0.34, 0.74, bandWave * 0.68 + mossNoise * 0.42);
  float centerSun = exp(-r * r * 0.10);
  float sunLit = clamp(mix(canopyShadow, 0.92, centerSun * 0.62), 0.0, 1.0);

  vec3 shadowAmb = vec3(0.24, 0.40, 0.44);
  vec3 sunColor  = vec3(2.25, 2.15, 1.32);
  vec3 col = baseAlbedo * (shadowAmb + sunColor * sunLit * max(L.y, 0.25));

  // Delicate backlit grass blades peeking along outer courtyard stone seams
  if (!insideRefract && r > 3.0 && r < COURT_RADIUS + 0.85) {
    float gNoise = vnoise2(hitP.xz * 12.0 + vec2(0.0, uTime * 0.3));
    float grassTip = smoothstep(0.76, 0.92, gNoise) * (0.35 + 0.65 * sunLit);
    col += vec3(0.08, 0.18, 0.045) * grassTip;
  }

  // 3. Slime soft contact shadow + vivid emerald-mint transmitted caustic glow (early-out outside footprint!)
  if (length(hitP.xz - uBoundsCenter.xz) < uBoundsRadius + 1.85) {
    float slimeAO = 0.0;
    float causticGlow = 0.0;
    vec2 sunOffset = -L.xz / max(L.y, 0.35);

    for (int i = 0; i < 4; i++) {
      float br = uBlobs[i].w;
      if (br > 0.01) {
        vec2 basePos = uBlobs[i].xz;
        float dBase = length(hitP.xz - basePos) / (br * 1.15);
        slimeAO += exp(-dBase * dBase * 2.1) * 0.58;

        vec2 caustCenter = basePos + sunOffset * (uBlobs[i].y * 0.48);
        float dCaust = length(hitP.xz - caustCenter) / (br * 1.32);
        float pool = exp(-dCaust * dCaust * 1.85);
        float cRip = 0.55 + 0.45 * sin(hitP.x * 11.5 + uTime * 2.4) * cos(hitP.z * 11.5 - uTime * 2.0);
        causticGlow += pool * (0.65 + 0.55 * cRip) * (0.75 + 0.35 * smoothstep(0.15, 0.72, dCaust));
      }
    }
    col *= (1.0 - clamp(slimeAO, 0.0, 0.66));
    col += vec3(0.04, 0.44, 0.32) * clamp(causticGlow, 0.0, 1.4) * (insideRefract ? 0.68 : 0.48) * (0.45 + 0.55 * sunLit);
  }

  // 4. Crisp golden double-concentric target rings beneath each hovering Golden Dew (skip outside ring band!)
  if (r > 1.35 && r < 4.10) {
    for (int i = 0; i < 6; i++) {
      float pulse = uDews[i].w;
      if (pulse > 0.02) {
        float dd = length(hitP.xz - uDews[i].xz);
        float ring1 = smoothstep(0.020, 0.004, abs(dd - 0.24));
        float ring2 = smoothstep(0.014, 0.003, abs(dd - 0.33));
        float glow  = exp(-dd * dd * 5.8);
        col += vec3(0.95, 0.66, 0.12) * (ring1 * 0.46 + ring2 * 0.24 + glow * 0.18) * pulse;
      }
    }
  }

  // 5. Interactive LMB courtyard guidance ripple ring
  if (uHoverCursor.w > 0.01) {
    float dc = length(hitP.xz - uHoverCursor.xz);
    float rWave = fract(uTime * 0.9) * 0.55 + 0.14;
    float cRing = smoothstep(0.024, 0.005, abs(dc - 0.24))
                + smoothstep(0.022, 0.005, abs(dc - rWave)) * (1.0 - rWave / 0.7);
    col += vec3(0.18, 0.95, 0.72) * cRing * 0.75 * uHoverCursor.w;
  }

  // Soft forest mist fade at far background distance (deep teal-sage linear!)
  float dist = length(hitP - uCamPos);
  float haze = 1.0 - exp(-max(dist - 6.8, 0.0) * 0.11);
  vec3 hazeCol = vec3(0.055, 0.115, 0.105);
  col = mix(col, hazeCol, clamp(haze, 0.0, 0.85));

  return col;
}

// --- Analytic Ray-Ellipsoid intersection for glowing vertical oval eyes (萤) inside the gel ---
float intersectEllipsoid(vec3 ro, vec3 rd, vec3 center, vec3 rad, vec3 rightAxis, vec3 upAxis, vec3 fwdAxis) {
  vec3 oc = ro - center;
  vec3 locRo = vec3(dot(oc, rightAxis), dot(oc, upAxis), dot(oc, fwdAxis)) / rad;
  vec3 locRd = vec3(dot(rd, rightAxis), dot(rd, upAxis), dot(rd, fwdAxis)) / rad;
  float a = dot(locRd, locRd);
  float b = dot(locRo, locRd);
  float c = dot(locRo, locRo) - 1.0;
  float h = b * b - a * c;
  if (h < 0.0) return -1.0;
  float t = (-b - sqrt(h)) / a;
  return t > 0.0 ? t : -1.0;
}

// --- Clean Glossy Suspended 3D Micro-Bubbles inside the Translucent Slime ---
vec4 traceInternalBubbles(vec3 ro, vec3 rd, float pathLen, vec3 L) {
  if (uBubbles <= 0.01) return vec4(0.0);
  vec3 accumCol = vec3(0.0);
  float accumA = 0.0;
  float riseSpeed = 0.20 + uSodaMode * 0.42;

  // 4 well-spaced depth slices strictly inside internal chord (0.16..0.84) — zero redundant SDF evals!
  for (int s = 0; s < 4; s++) {
    float frac = 0.16 + float(s) * 0.22;
    float tSample = frac * pathLen;
    if (tSample < 0.06 || tSample > pathLen - 0.06) continue;
    vec3 p = ro + rd * tSample;
    if (p.y < 0.05) continue;

    for (int oct = 0; oct < 2; oct++) {
      float scale = oct == 0 ? 3.8 : 6.8;
      float speed = oct == 0 ? riseSpeed * 0.70 : riseSpeed * 1.18;
      vec3 sp = p * scale;
      sp.y -= uTime * speed;
      vec3 cell = floor(sp);
      vec3 rnd = hash33(cell + float(oct) * 19.7);

      // Clean intentional sparsity matching #20 pearl-like suspended droplets
      float densityGate = oct == 0 ? (0.58 - 0.15 * uSodaMode) : (0.68 - 0.18 * uSodaMode);
      if (rnd.z < densityGate) continue;

      vec3 bCenterWorld = (cell + 0.22 + rnd * 0.56) / scale;
      bCenterWorld.y += uTime * speed / scale;
      float bRad = (oct == 0 ? (0.022 + 0.024 * rnd.x) : (0.012 + 0.014 * rnd.y))
                 * (0.85 + 0.25 * uSodaMode);

      vec3 oc = ro - bCenterWorld;
      float proj = -dot(oc, rd);
      if (proj <= 0.03 || proj >= pathLen - 0.03) continue;
      vec3 closest = ro + rd * proj;
      float dist2 = dot(closest - bCenterWorld, closest - bCenterWorld);
      float r2 = bRad * bRad;
      if (dist2 < r2) {
        float h = sqrt(max(r2 - dist2, 0.0));
        vec3 hitB = ro + rd * (proj - h);
        vec3 bn = normalize(hitB - bCenterWorld);
        float ndvB = max(dot(bn, -rd), 0.0);
        float bFres = pow(1.0 - ndvB, 2.0);
        vec3 H = normalize(L - rd);
        float bSpec = pow(max(dot(bn, H), 0.0), 42.0);
        // Subtle lower-hemisphere dark refraction crescent + bright top specular pearl!
        float darkCup = smoothstep(0.1, -0.6, dot(bn, L));
        vec3 depthTint = exp(-vec3(1.8, 0.35, 0.52) * uAbsorption * (proj * 0.55));
        vec3 bCol = (vec3(0.28, 0.88, 0.76) * (0.20 + 0.72 * bFres) * (1.0 - 0.35 * darkCup)
                   + vec3(0.95, 1.00, 0.98) * bSpec * 1.45) * depthTint;
        float alpha = clamp((0.22 + 0.52 * bFres + bSpec * 0.70) * clamp(uBubbles, 0.0, 1.5), 0.0, 0.88);
        accumCol += (1.0 - accumA) * bCol * alpha;
        accumA += (1.0 - accumA) * alpha * 0.65;
      }
    }
  }
  return vec4(accumCol, accumA);
}

// --- Escaping effervescent bubbles floating above the slime crown ---
vec3 shadeEscapingBubbles(vec3 ro, vec3 rd, float maxT, vec3 L) {
  float fizzStrength = clamp(uBubbles * (0.50 + 0.85 * uSodaMode), 0.0, 1.5);
  if (fizzStrength <= 0.02) return vec3(0.0);

  vec3 heroTop = uBlobs[0].xyz + vec3(0.0, uBlobs[0].w * 0.82, 0.0);
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float phase = fract(uTime * (0.38 + 0.14 * sin(fi * 2.1)) + fi * 0.137);
    float angle = fi * 2.399 + uTime * 0.5;
    float spread = (0.05 + 0.22 * phase) * (0.8 + 0.4 * uSodaMode);
    vec3 bp = heroTop + vec3(
      cos(angle) * spread + sin(uTime * 3.0 + fi) * 0.03,
      phase * (0.85 + 0.45 * uSodaMode),
      sin(angle) * spread
    );
    float rad = (0.024 + 0.016 * fract(fi * 0.618)) * (1.0 - 0.52 * phase) * (0.85 + 0.35 * uSodaMode);

    vec3 oc = ro - bp;
    float proj = -dot(oc, rd);
    if (proj > 0.0 && proj < maxT) {
      vec3 cl = ro + rd * proj;
      float d2 = dot(cl - bp, cl - bp);
      if (d2 < rad * rad) {
        float h = sqrt(max(rad * rad - d2, 0.0));
        vec3 bn = normalize((ro + rd * (proj - h)) - bp);
        float rim = pow(1.0 - max(dot(bn, -rd), 0.0), 1.8);
        float sp = pow(max(dot(bn, normalize(L - rd)), 0.0), 36.0);
        float fade = smoothstep(0.0, 0.12, phase) * (1.0 - smoothstep(0.75, 1.0, phase));
        glow += (vec3(0.28, 0.92, 0.80) * (0.18 + 0.82 * rim) + vec3(1.0) * sp * 1.45) * fade * fizzStrength;
      }
    }
  }
  return glow;
}

// --- Rich Amber-Gold Teardrop Dews (金露) hovering above courtyard rings ---
void compositeGoldenDews(vec3 ro, vec3 rd, float sceneT, vec3 L, inout vec3 col) {
  for (int i = 0; i < 6; i++) {
    float pulse = uDews[i].w;
    if (pulse <= 0.02) continue;
    vec3 dp = uDews[i].xyz;
    vec3 oc = ro - dp;
    float proj = -dot(oc, rd);
    if (proj <= 0.0 || proj > sceneT + 0.15) continue;

    vec3 cl = ro + rd * proj;
    vec3 d = cl - dp;

    // Teardrop pinch at top (+Y) so silhouette reads unmistakably as a golden dewdrop!
    float tearR = 0.148 * (0.88 + 0.18 * pulse);
    float yNorm = clamp((d.y + tearR) / (2.35 * tearR), 0.0, 1.0);
    float widthScale = mix(1.04, 0.20, pow(yNorm, 1.32));
    vec3 q = vec3(d.x / max(widthScale, 0.16), (d.y - tearR * 0.18) * 0.78, d.z / max(widthScale, 0.16));
    float dist = length(q);

    // Warm saturated amber volumetric halo (rich gold, never pastel!)
    float halo = exp(-dot(d, d) * 16.0) * 0.34 * pulse;
    col += vec3(1.15, 0.56, 0.04) * halo;

    if (dist < tearR) {
      float zSurf = sqrt(max(tearR * tearR - dist * dist, 0.0));
      vec3 tn = normalize(vec3(q.x, q.y, zSurf));
      float core = smoothstep(tearR, 0.0, dist);
      float spec = pow(max(dot(tn, normalize(vec3(-0.45, 0.70, 0.55))), 0.0), 22.0);
      float rim = pow(1.0 - max(tn.z, 0.0), 2.0);
      // Deep saturated amber outer rim -> radiant honey-cream core (matches #20 金露!)
      vec3 dewCol = mix(vec3(1.05, 0.36, 0.015), vec3(1.35, 0.96, 0.28), pow(core, 0.85))
                  + vec3(1.45, 1.38, 1.05) * spec * 1.10
                  + vec3(1.25, 0.72, 0.08) * rim * 0.55;
      float edgeAA = smoothstep(tearR, tearR * 0.82, dist);
      col = mix(col, dewCol * (0.95 + 0.30 * pulse), edgeAA);
    }
  }
}

// --- Diagonal Volumetric Sunbeam Godrays & Twinkling Courtyard Fireflies ---
vec3 addAtmosphereAndFireflies(vec2 uv, vec3 rd, vec3 L) {
  // Subtle diagonal warm sun shafts slanting from upper-left to lower-right
  float slant = uv.x * 0.82 + uv.y * 0.58;
  float beam1 = pow(max(0.0, sin(slant * 9.5 + 0.7)), 4.0);
  float beam2 = pow(max(0.0, sin(slant * 16.5 - 1.3)), 6.0);
  float topMask = smoothstep(0.18, 0.98, uv.y) * smoothstep(1.05, 0.05, uv.x);
  vec3 godray = vec3(0.42, 0.56, 0.34) * (beam1 * 0.055 + beam2 * 0.032) * topMask * max(L.y, 0.2);

  // Sparse glowing golden & aqua firefly motes drifting over the garden
  vec3 motes = vec3(0.0);
  vec2 gUv = uv * vec2(12.0, 7.0);
  vec2 cell = floor(gUv);
  vec2 loc = fract(gUv) - 0.5;
  float seed = hash12(cell + 7.13);
  if (seed > 0.70) {
    vec2 drift = vec2(sin(uTime * (0.6 + seed) + seed * 20.0), cos(uTime * (0.5 + seed * 0.8) + seed * 11.0)) * 0.28;
    float d = length(loc - drift);
    float twinkle = 0.45 + 0.55 * sin(uTime * (2.4 + seed * 3.0) + seed * 40.0);
    float spark = exp(-d * d * 280.0) * twinkle;
    vec3 moteCol = seed > 0.85 ? vec3(0.28, 1.05, 0.88) : vec3(1.15, 0.92, 0.32);
    motes += moteCol * spark * 0.72;
  }
  return godray + motes;
}

// --- Diagnostic Heatmap Color Ramp (Already sRGB perceptual!) ---
vec3 heatRampSRGB(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.05, 0.14, 0.36);
  vec3 c1 = vec3(0.06, 0.76, 0.72);
  vec3 c2 = vec3(0.98, 0.84, 0.18);
  vec3 c3 = vec3(0.96, 0.18, 0.14);
  if (t < 0.33) return mix(c0, c1, t * 3.0);
  if (t < 0.66) return mix(c1, c2, (t - 0.33) * 3.0);
  return mix(c2, c3, (t - 0.66) * 3.0);
}

// --- ACES Filmic Tone Mapping ---
vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  // Exact perspective ray matching CompareEngine camera
  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 vFar = uInvProj * vec4(ndc, 1.0, 1.0);
  vec3 rd = normalize((uInvView * vec4(vFar.xyz / vFar.w, 0.0)).xyz);
  vec3 ro = uCamPos;
  vec3 L = normalize(uSunDir);

  // Analytic ground courtyard plane (y = 0)
  float tGround = rd.y < -0.002 ? (-ro.y / rd.y) : 1e6;
  bool hitGround = tGround > 0.0 && tGround < 45.0;

  // Tight Bounding-Sphere Early-Out for the 3D Metaball Slime cluster!
  vec2 bHit = intersectSphere(ro, rd, uBoundsCenter, uBoundsRadius);
  bool inBounds = bHit.y > 0.0 && bHit.x < min(tGround, 35.0);

  bool hitSlime = false;
  float tSlime = 1e6;
  float bridgeAtHit = 0.0;
  int stepsUsed = 0;

  if (inBounds) {
    float t = max(0.0, bHit.x);
    float tEnd = min(bHit.y, tGround + 0.12);
    for (int i = 0; i < 64; i++) {
      if (i >= uMaxSteps || t > tEnd) break;
      stepsUsed = i + 1;
      vec3 p = ro + rd * t;
      float d = mapSlime(p, bridgeAtHit);
      if (d < 0.0028) {
        hitSlime = true;
        tSlime = t;
        break;
      }
      t += d;
    }
  }

  // --- View 4: Raymarch Steps & Tight Bounding-Sphere Early-Out Heatmap (direct crisp sRGB!) ---
  if (uViewMode == 4) {
    vec3 col;
    if (!inBounds) {
      // Zero raymarch iterations! Deep obsidian-navy signifying 100% skipped pixels
      col = vec3(0.05, 0.09, 0.17);
      if (hitGround) {
        vec3 gp = ro + rd * tGround;
        float grid = smoothstep(0.03, 0.0, abs(fract(length(gp.xz) / 1.02) - 0.5) - 0.46);
        col += vec3(0.05, 0.12, 0.18) * grid;
      }
    } else {
      float cost = float(stepsUsed) / float(max(uMaxSteps, 1));
      col = heatRampSRGB(cost);
      if (!hitSlime) col *= 0.36; // Pixels inside bounding sphere that missed silhouette
      float edge = smoothstep(0.08, 0.0, abs(bHit.y - bHit.x) / max(uBoundsRadius * 2.0, 0.01));
      col += vec3(0.20, 0.95, 0.85) * edge * 0.55;
    }
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    return;
  }

  // Base background (courtyard floor or sunlit canopy horizon)
  vec3 bgCol;
  if (uViewMode == 2 || uViewMode == 3) {
    bgCol = vec3(0.008, 0.014, 0.020);
    if (hitGround) {
      vec3 gp = ro + rd * tGround;
      float r = length(gp.xz);
      float ring = smoothstep(0.024, 0.004, abs(fract(r) - 0.5) - 0.47) * exp(-r * 0.22);
      bgCol += vec3(0.015, 0.055, 0.068) * ring;
    }
  } else if (hitGround) {
    bgCol = shadeCourtyard(ro + rd * tGround, rd, L, false);
  } else {
    bgCol = sampleCanopySky(rd, L);
  }

  vec3 finalCol = bgCol;
  float sceneT = hitSlime ? tSlime : tGround;

  if (hitSlime) {
    vec3 pEntry = ro + rd * tSlime;
    vec3 N = calcNormal(pEntry);
    vec3 V = -rd;
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float ndl = clamp(dot(N, L), 0.0, 1.0);
    float fresnel = 0.03 + 0.97 * pow(1.0 - ndv, 3.8);

    // --- Split Comparison Right Half (View 1): Opaque Flat Cartoon Gel (No Refraction/Absorption/Bubbles) ---
    bool opaqueFallback = (uViewMode == 1 && vUv.x > 0.5);

    if (opaqueFallback) {
      vec3 flatBase = mix(vec3(0.018, 0.17, 0.12), vec3(0.06, 0.44, 0.30), 0.22 + 0.78 * ndl);
      vec3 H = normalize(L + V);
      float spec = pow(max(dot(N, H), 0.0), 54.0) * 0.85;
      vec3 rim = vec3(0.18, 0.68, 0.56) * fresnel * 0.48;
      finalCol = flatBase + vec3(1.0) * spec + rim;
    } else {
      // 1. Physical Snell Refraction into the Translucent Jelly Interior (IOR = uIor)
      vec3 rdIn = refract(rd, N, 1.0 / max(uIor, 1.01));
      if (length(rdIn) < 0.01) rdIn = rd;

      // 2. Short Internal Exit Raymarch to Measure Exact Volumetric Chord Thickness `pathLen`
      float tIn = 0.055;
      vec3 pExit = pEntry + rdIn * tIn;
      bool hitFloorInside = false;
      for (int j = 0; j < 10; j++) {
        pExit = pEntry + rdIn * tIn;
        if (pExit.y <= 0.004) {
          hitFloorInside = true;
          break;
        }
        float dIn = mapSlimeOnly(pExit);
        if (dIn > 0.006) break;
        tIn += max(0.075, -dIn * 1.25);
        if (tIn > 3.2) break;
      }
      float pathLen = clamp(tIn, 0.08, 3.2);

      // --- View 2: 3D Smooth-Min Chord Thickness & Liquid Bridge Neck Heatmap (direct crisp sRGB!) ---
      if (uViewMode == 2) {
        float thickNorm = clamp(pathLen / 2.0, 0.0, 1.0);
        // Thin edge = bright aqua-cyan; thick belly = deep royal sapphire-teal
        vec3 thickCol = mix(vec3(0.12, 0.92, 0.80), vec3(0.04, 0.18, 0.46), pow(thickNorm, 0.75));
        // Active Smooth-Min fusion neck (`bridgeAtHit`) glows blazing magenta -> gold!
        vec3 neckCol = mix(vec3(0.95, 0.18, 0.62), vec3(1.00, 0.88, 0.20), smoothstep(0.35, 0.95, bridgeAtHit));
        float contours = smoothstep(0.08, 0.0, abs(fract(pathLen * 5.0) - 0.5) - 0.43);
        vec3 diag = mix(thickCol, neckCol, smoothstep(0.10, 0.78, bridgeAtHit) * 0.96);
        diag = diag * (0.55 + 0.45 * ndl) + vec3(0.75, 1.0, 0.95) * contours * 0.36;
        diag += vec3(0.35, 0.98, 0.92) * fresnel * 0.48;
        fragColor = vec4(clamp(diag, 0.0, 1.0), 1.0);
        return;
      }

      // 3. Refracted Background / Courtyard Floor Seen Through Double-Surface Jelly Lens
      vec3 refractedBg;
      if (uViewMode == 3) {
        refractedBg = vec3(0.006, 0.025, 0.032);
      } else if (hitFloorInside) {
        refractedBg = shadeCourtyard(vec3(pExit.x, 0.0, pExit.z), rdIn, L, true);
      } else {
        vec3 nExit = calcNormal(pExit);
        vec3 rdOut = refract(rdIn, -nExit, uIor);
        if (length(rdOut) < 0.01) rdOut = rdIn;
        float tReflGround = rdOut.y < -0.002 ? (-pExit.y / rdOut.y) : 1e6;
        if (tReflGround > 0.0 && tReflGround < 35.0) {
          refractedBg = shadeCourtyard(pExit + rdOut * tReflGround, rdOut, L, true);
        } else {
          refractedBg = sampleCanopySky(rdOut, L);
        }
      }

      // 4. Jewel-Like Physical Beer-Lambert Emerald-Jade Volumetric Absorption!
      // Strong red absorption, rich emerald green transmission, balanced aqua-teal depth!
      vec3 sigmaA = vec3(2.85, 0.55, 0.92) * uAbsorption;
      vec3 transmittance = exp(-sigmaA * pathLen);
      vec3 jellyInterior = refractedBg * transmittance * 1.15;

      // Internal jewel scattering + curved emerald-aqua caustic contour bands (signature look of #20!)
      vec3 pMid = pEntry + rdIn * (pathLen * 0.46);
      float sWave = fbm2(pMid.xz * 2.5 + vec2(uTime * 0.25, -uTime * 0.20));
      float caustBand = sin(pMid.y * 12.0 + sWave * 5.0 - uTime * (1.1 + uSodaMode * 1.4));
      float caustCrest = smoothstep(0.42, 0.95, caustBand) * (0.40 + 0.60 * (1.0 - ndv));

      float backScatter = pow(clamp(dot(V, -L + N * 0.52), 0.0, 1.0), 2.5);
      float volumeScatter = (1.0 - exp(-pathLen * 1.25 * uAbsorption));
      // Deep jewel jade in shadow -> vibrant sunlit emerald-mint on lit side!
      vec3 gelScatterCol = mix(vec3(0.008, 0.165, 0.115), vec3(0.032, 0.46, 0.31), 0.25 + 0.75 * ndl);
      jellyInterior += gelScatterCol * volumeScatter * (0.58 + 0.65 * backScatter);

      // Luminous curved aqua caustic striations shimmering inside the translucent dome!
      jellyInterior += vec3(0.06, 0.62, 0.46) * caustCrest * (0.34 + 0.26 * uSodaMode);

      // Vibrant translucent emerald-turquoise glow pooling near the base skirt!
      float skirtGlow = exp(-pEntry.y * 4.5) * (0.45 + 0.55 * (1.0 - ndv));
      jellyInterior += vec3(0.04, 0.48, 0.36) * skirtGlow * 0.42;

      // 5. Suspended 3D Warm Glowing Pale-Gold Vertical Oval Eyes (萤) floating inside each lobe!
      vec3 eyeAccum = vec3(0.0);
      float eyeCover = 0.0;
      for (int i = 0; i < 4; i++) {
        float br = uBlobs[i].w;
        if (br <= 0.01) continue;
        vec3 fwd = normalize(vec3(uFacing[i].x, 0.08, uFacing[i].y));
        vec3 upA = vec3(0.0, 1.0, 0.0);
        vec3 rgt = normalize(cross(upA, fwd));
        vec3 eRad = vec3(0.056, 0.116, 0.056) * br;
        vec3 baseEye = uBlobs[i].xyz + upA * (0.16 * br * uDeform[i].y) + fwd * (0.16 * br);

        for (int side = -1; side <= 1; side += 2) {
          vec3 ec = baseEye + rgt * (float(side) * 0.172 * br);
          float tE = intersectEllipsoid(pEntry, rdIn, ec, eRad, rgt, upA, fwd);
          if (tE > 0.0 && tE < pathLen) {
            vec3 hitE = pEntry + rdIn * tE;
            vec3 en = normalize((hitE - ec) / eRad);
            float coreGlow = clamp(dot(en, -rdIn), 0.0, 1.0);
            // Soft feathered pale-cream-gold glow tinted naturally by gel depth in front of eye!
            vec3 atten = exp(-sigmaA * (tE * 0.32));
            vec3 eCol = mix(vec3(0.85, 0.88, 0.32), vec3(1.45, 1.38, 0.82), pow(coreGlow, 0.65)) * atten;
            float alpha = smoothstep(0.0, 0.45, coreGlow);
            eyeAccum = mix(eyeAccum, eCol, alpha * (1.0 - eyeCover * 0.5));
            eyeCover = clamp(eyeCover + alpha * 0.88, 0.0, 0.96);
          } else {
            // Soft diffused internal aura around each eye inside the emerald gel
            vec3 oc = pEntry - ec;
            float pr = clamp(-dot(oc, rdIn), 0.0, pathLen);
            float dHalo = length(pEntry + rdIn * pr - ec) / max(br, 0.1);
            float hMask = exp(-dHalo * dHalo * 30.0);
            eyeAccum += vec3(0.85, 0.90, 0.38) * hMask * 0.28 * exp(-sigmaA * pr * 0.42);
          }
        }
      }
      jellyInterior = mix(jellyInterior, eyeAccum, eyeCover) + eyeAccum * (1.0 - eyeCover) * 0.50;

      // 6. Clean Glossy Suspended 3D Micro-Bubbles along Internal Refracted Ray
      vec4 bub = traceInternalBubbles(pEntry, rdIn, pathLen, L);
      jellyInterior = mix(jellyInterior, bub.rgb, bub.a * 0.78) + bub.rgb * 0.32;

      // 7. Wet-Coat Dual-Lobe Specular + Luminous Seafoam Fresnel Rim!
      vec3 reflDir = reflect(rd, N);
      vec3 envRefl = sampleCanopySky(reflDir, L);
      vec3 H = normalize(L + V);
      float ndh = max(dot(N, H), 0.0);
      // Crisp wet pinpoint glint + broad milky glossy upper-left window sheen (#20!)
      float specTight = pow(ndh, 150.0) * 1.95;
      float specBroad = pow(ndh, 18.0) * 0.46;
      vec3 H2 = normalize(normalize(vec3(0.45, 0.65, 0.58)) + V);
      float specFill = pow(max(dot(N, H2), 0.0), 32.0) * 0.16;

      vec3 rimTint = vec3(0.24, 0.94, 0.80);
      vec3 surfaceRefl = envRefl * 0.65 + rimTint * 0.52;

      if (uViewMode == 3) {
        finalCol = jellyInterior * 1.25 + rimTint * fresnel * 0.95 + vec3(1.0) * specTight * 0.75;
      } else {
        finalCol = mix(jellyInterior, surfaceRefl, fresnel * 0.66)
                 + vec3(1.00, 0.99, 0.94) * (specTight + specBroad)
                 + vec3(0.42, 0.98, 0.88) * specFill;
      }
    }
  }

  // Composite escaping effervescent soda bubbles above slime crown + Golden Dews + Sunbeam Godrays
  if (uViewMode < 2) {
    if (inBounds) {
      finalCol += shadeEscapingBubbles(ro, rd, sceneT, L);
    }
    compositeGoldenDews(ro, rd, sceneT, L, finalCol);
    finalCol += addAtmosphereAndFireflies(vUv, rd, L);
  }

  // Split curtain divider line for View 1
  if (uViewMode == 1) {
    float divLine = smoothstep(0.0022, 0.0006, abs(vUv.x - 0.5));
    finalCol = mix(finalCol, vec3(0.45, 0.98, 0.86), divLine);
  }

  // Filmic ACES tone mapping + sRGB gamma encoding
  finalCol = acesFilm(finalCol * 1.12);
  finalCol = pow(clamp(finalCol, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(finalCol, 1.0);
}
