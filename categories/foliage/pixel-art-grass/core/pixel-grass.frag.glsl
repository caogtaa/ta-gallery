#version 300 es
precision highp float;
precision highp int;

in vec2 vSpriteUv;
in vec3 vTerrainNormal;
in vec3 vWorldRoot;
in float vVariant;
in float vHeightT;
in float vWindGust;

uniform sampler2D uSpriteAtlas;
uniform vec3 uLightDir;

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

void main() {
  // Sample crisp nearest-neighbor 8x8 pixel-art grass/flower clump sprite
  // R: blade tip shade mask (0=root, 0.5=mid, 1.0=tip highlight), G: flower petal mask, A: cutout
  vec4 spr = texture(uSpriteAtlas, vSpriteUv);
  if (spr.a < 0.5) discard;

  // Evaluate EXACT same 4-band discrete toon ramp using the STATIC underlying terrain normal!
  // (t3ssel8r V2 secret: grass blends seamlessly into terrain with ZERO frame-to-frame lighting pop!)
  vec3 N = normalize(vTerrainNormal);
  vec3 L = normalize(uLightDir);
  float ndotl = max(dot(N, L), 0.0);

  vec2 snapXZ = floor(vWorldRoot.xz * 2.5) / 2.5;
  float patchMix = vnoise(snapXZ * 0.16);

  // Subtle tip elevation & wind gust lifts blade tips by 1 discrete palette step
  float lit = clamp(ndotl * 0.88 + 0.14 + (spr.r - 0.35) * 0.24 + vWindGust * 0.22, 0.0, 1.0);
  float band = floor(lit * 4.0) / 3.0;

  vec3 cShadow = mix(vec3(0.08, 0.21, 0.22), vec3(0.10, 0.25, 0.20), patchMix);
  vec3 cMid    = mix(vec3(0.16, 0.38, 0.23), vec3(0.21, 0.44, 0.21), patchMix);
  vec3 cLit    = mix(vec3(0.32, 0.58, 0.24), vec3(0.42, 0.65, 0.23), patchMix);
  vec3 cHigh   = mix(vec3(0.58, 0.78, 0.30), vec3(0.70, 0.84, 0.34), patchMix);

  vec3 col;
  if (band < 0.25)      col = cShadow;
  else if (band < 0.58) col = cMid;
  else if (band < 0.88) col = cLit;
  else                  col = cHigh;

  // Variant 3 carries small pastel pixel wildflowers (buttercup yellow / daisy cream / lavender)
  if (spr.g > 0.5) {
    float fh = hash21(vWorldRoot.xz * 7.3);
    vec3 flowerCol = (fh < 0.42)
      ? vec3(0.98, 0.85, 0.32)
      : (fh < 0.78 ? vec3(0.97, 0.96, 0.90) : vec3(0.86, 0.62, 0.94));
    col = flowerCol * (0.68 + 0.32 * step(0.35, band));
  }

  fragColor = vec4(col, 1.0);
}
