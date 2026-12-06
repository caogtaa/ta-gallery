#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vWorldNormal;

uniform vec3 uLightDir;
uniform float uTime;
uniform float uWindStrength;
uniform int uQuantizeWind;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 43.21);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

// Shared t3ssel8r 4-band discrete sunlit meadow toon palette (used IDENTICALLY by terrain & grass!)
vec3 evalPixelMeadowPalette(float ndotl, float patchMix, float windWave, float pathMask) {
  // Subtle sunlit grass highlight wave sweeping across the hills
  float lit = clamp(ndotl * 0.88 + 0.14 + windWave * 0.16 * (1.0 - pathMask), 0.0, 1.0);

  // Quantize into 4 crisp retro pixel-art lighting bands
  float band = floor(lit * 4.0) / 3.0;

  // Cool teal-green shadow -> deep meadow -> sunlit emerald -> warm chartreuse highlight
  vec3 cShadow = mix(vec3(0.08, 0.21, 0.22), vec3(0.10, 0.25, 0.20), patchMix);
  vec3 cMid    = mix(vec3(0.16, 0.38, 0.23), vec3(0.21, 0.44, 0.21), patchMix);
  vec3 cLit    = mix(vec3(0.32, 0.58, 0.24), vec3(0.42, 0.65, 0.23), patchMix);
  vec3 cHigh   = mix(vec3(0.58, 0.78, 0.30), vec3(0.70, 0.84, 0.34), patchMix);

  vec3 grassCol;
  if (band < 0.25)      grassCol = cShadow;
  else if (band < 0.58) grassCol = cMid;
  else if (band < 0.88) grassCol = cLit;
  else                  grassCol = cHigh;

  // Warm sandy dirt path with matching 3-band toon quantization
  vec3 pathShadow = vec3(0.30, 0.23, 0.17);
  vec3 pathMid    = vec3(0.52, 0.41, 0.29);
  vec3 pathLit    = vec3(0.72, 0.60, 0.44);
  vec3 pathCol = (band < 0.35) ? pathShadow : (band < 0.72 ? pathMid : pathLit);

  return mix(grassCol, pathCol, step(0.48, pathMask));
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  float ndotl = max(dot(N, L), 0.0);

  // Match shared foliage-meadow dirt path curve exactly
  float pathCenter = sin(vWorldPos.z * 0.14 + 0.3) * 3.4 - 0.8;
  float wobble = (vnoise(vWorldPos.xz * 0.35) - 0.5) * 0.7;
  float pathMask = 1.0 - smoothstep(0.85, 2.25, abs(vWorldPos.x - pathCenter) + wobble);

  // World-space quantized micro-patch variation (locked to world texels -> zero crawl!)
  vec2 snapXZ = floor(vWorldPos.xz * 2.5) / 2.5;
  float patchMix = vnoise(snapXZ * 0.16);

  // Rolling wind gust wave (quantized time when stop-motion pixel wind is enabled)
  float tWind = (uQuantizeWind == 1) ? floor(uTime * 8.0) / 8.0 : uTime;
  float windWave = smoothstep(0.52, 0.86, vnoise(vWorldPos.xz * 0.11 + vec2(-tWind * 0.55, -tWind * 0.28))) * uWindStrength;

  vec3 col = evalPixelMeadowPalette(ndotl, patchMix, windWave, pathMask);
  fragColor = vec4(col, 1.0);
}
