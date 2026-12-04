#version 300 es
precision highp float;

in vec3 vRayDir;

uniform sampler2D uSkyViewLut;
uniform sampler2D uTransmittanceLut;
uniform vec3 uSunDir;

out vec4 fragColor;

const float PI = 3.14159265359;
const float R_EARTH = 6360.0;
const float R_ATMO  = 6460.0;

vec2 skyDirToLutUv(vec3 dir) {
  // Guard atan(0, 0) pole NaN at exact zenith / nadir
  float lon = (abs(dir.x) + abs(dir.z) > 1e-5) ? atan(dir.x, dir.z) : 0.0;
  float u = fract(lon / (2.0 * PI));
  float lat = asin(clamp(dir.y, -1.0, 1.0));
  // Exact inverse of Hillaire non-linear horizon-dense latitude parameterization
  float normLat = abs(lat) / (PI * 0.5);
  float v = 0.5 + 0.5 * sign(lat) * sqrt(max(normLat, 0.0));
  return vec2(u, clamp(v, 0.5 / 108.0, 1.0 - 0.5 / 108.0));
}

vec3 sampleTransmittance(float r, float cosZenith) {
  float H = sqrt((R_ATMO - R_EARTH) * (R_ATMO + R_EARTH));
  float rho = sqrt(max((r - R_EARTH) * (r + R_EARTH), 0.0));
  float disc = r * r * (cosZenith * cosZenith - 1.0) + R_ATMO * R_ATMO;
  float d = max(0.0, -r * cosZenith + sqrt(max(disc, 0.0)));
  float dMin = R_ATMO - r;
  float dMax = rho + H;
  float u = clamp((d - dMin) / max(dMax - dMin, 1e-5), 0.5 / 256.0, 1.0 - 0.5 / 256.0);
  float v = clamp(rho / H, 0.5 / 64.0, 1.0 - 0.5 / 64.0);
  return textureLod(uTransmittanceLut, vec2(u, v), 0.0).rgb;
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

vec3 acesLite(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// Pass 4: Full-Res O(1) Sky-View LUT Sampling + Analytical Sun Disk & Twilight Stars
// Uses explicit textureLod(..., 0.0) to eliminate longitude wrap-seam derivative spikes!
void main() {
  vec3 rd = normalize(vRayDir);
  vec3 sunDir = normalize(uSunDir);

  vec3 sky = textureLod(uSkyViewLut, skyDirToLutUv(rd), 0.0).rgb;

  // Composite sharp artistic sun disk (~1.6 deg; physical solar disk = 0.53 deg) separately from low-res LUT
  float cosTheta = dot(rd, sunDir);
  if (rd.y > -0.02) {
    vec3 viewT = sampleTransmittance(R_EARTH + 0.8, rd.y);
    float sunCosHalfAngle = cos(0.0145);
    float disk = smoothstep(sunCosHalfAngle - 0.0004, sunCosHalfAngle + 0.00015, cosTheta);
    float horizonClip = smoothstep(-0.015, 0.005, rd.y);
    sky += viewT * disk * horizonClip * 58.0;

    float nightT = 1.0 - smoothstep(-0.12, 0.04, sunDir.y);
    if (nightT > 0.01 && rd.y > 0.02) {
      vec3 cell = floor(rd * 260.0);
      float rnd = hash31(cell);
      float star = smoothstep(0.9965, 0.9998, rnd);
      sky += vec3(0.78, 0.88, 1.0) * star * viewT * nightT * 1.4;
    }
  }

  // ACES tonemap + sRGB encode for WebGL2 default framebuffer (OMIT in Unity URP Linear HDR pipeline!)
  vec3 mapped = acesLite(sky);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
