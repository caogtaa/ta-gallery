#version 300 es
precision highp float;

// Volumetric 3D pixel campfire flame shader.
// Adapted from Wayoung7/3D-Pixel-Campfire (MIT) and BV1iAHN6wEv2 9-step breakdown.

in vec3 vWorldPos;
out vec4 fragColor;

uniform sampler2D uSceneDepth;
uniform vec2 uLowResSize;
uniform mat4 uInvViewProj;
uniform mat4 uInvModel;
uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform float uIsOrtho;

uniform vec3 uColorOuter;
uniform vec3 uColorMid;
uniform vec3 uColorCore;
uniform vec2 uHeatSteps;
uniform float uFlameHeight;
uniform float uFlameRadius;
uniform float uFlameBase;
uniform float uRiseSpeed;
uniform float uTurbulence;
uniform int uMarchSteps;

const int FIRE_PARTICLE_COUNT = 40;
uniform vec4 uFireParticles[FIRE_PARTICLE_COUNT];
uniform float uFireParticleHeat[FIRE_PARTICLE_COUNT];

uniform float uFireTime;
uniform float uFlare;
uniform float uFireBody;
uniform float uFireGirth;
uniform float uFireTurbulence;
uniform vec2 uFireSteps;
uniform vec3 uFireAlpha;

// Feature & breakdown stage controls
uniform float uParticleWeight;   // 0 = body only (Step 1), 1 = particles active (Step 2+)
uniform float uMergeParticles;   // 0 = hard separate particles (Step 2), 1 = merged field (Step 3+)
uniform float uUseAlpha;         // 0 = opaque cel bands (Steps 1-3), 1 = 3-band alpha (Step 4+)
uniform float uUseDither;        // 0 = smooth band alpha, 1 = ordered Bayer 4x4 pixel dithering (Step 7)
uniform int uDebugHeat;          // 1 = false-color peak heat field inspection
uniform vec4 uObstacle;          // xyz = obstacle center in unscaled flame local space, w = radius (<= 0 off)
uniform float uObstacleHalfH;    // half-height of cylindrical obstacle in unscaled flame local space

const int TONGUES = 7;
const vec3 FIRE_BOX = vec3(0.61, 1.12, 0.61);
const vec3 FIRE_BOX_CENTER = vec3(0.0, 1.12, 0.0);

float fire_hash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float fire_noise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(fire_hash(i), fire_hash(i + vec3(1.0, 0.0, 0.0)), f.x),
      mix(fire_hash(i + vec3(0.0, 1.0, 0.0)), fire_hash(i + vec3(1.0, 1.0, 0.0)), f.x),
      f.y
    ),
    mix(
      mix(fire_hash(i + vec3(0.0, 0.0, 1.0)), fire_hash(i + vec3(1.0, 0.0, 1.0)), f.x),
      mix(fire_hash(i + vec3(0.0, 1.0, 1.0)), fire_hash(i + vec3(1.0, 1.0, 1.0)), f.x),
      f.y
    ),
    f.z
  );
}

float fire_fbm(vec3 p) {
  return 0.7 * fire_noise(p) + 0.3 * fire_noise(p * 2.03 + 17.1);
}

float fire_tongue(vec3 p, vec2 base, float radius, float height, float phase) {
  float h = (p.y - uFlameBase) / height;
  if (h <= 0.0 || h >= 1.0) {
    return 0.0;
  }
  vec2 sway = vec2(
    sin(p.y * 5.0 - uFireTime * 7.0 + phase),
    cos(p.y * 4.0 - uFireTime * 5.5 + phase * 1.7)
  ) * 0.06 * h;
  vec2 d = p.xz - base - sway;
  float w = radius * pow(1.0 - h, 0.7) * (0.8 + 1.0 * sqrt(h) * (1.0 - h));
  float f = max(1.0 - dot(d, d) / max(w * w, 1e-5), 0.0);
  return f * f;
}

float fire_tongue_hash(float n) {
  return fract(sin(n * 91.3 + 7.1) * 43758.5453);
}

float fire_body_field(vec3 p, float height) {
  float top = height * uFireBody;
  if (p.y < uFlameBase || p.y > uFlameBase + top) {
    return 0.0;
  }
  float radius = uFlameRadius * uFireGirth;
  float field = fire_tongue(p, vec2(0.0), radius * 1.05, top * 0.7, 0.0) * 1.1;
  for (int i = 0; i < TONGUES; i++) {
    float k = float(i);
    float dir = fire_tongue_hash(k + 1.0) > 0.5 ? 1.0 : -1.0;
    float a = k * 2.39996 + uFireTime * (0.25 + 0.3 * fire_tongue_hash(k)) * dir;
    vec2 base = vec2(cos(a), sin(a)) * radius * (0.2 + 0.4 * fire_tongue_hash(k + 3.0));
    float r = radius * (0.42 + 0.18 * fire_tongue_hash(k + 5.0));
    float beat = fire_noise(vec3(uFireTime * 1.1, k * 7.3, 0.5));
    float hk = top * (0.35 + 0.75 * beat * beat);
    field += fire_tongue(p, base, r, hk, k * 2.1);
  }
  return field;
}

float fire_particle_field(vec3 p) {
  float field = 0.0;
  for (int i = 0; i < FIRE_PARTICLE_COUNT; i++) {
    vec4 q = uFireParticles[i];
    vec3 d = p - q.xyz;
    d.y *= 0.45;
    float invR2 = 1.0 / max(q.w * q.w, 1e-5);
    float f = max(1.0 - dot(d, d) * invR2, 0.0);
    f *= f;
    field += f * f * uFireParticleHeat[i];
  }
  return field;
}

float fire_heat(vec3 p, float height) {
  // Carve solid obstacle cylinder interior so flames wrap around rather than poke through the lid
  if (uObstacle.w > 0.001) {
    vec3 od = p - uObstacle.xyz;
    float rDist = length(od.xz) - uObstacle.w;
    float yDist = abs(od.y) - uObstacleHalfH;
    if (rDist < 0.0 && yDist < 0.0) {
      return -1.0;
    }
  }
  float h = clamp((p.y - uFlameBase) / height, 0.0, 1.4);
  float body = fire_body_field(p, height);
  float particles = uParticleWeight > 0.01 ? fire_particle_field(p) * uParticleWeight : 0.0;

  float field;
  if (uMergeParticles > 0.5) {
    // Step 3+: smooth thermal field fusion (particles boost where body thins out)
    field = body + particles * clamp(1.0 - body, 0.2, 1.0);
  } else {
    // Step 2: separate rising particles detached from flame body
    field = max(body, particles * 0.72);
  }

  if (field <= 0.0) {
    return -1.0;
  }
  vec3 q = vec3(p.x * 2.2, (p.y - uFireTime * uRiseSpeed) * 1.8, p.z * 2.2);
  float n = fire_fbm(q);
  return (1.0 - exp(-field)) * (1.0 - 0.3 * min(h, 1.0)) - 0.1
       + (n - 0.5) * uTurbulence * uFireTurbulence * (0.2 + 1.1 * h) * min(field * 4.0, 1.0);
}

// 4x4 ordered Bayer threshold in [0, 1) via bit-interleaving (zero stack spilling on mobile GPUs)
float bayer4(ivec2 px) {
  int x = px.x & 3;
  int y = px.y & 3;
  int c = x ^ y;
  int m = ((c & 1) << 3) | ((y & 1) << 2) | (c & 2) | ((y & 2) >> 1);
  return (float(m) + 0.5) / 16.0;
}

void main() {
  vec2 screenUv = gl_FragCoord.xy / uLowResSize;

  vec3 worldDir;
  vec3 worldOrigin;
  if (uIsOrtho > 0.5) {
    worldDir = normalize(uCamForward);
    worldOrigin = vWorldPos - worldDir * dot(vWorldPos - uCamPos, worldDir);
  } else {
    worldOrigin = uCamPos;
    worldDir = normalize(vWorldPos - uCamPos);
  }

  vec3 ro = (uInvModel * vec4(worldOrigin, 1.0)).xyz + FIRE_BOX_CENTER;
  vec3 rd = (uInvModel * vec4(worldDir, 0.0)).xyz;
  vec3 safeRd = vec3(
    abs(rd.x) < 1e-6 ? 1e-6 : rd.x,
    abs(rd.y) < 1e-6 ? 1e-6 : rd.y,
    abs(rd.z) < 1e-6 ? 1e-6 : rd.z
  );
  vec3 invRd = 1.0 / safeRd;
  vec3 bMin = FIRE_BOX_CENTER - FIRE_BOX;
  vec3 bMax = FIRE_BOX_CENTER + FIRE_BOX;
  vec3 t0 = (bMin - ro) * invRd;
  vec3 t1 = (bMax - ro) * invRd;
  vec3 tNearV = min(t0, t1);
  vec3 tFarV = max(t0, t1);
  float tNear = max(max(tNearV.x, tNearV.y), tNearV.z);
  float tFar = min(min(tFarV.x, tFarV.y), tFarV.z);
  float tStart = max(tNear, 0.0);

  // Clip raymarch against hardware depth buffer for exact 3D log / stone / obstacle occlusion
  float depth = texture(uSceneDepth, screenUv).r;
  float tScene = tFar;
  if (depth < 0.99999) {
    vec4 clipPos = vec4(screenUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec4 worldH = uInvViewProj * clipPos;
    vec3 surfaceWorld = worldH.xyz / worldH.w;
    tScene = max(dot(surfaceWorld - worldOrigin, worldDir), 0.0);
  }

  float tEnd = min(tFar, tScene);
  float rayLength = tEnd - tStart;
  if (rayLength <= 1e-4) {
    discard;
  }

  float height = uFlameHeight * (0.82 + 0.36 * uFlare);
  float stepLength = rayLength / float(uMarchSteps);
  vec3 entryLocal = ro + rd * tStart;

  float hottest = -1.0;
  float peakNormY = 0.0;
  for (int i = 0; i < 96; i++) {
    if (i >= uMarchSteps) break;
    float d = (float(i) + 0.5) * stepLength;
    vec3 p = entryLocal + rd * d;
    float heat = fire_heat(p, height);
    if (heat > hottest) {
      hottest = heat;
      peakNormY = clamp((p.y - uFlameBase) / max(height, 1e-4), 0.0, 1.5);
    }
  }

  if (hottest + 0.04 <= 0.0) {
    discard;
  }

  if (uDebugHeat == 1) {
    float v = clamp((hottest + 0.04) / 0.96, 0.0, 1.0);
    vec3 dbg = mix(vec3(0.06, 0.08, 0.25), vec3(0.85, 0.18, 0.06), smoothstep(0.0, 0.45, v));
    dbg = mix(dbg, vec3(1.0, 0.65, 0.12), smoothstep(0.42, 0.78, v));
    dbg = mix(dbg, vec3(1.0, 0.98, 0.85), smoothstep(0.76, 1.0, v));
    fragColor = vec4(dbg, 0.95);
    return;
  }

  vec2 steps = uHeatSteps + uFireSteps;
  int band = hottest > steps.y ? 2 : hottest > steps.x ? 1 : 0;

  if (uUseDither > 0.5 && (band == 0 || peakNormY > 0.58)) {
    float edgeSoft = band == 0 ? smoothstep(-0.04, 0.22, hottest) : 1.0;
    float tipFade = mix(1.0, 0.38, smoothstep(0.52, 1.08, peakNormY));
    float ditherCov = edgeSoft * tipFade * (band == 0 ? 0.92 : 1.0);
    if (ditherCov < bayer4(ivec2(gl_FragCoord.xy))) {
      discard;
    }
  }

  vec3 col = band == 2 ? uColorCore : band == 1 ? uColorMid : uColorOuter;
  float bandAlpha = band == 2 ? uFireAlpha.z : band == 1 ? uFireAlpha.y : uFireAlpha.x;
  float alpha = uUseAlpha > 0.5 ? bandAlpha : 1.0;

  fragColor = vec4(col, alpha);
}
