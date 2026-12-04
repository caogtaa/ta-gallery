#version 300 es
precision highp float;

in vec3 vRayDir;

uniform vec3 uSunDir;
uniform float uHorizonGlow;
uniform float uSunDiskSize;
uniform float uNightStars;
uniform float uTime;
uniform int uCloudBandHint;

out vec4 fragColor;

// Fast 3D hash for crisp procedural night starfield (zero texture fetches)
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

vec3 acesLite(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// Evaluate artistic 3-band procedural sky gradient (Zenith -> Horizon -> Nadir + Sun Glow + Stars)
// Zero LUTs, zero raymarching, zero texture fetches — mobile GLES2 60fps workhorse!
void main() {
  vec3 dir = normalize(vRayDir);
  vec3 sunDir = normalize(uSunDir);

  float sunY = sunDir.y;
  float dayT = smoothstep(-0.08, 0.28, sunY);
  float sNorm = (sunY - 0.05) / 0.14;
  float sunsetT = exp(-(sNorm * sNorm));
  float nightT = 1.0 - smoothstep(-0.14, 0.08, sunY);

  // Artistic linear RGB palette across Noon / Golden Hour / Twilight-Night
  vec3 zenithDay = vec3(0.055, 0.195, 0.54);
  vec3 zenithSunset = vec3(0.065, 0.105, 0.28);
  vec3 zenithNight = vec3(0.006, 0.011, 0.028);
  vec3 zenithCol = mix(zenithNight, zenithDay, dayT);
  zenithCol = mix(zenithCol, zenithSunset, sunsetT * 0.55);

  vec3 horizonDay = vec3(0.42, 0.64, 0.88);
  vec3 horizonSunset = vec3(0.95, 0.34, 0.12);
  vec3 horizonNight = vec3(0.022, 0.036, 0.072);
  vec3 horizonCol = mix(horizonNight, horizonDay, dayT);
  horizonCol = mix(horizonCol, horizonSunset, sunsetT * 0.85);

  vec3 nadirCol = mix(vec3(0.01, 0.014, 0.022), vec3(0.09, 0.11, 0.14), dayT);

  // Smooth elevation gradient with sharper horizon band
  float up = clamp(dir.y, 0.0, 1.0);
  float horizonCurve = pow(1.0 - up, 3.2);
  vec3 sky = mix(zenithCol, horizonCol, horizonCurve);

  // Directional warm sun-side horizon glow (stylized Mie proxy)
  float cosTheta = dot(dir, sunDir);
  float sunAzMask = pow(max(cosTheta * 0.5 + 0.5, 0.0), 4.0);
  vec3 sunGlowCol = mix(vec3(1.15, 0.42, 0.14), vec3(1.0, 0.84, 0.62), smoothstep(0.04, 0.38, sunY));
  float horizonBand = exp(-abs(dir.y) * 7.5);
  sky += sunGlowCol * sunAzMask * horizonBand * uHorizonGlow * (0.25 + 0.95 * sunsetT + 0.25 * dayT);

  // Soft Mie halo around sun + crisp artistic sun disk (occluded below horizon)
  float aboveHorizon = smoothstep(-0.02, 0.03, dir.y);
  float sunVis = smoothstep(-0.03, 0.02, sunY) * aboveHorizon;
  float halo = pow(max(cosTheta, 0.0), 18.0) * 0.45 + pow(max(cosTheta, 0.0), 160.0) * 1.4;
  float diskRadius = mix(0.008, 0.026, uSunDiskSize);
  float disk = smoothstep(cos(diskRadius * 1.45), cos(diskRadius * 0.85), cosTheta);
  vec3 sunDiskCol = mix(vec3(2.8, 0.72, 0.22), vec3(3.6, 3.2, 2.6), smoothstep(0.0, 0.25, sunY));
  sky += (sunGlowCol * halo * uHorizonGlow + sunDiskCol * disk * 2.4) * sunVis;

  // Optional stylized painted horizon cloud ribbon (0-texture analytical hint)
  if (uCloudBandHint == 1 && dir.y > 0.01) {
    float az = (abs(dir.x) + abs(dir.z) > 1e-5) ? atan(dir.x, -dir.z) : 0.0;
    float ribbon = sin(az * 5.0 + uTime * 0.06) * 0.5 + sin(az * 11.0 - uTime * 0.04) * 0.3;
    float bNorm = (dir.y - 0.14 - ribbon * 0.025) / 0.055;
    float band = exp(-(bNorm * bNorm));
    float puff = smoothstep(0.15, 0.85, 0.5 + 0.5 * sin(az * 14.0 + dir.y * 28.0 + uTime * 0.08));
    vec3 cloudTint = mix(vec3(0.06, 0.08, 0.13), mix(vec3(1.0, 0.58, 0.36), vec3(0.95, 0.96, 0.98), dayT), 0.2 + 0.8 * dayT);
    sky = mix(sky, cloudTint * (0.75 + 0.55 * sunAzMask), band * puff * 0.42);
  }

  // Procedural twilight / night stars (automatically emerge as sun dips below horizon)
  if (nightT > 0.01 && dir.y > 0.02 && uNightStars > 0.01) {
    vec3 starCell = floor(dir * 260.0);
    float rnd = hash31(starCell);
    float star = smoothstep(0.9965, 0.9998, rnd);
    float twinkle = 0.7 + 0.3 * sin(uTime * 2.6 + rnd * 62.0);
    sky += vec3(0.75, 0.86, 1.0) * star * twinkle * nightT * uNightStars * smoothstep(0.02, 0.22, dir.y) * 1.8;
  }

  // Smooth ground nadir blend below horizon
  sky = mix(nadirCol, sky, smoothstep(-0.08, 0.02, dir.y));

  // ACES tonemap + sRGB encode for WebGL2 default framebuffer (OMIT in Unity URP Linear HDR pipeline!)
  vec3 mapped = acesLite(sky);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
