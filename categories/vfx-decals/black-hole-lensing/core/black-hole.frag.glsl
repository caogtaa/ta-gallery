precision highp float;
precision highp int;

in vec2 vUv;

uniform mat4 uInvProj;
uniform mat4 uInvView;
uniform vec3 uCamPos;
uniform vec2 uRes;
uniform float uTime;

// Black hole physics & artistic parameters
uniform float uSpinTiltRad;    // Disk inclination tilt around Z (keeps camera roll-free per Agent.md)
uniform float uLensingScale;   // 1.0 = exact Schwarzschild (-1.5 * Rs * h^2 * r / |r|^5), 0.0 = flat Euclidean
uniform float uDopplerStrength;// Relativistic beaming & temperature shift intensity
uniform float uDiskDensity;    // Optical density / brightness of accretion plasma
uniform float uDiskOuterR;     // Outer accretion disk radius in R_s units (ISCO ~ 2.6..3.0 R_s)
uniform float uStarIntensity;  // Background starfield & subtle deep-space dust brightness
uniform float uExposure;       // HDR scene exposure before bloom & ACES
uniform int uMaxSteps;         // Quality tier adaptive raymarch budget (72 / 96 / 128)
uniform int uViewMode;         // 0: Full, 1: Split Lensing ON/OFF, 2: Doppler Map, 3: Deflection/Order, 4: Step Heatmap

// Interactive LMB flare & relativistic polar jet state (surfacePointer)
uniform float uFlareAge;       // Seconds since flare trigger (< 0 inactive)
uniform float uFlareAzimuth;   // Azimuth angle where flare erupts

out vec4 fragColor;

const float PI = 3.14159265359;
const float RS = 1.0; // Schwarzschild radius = 1.0 (photon sphere r = 1.5, critical shadow b = 2.598)

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float hash31(vec3 p) {
  p = fract(p * vec3(443.8975, 397.2973, 491.1871));
  p += dot(p, p.yxz + 19.19);
  return fract((p.x + p.y) * p.z);
}

float valueNoise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Fast 3-octave sheared 2D fBM evaluated ONLY when the ray crosses/grazes the thin accretion disk
float diskFbm(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * valueNoise2D(p);
    p = m * p * 2.08 + vec2(11.3, 7.1);
    a *= 0.5;
  }
  return v;
}

// Deep-contrast relativistic blackbody ramp matching LIMEN (dark rust -> burnt copper -> warm gold -> cream-white)
vec3 blackbodyRamp(float temp) {
  vec3 c0 = vec3(0.18, 0.028, 0.006); // outer dark rust
  vec3 c1 = vec3(0.82, 0.24, 0.038);  // fiery copper-orange
  vec3 c2 = vec3(1.00, 0.66, 0.26);   // luminous amber-gold
  vec3 c3 = vec3(1.00, 0.92, 0.78);   // incandescent cream-white
  vec3 c4 = vec3(0.86, 0.94, 1.08);   // intense Doppler hotspot
  vec3 col = mix(c0, c1, smoothstep(0.0, 0.36, temp));
  col = mix(col, c2, smoothstep(0.32, 0.82, temp));
  col = mix(col, c3, smoothstep(0.78, 1.42, temp));
  col = mix(col, c4, smoothstep(1.42, 2.30, temp));
  return col;
}

vec3 turboHeatmap(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.11, 0.07, 0.24);
  vec3 c1 = vec3(0.08, 0.48, 0.82);
  vec3 c2 = vec3(0.16, 0.82, 0.54);
  vec3 c3 = vec3(0.96, 0.78, 0.16);
  vec3 c4 = vec3(0.96, 0.22, 0.12);
  if (t < 0.25) return mix(c0, c1, t * 4.0);
  if (t < 0.50) return mix(c1, c2, (t - 0.25) * 4.0);
  if (t < 0.75) return mix(c2, c3, (t - 0.50) * 4.0);
  return mix(c3, c4, (t - 0.75) * 4.0);
}

// Deep obsidian cosmic background + subtle cool navy dust + crisp pinpoint stars that stretch into Einstein arcs
vec3 sampleStarfield(vec3 dir) {
  vec3 d = normalize(dir);
  float band = exp(-pow(d.y * 2.1 - d.x * 0.45 + d.z * 0.2, 2.0) * 4.2);
  vec2 nebUv = vec2(atan(d.z, d.x) * 2.2, d.y * 3.8);
  float neb = diskFbm(nebUv * 1.4);

  // Kept genuinely deep (#040508 range after ACES) so golden photon rings pop with cinema contrast
  vec3 bg = vec3(0.0014, 0.0018, 0.0036);
  bg += vec3(0.006, 0.011, 0.024) * band * (0.35 + 0.85 * neb);
  bg += vec3(0.004, 0.006, 0.012) * pow(neb, 2.5) * 0.4;

  // Two layers of crisp cell-hashed stars (zero textures, tangentially sheared by geodesic magnification!)
  vec3 stars = vec3(0.0);
  for (int layer = 0; layer < 2; layer++) {
    float scale = layer == 0 ? 74.0 : 142.0;
    vec3 p = d * scale;
    vec3 cell = floor(p);
    vec3 f = fract(p) - 0.5;
    float rnd = hash31(cell + float(layer) * 37.0);
    if (rnd > 0.966) {
      vec3 jitter = vec3(
        hash31(cell + 1.7) - 0.5,
        hash31(cell + 5.3) - 0.5,
        hash31(cell + 9.1) - 0.5
      ) * 0.62;
      float dist2 = dot(f - jitter, f - jitter);
      float bright = exp(-dist2 * (layer == 0 ? 110.0 : 165.0));
      float mag = pow((rnd - 0.966) / 0.034, 2.1);
      vec3 tint = mix(vec3(0.72, 0.85, 1.0), vec3(1.0, 0.86, 0.66), hash31(cell + 13.7));
      stars += tint * bright * (0.38 + 2.6 * mag);
    }
  }
  return (bg + stars) * uStarIntensity;
}

// Evaluate thin filamentary accretion disk emission, optical depth, and relativistic Doppler factor
void evalDiskEmission(
  vec3 pos,
  vec3 unitRayDir,
  float flareAmp,
  out vec3 emission,
  out float opticalDepth,
  out float dopplerVal
) {
  float r = length(pos.xz);
  float innerR = 2.45 * RS;
  float outerR = uDiskOuterR * RS;

  if (r < innerR * 0.82 || r > outerR) {
    emission = vec3(0.0);
    opticalDepth = 0.0;
    dopplerVal = 1.0;
    return;
  }

  // Sharp inner ISCO edge + exponential-tapered outer rust tail
  float innerEdge = smoothstep(innerR * 0.84, innerR * 1.12, r);
  float outerEdge = 1.0 - smoothstep(outerR * 0.38, outerR, r);
  float radialProfile = innerEdge * outerEdge * pow(innerR / max(r, innerR), 1.48);

  // Differential Keplerian orbital shear -> dramatic swirling plasma filaments
  float phi = atan(pos.z, pos.x);
  float omega = 1.75 / pow(max(r * 0.40, 0.45), 1.28);
  float sheared = phi - uTime * omega + 4.4 * log(max(r, 0.4));

  vec2 uv1 = vec2(cos(sheared), sin(sheared)) * (1.55 + 0.58 * r) + vec2(r * 0.95, -uTime * 0.12);
  vec2 uv2 = vec2(cos(sheared * 2.0 - r * 0.85), sin(sheared * 2.0 - r * 0.85)) * (2.4 + 0.45 * r);

  float f1 = diskFbm(uv1);
  float f2 = diskFbm(uv2 * 1.45 + vec2(f1 * 1.85, r * 0.65));

  // Crisp concentric sheared rings + high-contrast dark dust lanes between plasma streams
  float rings = 0.5 + 0.5 * sin(r * 6.4 - f1 * 4.8 + sheared);
  float rawStruct = clamp(f1 * 0.58 + f2 * 0.62 + rings * 0.28 - 0.28, 0.0, 1.0);
  float filaments = pow(rawStruct, 1.75);

  // Razor-sharp incandescent inner ring close to ISCO
  float innerRim = exp(-pow((r - innerR * 1.06) * 2.8, 2.0)) * 1.15;
  float density = (filaments * 1.45 + innerRim * 0.85) * radialProfile;

  // Relativistic Keplerian velocity (counter-clockwise in XZ -> LEFT side approaches +Z camera!)
  float beta = clamp(sqrt(0.5 * RS / max(r - RS * 0.82, 0.35)), 0.0, 0.62);
  vec3 velDir = normalize(vec3(pos.z, 0.0, -pos.x));
  float cosTheta = dot(velDir, -unitRayDir);
  float gammaInv = sqrt(max(1.0 - beta * beta, 0.16));
  float g = gammaInv / max(1.0 - beta * cosTheta, 0.22);
  float doppler = mix(1.0, g, uDopplerStrength);
  dopplerVal = doppler;

  float beamGain = pow(clamp(doppler, 0.28, 2.35), 3.15);
  float baseTemp = clamp(1.32 * pow(innerR / max(r, innerR), 0.85) * (0.55 + 0.82 * filaments) + innerRim * 0.62, 0.04, 2.0);
  float shiftedTemp = baseTemp * pow(clamp(doppler, 0.42, 2.05), 0.82);

  // Interactive LMB flare wave spiraling outward across the disk
  float flareHot = 0.0;
  if (flareAmp > 0.01) {
    float dPhi = abs(atan(sin(phi - uFlareAzimuth - uTime * 2.0), cos(phi - uFlareAzimuth - uTime * 2.0)));
    float flareRing = exp(-pow((r - (innerR + uFlareAge * 2.5)) * 0.85, 2.0));
    flareHot = flareAmp * (exp(-dPhi * dPhi * 1.6) * 1.75 + flareRing * 1.25) * radialProfile;
  }

  vec3 col = blackbodyRamp(shiftedTemp + flareHot * 0.9);
  emission = col * (density * beamGain * uDiskDensity * 1.55 + flareHot * 2.4);
  // Keep plasma optically light so the pure-black shadow & lower n=1 photon ring read clearly behind the thin foreground disk!
  opticalDepth = density * uDiskDensity * 0.42;
}

void main() {
  vec4 farClip = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 farView = uInvProj * farClip;
  vec3 rayDirW = normalize((uInvView * vec4(farView.xyz / farView.w, 0.0)).xyz);

  // Tilt black hole spin axis around Z (negative tilt => top-left to bottom-right diagonal matching LIMEN!)
  float ct = cos(uSpinTiltRad);
  float st = sin(uSpinTiltRad);
  mat3 tiltInv = mat3(
    ct, -st, 0.0,
    st,  ct, 0.0,
    0.0, 0.0, 1.0
  );

  vec3 pos = tiltInv * uCamPos;
  vec3 vel = normalize(tiltInv * rayDirW);
  vec3 initDir = vel;

  // Split Comparison Mode 1: Left half = exact Schwarzschild Geodesic, Right half = Flat Euclidean
  if (uViewMode == 1 && abs(gl_FragCoord.x - uRes.x * 0.5) < 1.25) {
    fragColor = vec4(0.24, 0.95, 1.0, 1.0);
    return;
  }
  float lensFactor = (uViewMode == 1 && gl_FragCoord.x > uRes.x * 0.5) ? 0.0 : uLensingScale;

  // Conserved specific angular momentum squared h^2 = |r x v|^2 along exact Schwarzschild null geodesic!
  // CRITICAL: Do NOT normalize `vel` inside the Verlet loop — keeping `vel` unnormalized preserves h^2
  // to machine precision and guarantees a mathematically circular shadow of exact radius b_crit = 2.598 R_s!
  vec3 Lvec = cross(pos, vel);
  float h2 = dot(Lvec, Lvec);
  float gravCoeff = -1.5 * RS * lensFactor * h2;

  float flareAmp = (uFlareAge >= 0.0 && uFlareAge < 3.6)
    ? smoothstep(0.0, 0.16, uFlareAge) * exp(-max(uFlareAge - 0.16, 0.0) * 1.05)
    : 0.0;
  float jetAmp = (uFlareAge >= 0.10 && uFlareAge < 3.6)
    ? smoothstep(0.10, 0.38, uFlareAge) * exp(-max(uFlareAge - 0.38, 0.0) * 1.15)
    : 0.0;

  float jitter = ign(gl_FragCoord.xy);
  float escapeR = max(length(pos) + 8.0, 28.0);

  vec3 accumRad = vec3(0.0);
  float transmittance = 1.0;
  bool captured = false;
  int diskCrossings = 0;
  int stepsTaken = 0;
  float weightedDoppler = 0.0;
  float dopplerWeightSum = 0.0;

  // Initial tiny IGN-jittered offset + initial acceleration for Velocity-Verlet (only 1 force eval per step!)
  float rInit = length(pos);
  pos += vel * (clamp(0.045 * rInit, 0.02, 0.35) * jitter);
  float r2 = dot(pos, pos);
  float r = sqrt(r2);
  vec3 acc = (gravCoeff / (r2 * r2 * r + 1e-6)) * pos;

  for (int i = 0; i < 140; i++) {
    if (i >= uMaxSteps) break;
    stepsTaken = i + 1;

    // Event horizon capture (r <= 1.02 R_s)
    if (r < 1.02 * RS) {
      captured = true;
      break;
    }

    // Escaped to asymptotically flat infinity -> sample gravitationally deflected starfield
    if (r > escapeR && dot(pos, vel) > 0.0) {
      break;
    }

    // Strictly SPHERICALLY SYMMETRIC adaptive step size (depends only on r & |vel| -> zero shadow distortion!)
    float vLen = length(vel);
    float spatialStep = clamp(0.082 * max(r - 0.80 * RS, 0.16), 0.022, 2.8);
    float dt = spatialStep / max(vLen, 0.5);

    vec3 prevPos = pos;

    // Symplectic Velocity-Verlet step (HALF the ALU of RK2, exact angular momentum conservation!)
    if (lensFactor > 0.001) {
      vec3 halfVel = vel + acc * (0.5 * dt);
      pos += halfVel * dt;
      r2 = dot(pos, pos);
      r = sqrt(r2);
      acc = (gravCoeff / (r2 * r2 * r + 1e-6)) * pos;
      vel = halfVel + acc * (0.5 * dt);
    } else {
      pos += vel * dt;
      r2 = dot(pos, pos);
      r = sqrt(r2);
    }

    vec3 unitDir = vel * inversesqrt(max(dot(vel, vel), 1e-6));

    // 1) Exact equatorial plane crossing interpolation -> razor-sharp primary (n=0), lower arch (n=1), and photon rings (n>=2)!
    if (prevPos.y * pos.y <= 0.0 && abs(pos.y - prevPos.y) > 1e-6) {
      float tHit = clamp(-prevPos.y / (pos.y - prevPos.y), 0.0, 1.0);
      vec3 hitPos = mix(prevPos, pos, tHit);
      float hitR = length(hitPos.xz);
      if (hitR > 1.85 * RS && hitR < uDiskOuterR * RS) {
        diskCrossings++;
        vec3 em;
        float tau;
        float dop;
        evalDiskEmission(hitPos, unitDir, flareAmp, em, tau, dop);
        // Pure physical per-crossing emission (no discontinuous orderBoost jump at disk edge!)
        float grazing = clamp(0.40 / max(abs(unitDir.y), 0.18), 0.60, 1.95);
        float wSeg = 0.56 * grazing;
        accumRad += transmittance * em * wSeg;
        transmittance *= exp(-tau * wSeg);
        float wLum = (em.r + em.g + em.b) * wSeg;
        weightedDoppler += dop * wLum;
        dopplerWeightSum += wLum;
      }
    }

    // 2) Thin subtle volumetric plasma glow around equatorial plane for organic 3D limb depth (no muddy slab!)
    float cylR = length(pos.xz);
    float diskHalfH = 0.036 + 0.022 * smoothstep(2.4, uDiskOuterR * 0.85, cylR);
    if (abs(pos.y) < diskHalfH * 2.0 && cylR > 2.1 * RS && cylR < uDiskOuterR * RS) {
      float vert = exp(-pow(pos.y / max(diskHalfH, 0.015), 2.0));
      vec3 em;
      float tau;
      float dop;
      evalDiskEmission(pos, unitDir, flareAmp, em, tau, dop);
      float wSeg = vert * spatialStep * 0.65;
      accumRad += transmittance * em * wSeg;
      transmittance *= exp(-tau * wSeg * 0.55);
      float wLum = (em.r + em.g + em.b) * wSeg;
      weightedDoppler += dop * wLum;
      dopplerWeightSum += wLum;
    }

    // 3) Twin electric-cyan relativistic polar jets triggered on LMB click
    if (jetAmp > 0.01 && abs(pos.y) > 1.35 * RS && abs(pos.y) < 18.0 * RS) {
      float jetR = 0.22 + abs(pos.y) * 0.062;
      float radD = length(pos.xz);
      if (radD < jetR * 2.4) {
        float core = exp(-pow(radD / jetR, 2.0));
        float axialFade = smoothstep(1.35, 3.0, abs(pos.y)) * exp(-abs(pos.y) * 0.15);
        float helix = 0.62 + 0.38 * sin(abs(pos.y) * 2.6 - uTime * 9.5 + atan(pos.z, pos.x) * 2.0);
        vec3 jetCol = mix(vec3(0.16, 0.68, 1.55), vec3(0.88, 0.98, 1.40), core);
        accumRad += transmittance * jetCol * (core * axialFade * helix * jetAmp * spatialStep * 1.55);
      }
    }

    if (transmittance < 0.015) {
      break;
    }
  }

  // Final deflected ray direction for background starfield & Einstein arcs (pure black inside event horizon!)
  vec3 finalDir = normalize(vel);
  vec3 bg = captured ? vec3(0.0) : sampleStarfield(finalDir);
  vec3 hdrCol = (accumRad + transmittance * bg) * uExposure;

  // Diagnostic Views
  if (uViewMode == 2) {
    // Relativistic Doppler Beaming Map (Cyan = approaching g > 1 on left, Red = receding g < 1 on right)
    if (captured && dopplerWeightSum < 0.005) {
      fragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    if (dopplerWeightSum < 0.005) {
      fragColor = vec4(bg * 2.0, 1.0);
      return;
    }
    float avgD = weightedDoppler / dopplerWeightSum;
    // Map g in [0.55 .. 1.65] cleanly across Red -> Gold -> Cyan
    float normD = clamp((avgD - 0.55) / 1.10, 0.0, 1.0);
    vec3 coldRed = vec3(0.92, 0.16, 0.08);
    vec3 neutral = vec3(0.96, 0.84, 0.45);
    vec3 hotCyan = vec3(0.18, 0.88, 1.0);
    vec3 dCol = normD < 0.5 ? mix(coldRed, neutral, normD * 2.0) : mix(neutral, hotCyan, (normD - 0.5) * 2.0);
    float vis = clamp(pow(1.0 - transmittance, 0.65) + 0.18, 0.0, 1.0);
    fragColor = vec4(dCol * vis * 1.15, 1.0);
    return;
  }

  if (uViewMode == 3) {
    // Gravitational Deflection Angle & Photon Ring Winding Order Map
    if (captured) {
      fragColor = vec4(0.015, 0.015, 0.025, 1.0);
      return;
    }
    float deflAngle = acos(clamp(dot(initDir, finalDir), -1.0, 1.0));
    vec3 heat = turboHeatmap(deflAngle / PI);
    if (diskCrossings >= 2) {
      heat = mix(heat, vec3(1.0, 0.95, 0.72), 0.78);
    }
    fragColor = vec4(heat, 1.0);
    return;
  }

  if (uViewMode == 4) {
    // Adaptive Step Count Heatmap (shows low ~20-step outer space vs high-step narrow photon ring halo!)
    float ratio = float(stepsTaken) / max(float(uMaxSteps), 1.0);
    fragColor = vec4(turboHeatmap(ratio), 1.0);
    return;
  }

  fragColor = vec4(max(hdrCol, vec3(0.0)), 1.0);
}
