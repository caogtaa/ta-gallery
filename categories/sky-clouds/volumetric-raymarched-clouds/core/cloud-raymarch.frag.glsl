#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 vUv;

uniform sampler3D uCloudNoise3D;  // 32^3 seamless Perlin-Worley base (R), Worley FBM (G), erosion (B)
uniform sampler2D uWeatherTex;    // 128^2 R=macro coverage, G=cloud type, B=cirrus
uniform sampler2D uSceneDepthTex; // Full-res hardware depth from scene prepass

uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform vec2 uFullTexelSize;

uniform float uTime;
uniform float uCoverage;
uniform float uCloudDensity;
uniform float uWindSpeed;
uniform int uMaxSteps;            // 24..56 adaptive view raymarch steps
uniform int uMultiScatterOctaves; // 1 = Oz/Wrenninge 4-octave multi-scattering + Beer-Powder, 0 = single-scatter
uniform int uDebugView;           // 0 = Full, 1 = Clouds Only, 2 = Ray Step Count Heatmap

out vec4 fragColor; // rgb = cloud inscatter (linear HDR) or heatmap, a = cloud transmittance (1=clear, 0=opaque)

const float PI = 3.14159265359;
const float R_EARTH = 6360.0;        // km
const float CLOUD_BOTTOM = 1.55;     // km above sea level
const float CLOUD_TOP    = 4.25;     // km above sea level (2.7 km volumetric cumulus deck)
const float CAM_ALT_KM   = 0.8;      // Alpine overlook altitude

// Returns both roots (tNear, tFar) with factored (r - rad)*(r + rad) to prevent FP32 cancellation
vec2 raySphereBoth(vec3 ro, vec3 rd, float rad) {
  float b = dot(ro, rd);
  float r = length(ro);
  float c = (r - rad) * (r + rad);
  float d = b * b - c;
  if (d < 0.0) return vec2(-1.0);
  float s = sqrt(d);
  return vec2(-b - s, -b + s);
}

// Handles cameras below, inside, or above the planetary cloud shell [CLOUD_BOTTOM, CLOUD_TOP]
bool intersectCloudLayer(vec3 ro, vec3 rd, out float tStart, out float tEnd) {
  float r = length(ro);
  float rBot = R_EARTH + CLOUD_BOTTOM;
  float rTop = R_EARTH + CLOUD_TOP;
  vec2 hitBot = raySphereBoth(ro, rd, rBot);
  vec2 hitTop = raySphereBoth(ro, rd, rTop);

  if (r < rBot) {
    if (hitTop.y <= 0.0) return false;
    tStart = max(hitBot.y, 0.0);
    tEnd = hitTop.y;
  } else if (r <= rTop) {
    tStart = 0.0;
    tEnd = (hitBot.x > 0.0) ? hitBot.x : hitTop.y;
  } else {
    if (hitTop.x < 0.0) return false;
    tStart = hitTop.x;
    tEnd = (hitBot.x > 0.0) ? hitBot.x : hitTop.y;
  }
  return tEnd > tStart;
}

// Jimenez (2014) Interleaved Gradient Noise jitter eliminates volumetric slicing artifacts
float ign(vec2 px) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(px, magic.xy)));
}

float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  float d = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return (1.0 - g2) / (4.0 * PI * d * sqrt(d));
}

float remap01(float v, float lo, float hi) {
  return clamp((v - lo) / max(hi - lo, 1e-4), 0.0, 1.0);
}

// Andrew Schneider (Horizon Zero Dawn / Nubis) 3D Volumetric Cloud Density Evaluation
// Uses explicit textureLod(..., 0.0) for strict HLSL/SPIR-V compatibility inside dynamic loops!
float sampleCloudDensity(vec3 posKm, float heightFrac, vec2 windKm, bool withErosion) {
  if (heightFrac <= 0.0 || heightFrac >= 1.0) return 0.0;

  // Height-dependent wind shear tilts cumulus crowns naturally downwind
  vec2 shearedXz = posKm.xz + windKm + vec2(heightFrac * 0.55, heightFrac * 0.22);
  vec3 weather = textureLod(uWeatherTex, shearedXz * 0.048 + windKm * 0.08, 0.0).rgb;

  // Strictly ordered smoothstep (edge0 < edge1) for GLSL ES 3.00 / Metal / Vulkan portability
  float topRound = mix(0.56, 0.96, weather.g);
  float heightGrad = smoothstep(0.0, 0.16, heightFrac) * (1.0 - smoothstep(topRound * 0.58, topRound, heightFrac));
  if (heightGrad <= 1e-3) return 0.0;

  vec3 shapeUvw = vec3(shearedXz * 0.165, heightFrac * 0.88);
  vec4 shapeNoise = textureLod(uCloudNoise3D, shapeUvw, 0.0);

  // Remap against calibrated cumulus threshold so clear blue-gold sky windows open between discrete 3D cloud banks!
  float baseShape = shapeNoise.r * 0.65 + shapeNoise.g * 0.35;
  float weatherMask = smoothstep(0.14, 0.86, weather.r);
  float threshold = mix(0.76, 0.26, clamp(uCoverage, 0.0, 1.0));
  float dens = remap01(baseShape * heightGrad * (0.28 + 0.72 * weatherMask), threshold, 0.88);

  // High-frequency Worley edge erosion (carves crisp billowy cauliflower puffs!)
  if (withErosion && dens > 0.01) {
    float erosion = textureLod(uCloudNoise3D, shapeUvw * 2.6 + vec3(windKm * 0.35, 0.0), 0.0).b;
    float erosionMod = mix(erosion, 1.0 - erosion, clamp(heightFrac * 1.35, 0.0, 1.0));
    dens = remap01(dens, erosionMod * 0.28, 1.0);
  }

  return dens * uCloudDensity;
}

// 4-step directional sun light-cone optical depth integration
float marchSunOpticalDepth(vec3 posKm, vec3 sunDir, vec2 windKm) {
  const float kSteps[4] = float[4](0.18, 0.48, 0.98, 1.85);
  float tau = 0.0;
  for (int i = 0; i < 4; ++i) {
    vec3 lp = posKm + sunDir * kSteps[i];
    float h = clamp((length(lp) - (R_EARTH + CLOUD_BOTTOM)) / (CLOUD_TOP - CLOUD_BOTTOM), 0.0, 1.0);
    float d = sampleCloudDensity(lp, h, windKm, false);
    float segLen = (i == 0) ? 0.25 : (kSteps[i] - kSteps[i - 1]);
    tau += d * segLen;
  }
  return tau;
}

vec3 stepHeatmap(float t) {
  vec3 c0 = vec3(0.06, 0.22, 0.85);
  vec3 c1 = vec3(0.05, 0.86, 0.65);
  vec3 c2 = vec3(0.96, 0.85, 0.12);
  vec3 c3 = vec3(0.95, 0.15, 0.12);
  if (t < 0.33) return mix(c0, c1, t / 0.33);
  if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
  return mix(c2, c3, clamp((t - 0.66) / 0.34, 0.0, 1.0));
}

// Pass 2: Half-Resolution Volumetric Cloud Raymarcher
// Uses exact 4-subpixel conservative depth early-out (0.5 * fullTexelSize) to keep silhouettes watertight!
void main() {
  vec2 hOff = uFullTexelSize * 0.5;
  float d0 = textureLod(uSceneDepthTex, clamp(vUv + vec2(-hOff.x, -hOff.y), 0.001, 0.999), 0.0).r;
  float d1 = textureLod(uSceneDepthTex, clamp(vUv + vec2( hOff.x, -hOff.y), 0.001, 0.999), 0.0).r;
  float d2 = textureLod(uSceneDepthTex, clamp(vUv + vec2(-hOff.x,  hOff.y), 0.001, 0.999), 0.0).r;
  float d3 = textureLod(uSceneDepthTex, clamp(vUv + vec2( hOff.x,  hOff.y), 0.001, 0.999), 0.0).r;
  float maxDepth = max(max(d0, d1), max(d2, d3));

  if (maxDepth < 0.9999) {
    fragColor = (uDebugView == 2) ? vec4(0.04, 0.05, 0.08, 1.0) : vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 farW = uInvViewProj * vec4(ndc, 1.0, 1.0);
  vec3 rd = normalize((farW.xyz / farW.w) - uCameraPos);
  vec3 sunDir = normalize(uSunDir);

  if (rd.y <= 0.006) {
    fragColor = (uDebugView == 2) ? vec4(0.04, 0.05, 0.08, 1.0) : vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 planetOrigin = vec3(0.0, R_EARTH + CAM_ALT_KM, 0.0);
  float tStart, tEnd;
  if (!intersectCloudLayer(planetOrigin, rd, tStart, tEnd)) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  // Clamp grazing horizon raymarch span to preserve fine step detail where clouds matter most
  float maxSpan = min(tEnd - tStart, 36.0);
  int maxSteps = clamp(uMaxSteps, 16, 56);
  float baseStep = maxSpan / float(maxSteps);

  float jitter = ign(gl_FragCoord.xy);
  float t = tStart + baseStep * jitter;

  float sunY = sunDir.y;
  float dayT = smoothstep(-0.08, 0.26, sunY);
  float sNorm = (sunY - 0.05) / 0.14;
  float sunsetT = exp(-(sNorm * sNorm));
  float cosTheta = dot(rd, sunDir);

  vec3 sunColor = mix(vec3(0.05, 0.07, 0.14), mix(vec3(2.8, 0.92, 0.30), vec3(2.3, 2.12, 1.90), smoothstep(0.02, 0.34, sunY)), dayT);
  vec3 skyTopAmb = mix(vec3(0.020, 0.032, 0.072), vec3(0.24, 0.38, 0.68), dayT);
  vec3 skyBotAmb = mix(vec3(0.008, 0.013, 0.028), mix(vec3(0.075, 0.115, 0.21), vec3(0.24, 0.13, 0.17), sunsetT * 0.70), dayT);
  vec3 horizonSky = mix(vec3(0.016, 0.028, 0.060), mix(vec3(0.32, 0.54, 0.84), vec3(0.88, 0.34, 0.12), sunsetT * 0.76), dayT);

  // Dual-lobe Henyey-Greenstein phase (strong golden silver lining + soft backward reflection)
  float phaseSingle = mix(henyeyGreenstein(cosTheta, 0.78), henyeyGreenstein(cosTheta, -0.30), 0.25);

  vec2 windKm = vec2(uTime * 0.18 * uWindSpeed, uTime * 0.07 * uWindSpeed);

  vec3 scatteredLight = vec3(0.0);
  float transmittance = 1.0;
  float weightedDist = 0.0;
  float weightAccum = 0.0;
  int stepsUsed = 0;
  bool inCloud = false;
  int emptyStreak = 0;

  for (int i = 0; i < 56; ++i) {
    if (i >= maxSteps || t > tStart + maxSpan || transmittance < 0.018) break;
    stepsUsed = i + 1;

    vec3 sp = planetOrigin + rd * t;
    float h = (length(sp) - (R_EARTH + CLOUD_BOTTOM)) / (CLOUD_TOP - CLOUD_BOTTOM);
    float curStep = inCloud ? baseStep : (baseStep * 1.85);

    float dens = sampleCloudDensity(sp, h, windKm, inCloud);
    if (dens > 0.002) {
      if (!inCloud) {
        // Step back half a coarse stride on first entry so cloud front edges stay razor-clean!
        t = max(t - baseStep * 0.9, tStart);
        inCloud = true;
        emptyStreak = 0;
        continue;
      }
      emptyStreak = 0;

      float sunTau = marchSunOpticalDepth(sp, sunDir, windKm);
      float directEnergy = 0.0;

      if (uMultiScatterOctaves == 1) {
        // Wrenninge / Oz (2013) 4-Octave Multi-Scattering Approximation:
        // Sums attenuated Beer's Law + broadened HG phase so thick cloud undersides stay luminous!
        float atten = 1.0;
        float contrib = 1.0;
        float phaseScale = 1.0;
        for (int o = 0; o < 4; ++o) {
          float pOct = mix(
            henyeyGreenstein(cosTheta, 0.78 * phaseScale),
            henyeyGreenstein(cosTheta, -0.30 * phaseScale),
            0.25
          );
          directEnergy += contrib * exp(-sunTau * atten * 3.1) * (0.34 + min(pOct * 3.4, 2.8));
          atten *= 0.44;
          contrib *= 0.46;
          phaseScale *= 0.52;
        }
        // Step-count-independent Beer-Powder Sugar Effect (depends on sunTau, NOT curStep!)
        float powder = 1.0 - 0.62 * exp(-sunTau * 2.4);
        directEnergy *= mix(1.0, powder, clamp(1.0 - cosTheta * 0.5, 0.2, 0.85));
      } else {
        // Single-Scattering Control (observe dark, heavy cloud undersides!)
        directEnergy = exp(-sunTau * 3.1) * (0.34 + min(phaseSingle * 3.4, 2.8));
      }

      vec3 ambient = mix(skyBotAmb, skyTopAmb, clamp(h * 0.88 + 0.08, 0.0, 1.0)) * (0.35 + 0.65 * exp(-sunTau * 0.65));
      vec3 luminance = sunColor * directEnergy * 0.56 + ambient;

      // Exact energy-conserving analytical step integration for water droplets (albedo ~ 1.0 => sigmaS == sigmaT):
      //   integral_0^ds (sigmaS * L * exp(-sigmaT * s)) ds = (sigmaS / sigmaT) * L * (1 - exp(-sigmaT * ds))
      //                                                    = L * (1 - stepTrans)
      float sigmaT = dens * 3.2;
      float stepTrans = exp(-sigmaT * curStep);
      vec3 stepScat = luminance * (1.0 - stepTrans);

      scatteredLight += transmittance * stepScat;
      weightedDist += t * transmittance * (1.0 - stepTrans);
      weightAccum += transmittance * (1.0 - stepTrans);
      transmittance *= stepTrans;
    } else {
      emptyStreak++;
      if (emptyStreak >= 2) inCloud = false;
    }

    t += curStep;
  }

  if (uDebugView == 2) {
    float normSteps = float(stepsUsed) / float(max(maxSteps, 1));
    fragColor = vec4(stepHeatmap(normSteps), 1.0);
    return;
  }

  // Blend distant clouds smoothly into horizon aerial haze (single premultiplied horizonFade!)
  float avgDist = (weightAccum > 1e-4) ? (weightedDist / weightAccum) : tStart;
  float aerialBlend = 1.0 - exp(-max(avgDist - 10.0, 0.0) * 0.014);
  float horizonFade = smoothstep(0.006, 0.10, rd.y);
  float rawOpacity = 1.0 - transmittance;

  vec3 blended = mix(scatteredLight, horizonSky * rawOpacity, clamp(aerialBlend * 0.48, 0.0, 0.48));
  vec3 cloudRgb = blended * horizonFade;
  float finalTrans = 1.0 - rawOpacity * horizonFade;

  fragColor = vec4(cloudRgb, finalTrans);
}
