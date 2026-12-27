precision highp float;
precision highp int;
precision highp sampler3D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler3D uNoise3D;
uniform mat4 uInvProj;
uniform mat4 uInvView;
uniform vec3 uCamPos;
uniform vec2 uRes;
uniform float uTime;
uniform float uFlightBlend;   // 0 = Hover (悬停), 1 = Flight Plume (腾云), >1 = LMB Boost
uniform float uBoostAmount;   // [0, 1] smooth LMB turbo boost
uniform float uCloudDensity;
uniform float uErosion;
uniform float uSilverLining;
uniform float uMultiScatter;
uniform vec3 uSunDir;
uniform int uMaxSteps;
uniform int uViewMode;        // 0: Full, 1: Split Multi vs Single Scatter, 2: Raw Smooth-Min SDF, 3: Optical Depth/Phase, 4: AABB Step Heatmap

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / max(1e-4, k), 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float sdEllipsoid(vec3 p, vec3 c, vec3 r) {
  vec3 q = (p - c) / r;
  float k0 = length(q);
  float k1 = length(q / r);
  return k0 * (k0 - 1.0) / max(1e-4, k1);
}

vec2 intersectAABB(vec3 ro, vec3 rd, vec3 bmin, vec3 bmax) {
  vec3 invD = 1.0 / (rd + vec3(1e-7));
  vec3 t0 = (bmin - ro) * invD;
  vec3 t1 = (bmax - ro) * invD;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float tNear = max(max(tmin.x, tmin.y), tmin.z);
  float tFar = min(min(tmax.x, tmax.y), tmax.z);
  return vec2(max(tNear, 0.0), tFar);
}

float ign(vec2 pixel) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(pixel, magic.xy)));
}

float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.56637 * pow(max(0.001, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
}

float cloudPhase(float cosTheta) {
  float fwd = hgPhase(cosTheta, 0.68);
  float mid = hgPhase(cosTheta, 0.25);
  float back = hgPhase(cosTheta, -0.22);
  return mix(back, mix(mid, fwd, 0.55 * uSilverLining), 0.72);
}

// Sculpted dynamic 8-lobe Smooth-Min SDF skeleton for Nimbus (筋斗云)
// Hover: compact buoyant cumulus; Flight: upward-climbing diagonal plume streaming from lower-left tail to bright right head
float evalNimbusSDF(vec3 p, float flight, float t) {
  float f = clamp(flight, 0.0, 1.45);
  float bob = sin(t * 1.25) * (0.06 - 0.025 * clamp(f, 0.0, 1.0));
  vec3 q = p - vec3(0.0, bob, 0.0);

  // Upward-right climbing pitch matching #09 Nimbus: head higher-right (+X,+Y), wispy tail sweeping lower-left (-X,-Y)
  float pitchAngle = -0.16 * clamp(f, 0.0, 1.2);
  float cp = cos(pitchAngle);
  float sp = sin(pitchAngle);
  q.xy = mat2(cp, sp, -sp, cp) * q.xy;

  // Aerodynamic slipstream flutter along the trailing tail
  float tailT = clamp((-q.x + 0.8) / 4.8, 0.0, 1.0);
  q.y += sin(tailT * 3.0 - t * (1.5 + f * 1.8)) * 0.09 * f * tailT;
  q.z += cos(tailT * 2.6 - t * 1.3) * 0.08 * f * tailT;

  // 1. Plump sculpted leading cloud head (bright right brow)
  float d = sdEllipsoid(q, vec3(mix(0.42, 1.62, f), mix(0.18, 0.22, f), 0.02), vec3(1.06, 0.84, 0.94));

  // 2. Sculpted upper-right billow crown (gives distinct cumulus dome silhouette)
  d = smin(d, sdEllipsoid(q, vec3(mix(-0.08, 0.78, f), mix(0.52, 0.42, f), -0.06), vec3(0.95, 0.78, 0.88)), 0.34);

  // 3. Secondary upper-center billowing hump
  d = smin(d, sdEllipsoid(q, vec3(mix(-0.78, -0.35, f), mix(0.30, 0.24, f), 0.14), vec3(0.92, 0.68, 0.84)), 0.38);

  // 4. Dense rounded mid-lower cloud belly
  d = smin(d, sdEllipsoid(q, vec3(mix(0.05, 0.32, f), -0.34, 0.06), vec3(mix(1.48, 1.98, f), 0.54, 0.92)), 0.42);

  // 5. Rear main wake lobe (elongates leftward in Flight)
  d = smin(d, sdEllipsoid(q, vec3(mix(-1.05, -1.65, f), mix(-0.02, -0.08, f), -0.08), vec3(mix(0.84, 1.55, f), mix(0.62, 0.56, f), 0.82)), 0.46);

  // 6. Upper wind-sheared trailing crest wisp (peels off top-left)
  d = smin(d, sdEllipsoid(q, vec3(mix(-0.55, -2.15, f), mix(0.36, 0.30, f), 0.12), vec3(mix(0.55, 1.48, f), mix(0.38, 0.26, f), 0.54)), 0.42);

  // 7. Lower-left trailing vapor plume (extends deep into misty valley during flight/boost)
  d = smin(d, sdEllipsoid(q, vec3(mix(-1.15, -3.25, f), mix(-0.18, -0.32, f), 0.05), vec3(mix(0.52, 1.48, f), mix(0.36, 0.34, f), 0.58)), 0.50);

  // 8. Front-lower forward puff
  d = smin(d, sdEllipsoid(q, vec3(mix(1.02, 1.92, f), -0.14, -0.18), vec3(0.66, 0.50, 0.64)), 0.36);

  return d;
}

// Fast single-tap density for light-march shadow cone (cuts shadow ALU & texture reads by 50%)
float sampleLightDensity(vec3 p, float flight, float t) {
  float d = evalNimbusSDF(p, flight, t);
  if (d > 0.68) return 0.0;

  float f = clamp(flight, 0.0, 1.45);
  float windSpeed = mix(0.06, 0.32, clamp(flight, 0.0, 1.0)) + uBoostAmount * 0.42;
  float wakeStretch = mix(1.0, 0.48, clamp((-p.x + 0.5) / 4.2, 0.0, 1.0) * clamp(flight, 0.0, 1.0));
  vec3 uvw = vec3(p.x * 0.25 * wakeStretch, p.y * 0.32, p.z * 0.28) + vec3(t * windSpeed, -t * 0.03, t * 0.02);

  vec4 n = texture(uNoise3D, uvw);
  float dispD = d - (n.r - 0.52) * 0.72 * uErosion;
  float base = smoothstep(0.45, -0.62, dispD);
  if (base <= 0.002) return 0.0;

  float eroded = base - (1.0 - n.r) * (0.58 * uErosion);
  return clamp(eroded * 1.45, 0.0, 1.0) * uCloudDensity;
}

// Full volumetric density with SDF billow displacement + wispy tail shear erosion
float sampleCloudDensity(vec3 p, float flight, float t, out float outSdf) {
  float d = evalNimbusSDF(p, flight, t);
  outSdf = d;
  if (d > 0.72) return 0.0;

  float f = clamp(flight, 0.0, 1.45);
  float windSpeed = mix(0.06, 0.32, clamp(flight, 0.0, 1.0)) + uBoostAmount * 0.42;
  float tailFactor = clamp((-p.x + 0.4) / 4.4, 0.0, 1.0) * clamp(flight, 0.0, 1.0);
  // Stretch noise horizontally along the rear wake to create authentic sheared wind streaks
  float wakeStretch = mix(1.0, 0.44, tailFactor);

  vec3 uvwBase = vec3(p.x * 0.25 * wakeStretch, p.y * 0.32, p.z * 0.28)
               + vec3(t * windSpeed, -t * 0.03, t * 0.02);
  vec4 nBase = texture(uNoise3D, uvwBase);

  // Displace the SDF boundary itself with 3D Perlin-Worley billow + wispy curl so outline is puffy & vaporous!
  float billowDisp = (nBase.r - 0.50) * 0.78 + (nBase.b - 0.50) * 0.32 * tailFactor;
  float dispD = d - billowDisp * uErosion;

  float edgeSoft = mix(0.46, 0.74, tailFactor);
  float baseShape = smoothstep(edgeSoft, -0.68, dispD);
  if (baseShape <= 0.002) return 0.0;

  // Second fine octave (domain-warped high-frequency Worley puffs & feathery filaments)
  vec3 warp = (nBase.aaa - 0.5) * 0.16;
  vec4 nFine = texture(uNoise3D, uvwBase * 2.25 + warp + vec3(t * windSpeed * 0.55, 0.0, 0.0));

  float detailCarve = mix(nFine.g, nFine.b, 0.35 + 0.45 * tailFactor);
  // Carve stronger near edges and in trailing wake so wisps dissolve softly over mountains
  float edgeMask = 1.0 - smoothstep(0.18, 0.92, baseShape);
  float carveStrength = uErosion * (0.34 + 0.48 * edgeMask + 0.24 * tailFactor);

  float dens = baseShape - (1.0 - detailCarve) * carveStrength;
  dens = clamp(dens / max(0.28, 1.0 - carveStrength * 0.45), 0.0, 1.0);
  // Soften trailing tail opacity so mountain peaks show gently through feathery wisps
  dens *= mix(1.0, 0.62, tailFactor * tailFactor);
  return pow(dens, 1.12) * uCloudDensity;
}

// Fast 3-step exponential sun shadow cone (captures both crevice shading and deep belly occlusion)
float marchLightOD(vec3 p, vec3 sunDir, float flight, float t) {
  float od = 0.0;
  od += sampleLightDensity(p + sunDir * 0.24, flight, t) * 0.26;
  od += sampleLightDensity(p + sunDir * 0.64, flight, t) * 0.48;
  od += sampleLightDensity(p + sunDir * 1.38, flight, t) * 0.88;
  return od;
}

vec3 turboRamp(float x) {
  x = clamp(x, 0.0, 1.0);
  vec3 a = vec3(0.08, 0.16, 0.45);
  vec3 b = vec3(0.10, 0.76, 0.72);
  vec3 c = vec3(0.96, 0.78, 0.16);
  vec3 d = vec3(0.90, 0.22, 0.14);
  if (x < 0.33) return mix(a, b, x / 0.33);
  if (x < 0.66) return mix(b, c, (x - 0.33) / 0.33);
  return mix(c, d, (x - 0.66) / 0.34);
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 viewPos = uInvProj * vec4(ndc, -1.0, 1.0);
  vec3 viewDir = normalize(viewPos.xyz / viewPos.w);
  vec3 rd = normalize((uInvView * vec4(viewDir, 0.0)).xyz);
  vec3 ro = uCamPos;

  float flight = uFlightBlend + uBoostAmount * 0.42;

  // Tight dynamic AABB enclosing the localized cloud (zero raymarching outside!)
  vec3 boxMin = vec3(mix(-2.5, -5.2, clamp(flight, 0.0, 1.4)), -1.85, -1.75);
  vec3 boxMax = vec3(mix(2.3, 3.1, clamp(flight, 0.0, 1.4)), 1.95, 1.75);

  vec2 hit = intersectAABB(ro, rd, boxMin, boxMax);
  if (hit.x >= hit.y) {
    if (uViewMode == 4) {
      fragColor = vec4(0.03, 0.05, 0.10, 1.0);
      return;
    }
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  // Diagnostic View 2: Raw Smooth-Min SDF Iso-Surface (before 3D Worley erosion)
  if (uViewMode == 2) {
    float tCur = hit.x;
    bool hitSurf = false;
    vec3 pHit = ro;
    for (int i = 0; i < 48; i++) {
      vec3 p = ro + rd * tCur;
      float d = evalNimbusSDF(p, flight, uTime);
      if (d < 0.015) {
        hitSurf = true;
        pHit = p;
        break;
      }
      tCur += max(0.04, d * 0.85);
      if (tCur > hit.y) break;
    }
    if (!hitSurf) {
      fragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    vec2 e = vec2(0.02, 0.0);
    vec3 N = normalize(vec3(
      evalNimbusSDF(pHit + e.xyy, flight, uTime) - evalNimbusSDF(pHit - e.xyy, flight, uTime),
      evalNimbusSDF(pHit + e.yxy, flight, uTime) - evalNimbusSDF(pHit - e.yxy, flight, uTime),
      evalNimbusSDF(pHit + e.yyx, flight, uTime) - evalNimbusSDF(pHit - e.yyx, flight, uTime)
    ));
    float ndl = max(0.0, dot(N, uSunDir));
    float rim = pow(1.0 - max(0.0, dot(N, -rd)), 2.5);
    vec3 col = mix(vec3(0.18, 0.24, 0.36), vec3(0.88, 0.90, 0.94), ndl * 0.78 + 0.22);
    col += vec3(0.40, 0.70, 1.0) * rim * 0.45;
    float stripe = smoothstep(0.90, 0.98, abs(sin(pHit.x * 4.0)));
    col = mix(col, vec3(1.0, 0.76, 0.30), stripe * 0.32);
    fragColor = vec4(col, 0.0);
    return;
  }

  float pathLen = hit.y - hit.x;
  float baseStep = pathLen / float(uMaxSteps);
  float jitter = ign(gl_FragCoord.xy + fract(uTime * 1.618) * 19.0);
  float tCur = hit.x + baseStep * jitter;

  float transmittance = 1.0;
  vec3 scattered = vec3(0.0);
  float accOD = 0.0;
  float accLight = 0.0;
  float accPhase = 0.0;
  int stepsTaken = 0;

  float cosTheta = dot(rd, uSunDir);
  float phaseVal = cloudPhase(cosTheta);

  bool singleScatterOnly = (uViewMode == 1 && vUv.x > 0.5);

  // Calibrated dusk exposure: crisp bright silver-white upper crest + deep velvety slate-periwinkle shadowed belly
  vec3 sunColor = vec3(1.12, 1.08, 1.02);
  vec3 skyTopCol = vec3(0.28, 0.36, 0.52);
  vec3 valleyShadowCol = vec3(0.055, 0.088, 0.165);

  for (int i = 0; i < 80; i++) {
    if (i >= uMaxSteps || tCur >= hit.y || transmittance < 0.03) break;
    stepsTaken++;

    vec3 p = ro + rd * tCur;
    float sdf;
    float dens = sampleCloudDensity(p, flight, uTime, sdf);

    if (dens > 0.004) {
      float dt = baseStep;
      float lightOD = marchLightOD(p, uSunDir, flight, uTime);

      // Strong directional self-shadowing across billows + Beer-Powder silky rim sugar
      float powder = 1.0 - 0.58 * exp(-dens * 3.4);
      float directLight;

      if (singleScatterOnly) {
        directLight = exp(-lightOD * 3.15) * (0.28 + phaseVal * 1.45);
      } else {
        // Oz 3-octave multiple scattering: bright translucent outer puffs, deep soft periwinkle-slate inner crevices
        float ms = 0.0;
        float atten = 1.0;
        float contrib = 1.0;
        float phaseOct = 1.0;
        for (int o = 0; o < 3; o++) {
          float pOct = mix(0.20, 0.30 + phaseVal * 1.40, phaseOct);
          ms += contrib * exp(-lightOD * 3.15 * atten) * pOct;
          atten *= 0.40;
          contrib *= 0.44 * uMultiScatter;
          phaseOct *= 0.48;
        }
        directLight = ms * mix(0.82, powder * 1.28, 0.58);
      }

      // Vertical sky-to-valley ambient bounce (lit silver-blue crown, rich cool slate-blue underside)
      float hFrac = clamp((p.y + 0.90) / 2.2, 0.0, 1.0);
      float ambOcc = exp(-accOD * 0.55) * mix(0.45, 1.08, hFrac);
      vec3 ambient = mix(valleyShadowCol, skyTopCol, smoothstep(0.08, 0.94, hFrac)) * ambOcc;
      if (singleScatterOnly) ambient *= 0.32;

      // Forward-scattered silver-lining glow along sunlit upper ridge & wispy edges
      float rimGlow = exp(-lightOD * 2.9) * smoothstep(0.05, 0.95, cosTheta * 0.5 + 0.5) * uSilverLining * 0.36;
      if (singleScatterOnly) rimGlow = 0.0;

      // Cool periwinkle-indigo color shift inside shadowed cloud core matching #09 dusk palette
      vec3 shadowTint = vec3(0.44, 0.55, 0.80);
      vec3 directCol = mix(shadowTint, sunColor, clamp(exp(-lightOD * 2.1), 0.0, 1.0));
      vec3 luminance = directCol * (directLight + rimGlow) + ambient;

      float sigma = dens * 1.38;
      float stepTrans = exp(-sigma * dt);
      vec3 stepScatter = luminance * (1.0 - stepTrans);

      scattered += transmittance * stepScatter;
      transmittance *= stepTrans;

      accOD += dens * dt;
      accLight += directLight * dens * dt;
      accPhase += (phaseVal + rimGlow) * dens * dt;

      tCur += dt;
    } else {
      // Aggressive SDF empty-space skipping outside dilated erosion margin
      float skip = max(baseStep, (sdf - 0.62) * 0.78);
      tCur += skip;
    }
  }

  if (uViewMode == 3) {
    float invOd = 1.0 / max(0.05, accOD);
    vec3 diag = vec3(
      clamp(1.0 - transmittance, 0.0, 1.0),
      clamp(accLight * invOd * 0.95, 0.0, 1.0),
      clamp(accPhase * invOd * 1.05, 0.0, 1.0)
    );
    fragColor = vec4(diag, transmittance);
    return;
  }

  if (uViewMode == 4) {
    vec3 heat = turboRamp(float(stepsTaken) / float(uMaxSteps));
    fragColor = vec4(heat + vec3(0.0, 0.18, 0.28) * (1.0 - transmittance) * 0.25, 0.0);
    return;
  }

  fragColor = vec4(scattered, transmittance);
}
