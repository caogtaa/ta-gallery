#version 300 es
precision highp float;

in vec3 vRayDir;

uniform sampler2D uCloudNoiseTex; // 256x256 seamless 2D: R=Perlin-Worley cumulus, G=detail, B=wispy cirrus
uniform sampler2D uWeatherTex;    // 128x128: R=macro coverage, G=cloud type, B=high cirrus mask

uniform vec3 uSunDir;
uniform float uTime;
uniform float uCoverage;
uniform float uWindSpeed;
uniform float uCirrusAmount;
uniform float uSilverLining;
uniform int uSelfShadowSteps; // 1..3 directional sun offset taps

out vec4 fragColor;

const float PI = 3.14159265359;
const float R_EARTH = 6360.0; // km

// Intersect ray from Earth surface (altitude 0.8 km) against curved planetary cloud shell at altKm
float intersectCloudShell(vec3 rd, float altKm) {
  float r0 = R_EARTH + 0.8;
  float rShell = R_EARTH + altKm;
  float b = r0 * rd.y;
  // Factored (r0 - rShell)*(r0 + rShell) eliminates FP32 catastrophic cancellation near 6360 km
  float c = (r0 - rShell) * (r0 + rShell);
  float disc = b * b - c;
  if (disc < 0.0) return -1.0;
  return -b + sqrt(disc);
}

float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  float d = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return (1.0 - g2) / (4.0 * PI * d * sqrt(d));
}

// Fast analytical atmospheric sky backdrop matched to golden-hour / noon / twilight sun elevation
vec3 evalBackdropSky(vec3 rd, vec3 sunDir) {
  float sunY = sunDir.y;
  float dayT = smoothstep(-0.08, 0.28, sunY);
  float sNorm = (sunY - 0.06) / 0.14;
  float sunsetT = exp(-(sNorm * sNorm));
  float up = clamp(rd.y, 0.0, 1.0);

  vec3 zenith = mix(vec3(0.006, 0.012, 0.034), mix(vec3(0.025, 0.105, 0.38), vec3(0.042, 0.085, 0.25), sunsetT * 0.50), dayT);
  vec3 horizon = mix(vec3(0.016, 0.028, 0.060), mix(vec3(0.32, 0.54, 0.84), vec3(0.88, 0.34, 0.12), sunsetT * 0.76), dayT);
  vec3 sky = mix(zenith, horizon, pow(1.0 - up, 3.6));

  float cosT = dot(rd, sunDir);
  float mie = henyeyGreenstein(cosT, 0.90) * 0.18 + henyeyGreenstein(cosT, 0.55) * 0.08;
  vec3 sunWarm = mix(vec3(1.25, 0.42, 0.12), vec3(1.15, 0.96, 0.76), smoothstep(0.02, 0.32, sunY));
  float sunVis = smoothstep(-0.04, 0.03, sunY) * smoothstep(-0.02, 0.02, rd.y);
  sky += sunWarm * mie * (0.25 + 0.75 * sunsetT + 0.22 * dayT) * sunVis;

  float disk = smoothstep(cos(0.0155), cos(0.0125), cosT);
  sky += sunWarm * disk * 22.0 * sunVis;
  return sky;
}

float sampleCumulusDensity(vec2 worldXzKm, vec2 windOff, float coverageBias) {
  vec2 weatherUv = worldXzKm * 0.018 + windOff * 0.25;
  float macro = textureLod(uWeatherTex, weatherUv, 0.0).r;
  vec2 shapeUv = worldXzKm * 0.052 + windOff;
  vec2 detailUv = worldXzKm * 0.145 + windOff * 1.45;
  float baseShape = textureLod(uCloudNoiseTex, shapeUv, 0.0).r;
  float detail = textureLod(uCloudNoiseTex, detailUv, 0.0).g;

  float shaped = baseShape * 0.78 + macro * 0.45 - (1.0 - detail) * 0.22;
  float thresh = mix(0.84, 0.34, clamp(uCoverage + coverageBias, 0.0, 1.0));
  return smoothstep(thresh, thresh + 0.28, shaped);
}

vec3 acesLite(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// Mobile 60fps Multi-Layer Curved-Shell Parallax Cloud Dome (0 extra RTs!)
// Projects view ray onto 3 concentric planetary shells (Low Cumulus, Crown Parallax Deck, High Cirrus)
// with directional sun-offset self-shadowing and dual-lobe silver lining.
void main() {
  vec3 rd = normalize(vRayDir);
  vec3 sunDir = normalize(uSunDir);

  vec3 sky = evalBackdropSky(rd, sunDir);

  if (rd.y > 0.005) {
    float sunY = sunDir.y;
    float dayT = smoothstep(-0.08, 0.26, sunY);
    float sNorm2 = (sunY - 0.06) / 0.14;
    float sunsetT = exp(-(sNorm2 * sNorm2));
    float cosTheta = dot(rd, sunDir);

    vec2 wind = vec2(uTime * 0.014 * uWindSpeed, uTime * 0.006 * uWindSpeed);
    vec3 sunColor = mix(vec3(0.05, 0.07, 0.14), mix(vec3(2.1, 0.72, 0.26), vec3(1.9, 1.78, 1.62), smoothstep(0.03, 0.34, sunY)), dayT);
    vec3 ambTop = mix(vec3(0.025, 0.04, 0.085), vec3(0.32, 0.48, 0.72), dayT);
    vec3 ambBot = mix(vec3(0.012, 0.018, 0.038), mix(vec3(0.12, 0.18, 0.30), vec3(0.36, 0.18, 0.19), sunsetT * 0.65), dayT);

    // Dual-lobe phase for crisp silver lining around sun + warm back-scatter
    float phase = mix(henyeyGreenstein(cosTheta, 0.76), henyeyGreenstein(cosTheta, -0.25), 0.28);
    float silverBoost = 0.50 + min(phase * 2.6, 2.2) * uSilverLining;

    // Horizon fade prevents infinite plane aliasing near rd.y -> 0
    float horizonFade = smoothstep(0.005, 0.13, rd.y);

    // 1. High-altitude wispy Cirrus shell (alt = 7.8 km)
    if (uCirrusAmount > 0.01) {
      float tCirrus = intersectCloudShell(rd, 7.8);
      if (tCirrus > 0.0 && tCirrus < 240.0) {
        vec2 cXz = rd.xz * tCirrus;
        float wisp = textureLod(uCloudNoiseTex, cXz * 0.022 + wind * 0.55, 0.0).b;
        float wispMask = textureLod(uWeatherTex, cXz * 0.009 + wind * 0.2, 0.0).b;
        float cAlpha = smoothstep(0.36, 0.82, wisp * 0.75 + wispMask * 0.5) * 0.42 * uCirrusAmount * horizonFade;
        vec3 cirrusCol = sunColor * (0.42 + 0.52 * min(phase * 2.2, 1.8)) + ambTop * 0.38;
        sky = mix(sky, cirrusCol, clamp(cAlpha, 0.0, 0.72));
      }
    }

    // 2. Dual-Deck Parallax Cumulus Shells (Lower Base 2.4 km + Upper Billow Crown 3.15 km)
    float tBase = intersectCloudShell(rd, 2.4);
    float tCrown = intersectCloudShell(rd, 3.15);

    if (tBase > 0.0 && tBase < 95.0) {
      vec2 baseXz = rd.xz * tBase;
      vec2 crownXz = rd.xz * tCrown;

      float dBase = sampleCumulusDensity(baseXz, wind, 0.0);
      float dCrown = sampleCumulusDensity(crownXz + vec2(0.8, -0.5), wind * 1.06, -0.08);
      // Parallax thickness combines lower deck silhouette + upper shifted sunlit billow crown
      float density = clamp(dBase * 0.75 + dCrown * 0.55, 0.0, 1.0);

      if (density > 0.005) {
        // Cheap 1..3 directional offset taps toward sun XZ for height-derivative cloud self-shadowing!
        vec2 sunStepXz = sunDir.xz / max(abs(sunDir.y) + 0.32, 0.32);
        int sSteps = clamp(uSelfShadowSteps, 1, 3);
        float shadowAccum = 0.0;
        for (int s = 1; s <= 3; ++s) {
          if (s > sSteps) break;
          float f = float(s) * 0.85;
          shadowAccum += sampleCumulusDensity(baseXz + sunStepXz * f, wind, 0.0) * (0.75 / float(s));
        }

        // Beer-Lambert + soft multi-scatter lift so cloud undersides stay dimensional instead of pitch black
        float beerDirect = exp(-shadowAccum * 1.85);
        float beerMulti = exp(-shadowAccum * 0.42) * 0.32;
        float litEnergy = (beerDirect + beerMulti) * silverBoost;

        // Vertical gradient between warm sunlit crown and cool shadowed base
        float crownRatio = clamp(dCrown / max(dBase + dCrown, 1e-4), 0.0, 1.0);
        vec3 ambient = mix(ambBot, ambTop, 0.2 + 0.8 * crownRatio);
        vec3 cloudCol = sunColor * litEnergy * (0.42 + 0.62 * crownRatio) + ambient;

        // Aerial perspective blend into horizon sky for distant clouds
        float distFade = exp(-tBase * 0.015);
        vec3 horizonTint = mix(vec3(0.02, 0.03, 0.06), mix(vec3(0.38, 0.58, 0.86), vec3(0.92, 0.38, 0.15), sunsetT * 0.8), dayT);
        cloudCol = mix(horizonTint, cloudCol, distFade);

        // Strictly ordered smoothstep (edge0 < edge1) for GLSL ES 3.00 / Metal / SPIR-V safety
        float farFade = 1.0 - smoothstep(32.0, 95.0, tBase);
        float alpha = clamp(density * 1.18 * horizonFade * farFade, 0.0, 0.96);
        sky = mix(sky, cloudCol, alpha);
      }
    }
  }

  vec3 mapped = acesLite(sky);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
