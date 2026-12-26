precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uShadowMap;
uniform mat4 uInvProj;
uniform mat4 uInvView;
uniform mat4 uLightViewProj;
uniform vec3 uCamPos;
uniform vec3 uLightDir;
uniform vec2 uViewport;
uniform float uShadowMapSize;
uniform float uShadowRadius;
uniform float uShadowBias;
uniform float uSunIntensity;
uniform float uEnvIntensity;
uniform int uShadowMode;
uniform int uViewMode;
uniform int uLightingMood;

uniform vec3 uLanternPos;
uniform float uLanternIntensity;

out vec4 fragColor;

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec2 vogelDiskSample(int idx, int total, float phi) {
  float r = sqrt((float(idx) + 0.5) / float(total));
  float theta = float(idx) * 2.39996323 + phi;
  return vec2(cos(theta), sin(theta)) * r;
}

float evalFloorShadow(vec3 hitP) {
  vec4 lClip = uLightViewProj * vec4(hitP + vec3(0.0, 0.025, 0.0), 1.0);
  vec3 lProj = lClip.xyz / max(lClip.w, 1e-5);
  vec2 sUv = lProj.xy * 0.5 + 0.5;
  float refDepth = lProj.z * 0.5 + 0.5 - uShadowBias;
  if (any(lessThan(sUv, vec2(0.002))) || any(greaterThan(sUv, vec2(0.998))) || refDepth > 1.0 || refDepth < 0.0) {
    return 1.0;
  }
  if (uShadowMode == 2) {
    return refDepth <= texture(uShadowMap, sUv).r ? 1.0 : 0.0;
  }

  float texel = 1.0 / max(uShadowMapSize, 256.0);
  float angle = ign(gl_FragCoord.xy) * 6.2831853;
  float filterRadius = uShadowRadius * texel;

  if (uShadowMode == 0) {
    float bSum = 0.0;
    float bCnt = 0.0;
    float searchRadius = max(uShadowRadius * 1.5, 2.5) * texel;
    for (int i = 0; i < 8; i++) {
      vec2 off = vogelDiskSample(i, 8, angle) * searchRadius;
      float sd = texture(uShadowMap, clamp(sUv + off, vec2(0.001), vec2(0.999))).r;
      if (sd < refDepth) {
        bSum += sd;
        bCnt += 1.0;
      }
    }
    if (bCnt < 0.5) return 1.0;
    float rDist = max(refDepth - bSum / bCnt, 0.0);
    filterRadius = uShadowRadius * clamp(rDist * 26.0, 0.22, 2.1) * texel;
  }

  float vis = 0.0;
  for (int i = 0; i < 16; i++) {
    vec2 off = vogelDiskSample(i, 16, angle) * filterRadius;
    vis += refDepth <= texture(uShadowMap, clamp(sUv + off, vec2(0.001), vec2(0.999))).r ? 1.0 : 0.0;
  }
  return vis / 16.0;
}

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec4 farClip = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 farView = uInvProj * farClip;
  vec3 rayDir = normalize((uInvView * vec4(farView.xyz / farView.w, 0.0)).xyz);

  // Smooth gallery cyclorama backdrop
  vec3 skyTop = vec3(0.11, 0.14, 0.20);
  vec3 skyLow = vec3(0.26, 0.24, 0.22);
  if (uLightingMood == 1) {
    skyTop = vec3(0.025, 0.030, 0.042);
    skyLow = vec3(0.085, 0.085, 0.098);
  } else if (uLightingMood == 2) {
    skyTop = vec3(0.035, 0.055, 0.13);
    skyLow = vec3(0.18, 0.11, 0.16);
  }
  vec3 col = mix(skyLow, skyTop, smoothstep(-0.12, 0.55, rayDir.y));

  if (uViewMode == 2) {
    col = vec3(0.055, 0.065, 0.088);
  } else if (uViewMode == 3) {
    col = vec3(0.10, 0.12, 0.16);
  }

  float screenX = gl_FragCoord.x / max(uViewport.x, 1.0);
  bool showStatic = (uViewMode == 4) || (uViewMode == 1 && screenX > 0.5);

  // Analytic shadow-receiving studio plinth & gallery floor at y = 0.0
  if (rayDir.y < -0.002) {
    float tFloor = -uCamPos.y / rayDir.y;
    if (tFloor > 0.0 && tFloor < 60.0) {
      vec3 hitP = uCamPos + rayDir * tFloor;
      float radial = length(hitP.xz);
      float fade = exp(-radial * 0.11);

      // Subtle architectural concrete/studio floor + circular calibration turntable rings
      float gx = abs(fract(hitP.x * 0.75 + 0.5) - 0.5);
      float gz = abs(fract(hitP.z * 0.75 + 0.5) - 0.5);
      float grid = 1.0 - smoothstep(0.012, 0.032, min(gx, gz));
      float ring = 1.0 - smoothstep(0.018, 0.045, abs(radial - 1.35))
                 + (1.0 - smoothstep(0.018, 0.045, abs(radial - 2.65))) * 0.65;

      vec3 floorAlb = vec3(0.32, 0.30, 0.28) + vec3(0.04) * (grid * 0.45 + ring * 0.8);
      if (uLightingMood == 1) floorAlb = vec3(0.15, 0.155, 0.175) + vec3(0.035) * (grid * 0.45 + ring * 0.8);

      float shadowVis = showStatic ? 1.0 : evalFloorShadow(hitP);

      if (uViewMode == 3) {
        vec3 sCol = mix(vec3(0.10, 0.13, 0.21), vec3(0.94, 0.93, 0.89), shadowVis);
        col = mix(col, sCol, fade);
      } else if (uViewMode == 2) {
        col = mix(col, vec3(0.5, 1.0, 0.5) * 0.45, fade * 0.5);
      } else {
        vec3 sunCol = vec3(1.18, 1.02, 0.85) * uSunIntensity * 0.38;
        vec3 ambCol = mix(vec3(0.18, 0.20, 0.26), vec3(0.30, 0.31, 0.34), float(showStatic)) * uEnvIntensity;
        if (uLightingMood == 1 && !showStatic) ambCol *= 0.55;

        // Warm bounce on floor from interactive LMB point lantern
        vec3 lVec = uLanternPos - hitP;
        float lDist = max(length(lVec), 0.2);
        float lNdl = max(lVec.y / lDist, 0.0);
        float lAtten = showStatic ? 0.0 : (uLanternIntensity / (1.0 + 0.55 * lDist * lDist));
        vec3 lanternLight = vec3(1.55, 0.76, 0.26) * lNdl * lAtten * 1.1;

        vec3 litFloor = floorAlb * (ambCol + sunCol * max(uLightDir.y, 0.15) * shadowVis + lanternLight);
        col = mix(col, litFloor, fade);
      }
    }
  }

  // Visible glowing dynamic lantern orb when active (left side of split or full relit view)
  if (!showStatic && uViewMode != 2 && uViewMode != 3 && uLanternIntensity > 0.05) {
    vec3 toL = uLanternPos - uCamPos;
    float tProj = dot(toL, rayDir);
    if (tProj > 0.1) {
      float d = length(uCamPos + rayDir * tProj - uLanternPos);
      float glow = exp(-d * d * 12.0) * 0.65;
      float core = smoothstep(0.12, 0.045, d);
      col += vec3(1.0, 0.62, 0.22) * glow + vec3(1.0, 0.94, 0.78) * core * 2.2;
    }
  }

  if (uViewMode == 1 && abs(gl_FragCoord.x - uViewport.x * 0.5) < 1.25) {
    fragColor = vec4(0.24, 0.95, 1.0, 1.0);
    return;
  }

  fragColor = vec4(pow(acesFilmic(col), vec3(1.0 / 2.2)), 1.0);
}
