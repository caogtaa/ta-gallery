#version 300 es
precision highp float;

// Pixel-quantized thermal convection heat-haze refraction plume (Step 5)
// with foreground hardware-depth guard so foreground rocks/obstacles never bleed.

in vec3 vWorldPos;
out vec4 fragColor;

uniform sampler2D uSceneColor;
uniform sampler2D uSceneDepth;
uniform vec2 uLowResSize;
uniform mat4 uInvViewProj;
uniform mat4 uInvModel;
uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform float uIsOrtho;
uniform float uTime;
uniform float uStrength;

const vec3 HAZE_BOX = vec3(0.60, 1.48, 0.60);
const vec3 HAZE_CENTER = vec3(0.0, 1.56, 0.0);

float hash3(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(hash3(i), hash3(i + vec3(1.0, 0.0, 0.0)), f.x),
      mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x),
      f.y
    ),
    mix(
      mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x),
      mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x),
      f.y
    ),
    f.z
  );
}

void main() {
  if (uStrength <= 0.001) discard;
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

  vec3 ro = (uInvModel * vec4(worldOrigin, 1.0)).xyz + HAZE_CENTER;
  vec3 rd = (uInvModel * vec4(worldDir, 0.0)).xyz;
  vec3 safeRd = vec3(
    abs(rd.x) < 1e-6 ? 1e-6 : rd.x,
    abs(rd.y) < 1e-6 ? 1e-6 : rd.y,
    abs(rd.z) < 1e-6 ? 1e-6 : rd.z
  );
  vec3 invRd = 1.0 / safeRd;
  vec3 t0 = (HAZE_CENTER - HAZE_BOX - ro) * invRd;
  vec3 t1 = (HAZE_CENTER + HAZE_BOX - ro) * invRd;
  float tNear = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));
  float tFar = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));
  float tStart = max(tNear, 0.0);

  // Foreground depth guard: skip if opaque geometry lies in front of the plume
  float depth = texture(uSceneDepth, screenUv).r;
  float tScene = tFar + 1.0;
  if (depth < 0.99999) {
    vec4 wpH = uInvViewProj * vec4(screenUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec3 surfW = wpH.xyz / wpH.w;
    tScene = dot(surfW - worldOrigin, worldDir);
  }
  if (tScene <= tStart + 0.02 || tFar <= tStart) {
    discard;
  }

  // Evaluate plume envelope at midpoint along visible ray segment
  float tMid = 0.5 * (tStart + min(tFar, tScene));
  vec3 p = ro + rd * tMid;
  float h = clamp((p.y - 0.18) / 2.45, 0.0, 1.0);
  float coneR = mix(0.46, 0.34, h);
  float radial = length(p.xz) / coneR;
  float mask = (1.0 - smoothstep(0.55, 1.05, radial))
             * smoothstep(0.0, 0.14, h)
             * (1.0 - smoothstep(0.68, 1.0, h));
  if (mask <= 0.02) discard;

  vec3 q = vec3(p.x * 3.4, (p.y - uTime * 1.95) * 3.1, p.z * 3.4);
  float nx = noise3(q) - 0.5;
  float ny = noise3(q + vec3(19.7, 7.3, 11.1)) - 0.5;
  // Quantize displacement strictly to integer low-res pixels for crisp pixel-art heat shimmer!
  vec2 offsetPx = floor(vec2(nx * 2.6, ny * 1.4) * mask * uStrength * 2.4 + 0.5);
  if (dot(offsetPx, offsetPx) < 0.5) discard;

  vec2 refractedUv = clamp(screenUv + offsetPx / uLowResSize, vec2(0.5) / uLowResSize, 1.0 - vec2(0.5) / uLowResSize);

  // Guard refracted sample depth as well so foreground objects aren't pulled into the background
  float sampleDepth = texture(uSceneDepth, refractedUv).r;
  if (sampleDepth < 0.99999) {
    vec4 swH = uInvViewProj * vec4(refractedUv * 2.0 - 1.0, sampleDepth * 2.0 - 1.0, 1.0);
    float tSample = dot(swH.xyz / swH.w - worldOrigin, worldDir);
    if (tSample < tStart + 0.02) discard;
  }

  fragColor = vec4(texture(uSceneColor, refractedUv).rgb, 1.0);
}
