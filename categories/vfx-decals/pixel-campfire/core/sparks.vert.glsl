#version 300 es
precision highp float;

// Screen-pixel-snapped rising campfire sparks (exact port of Wayoung7/3D-Pixel-Campfire sparks.gdshader).

in vec2 aCorner;        // [0, 1] x [0, 1] quad corner UV
in vec4 aInstanceSeed;  // (phaseOffset, periodRand, seedRand, unused)

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec2 uLowResSize;

uniform float uSparkTime;
uniform float uSparkAmount;
uniform float uFlare;

uniform float uLife;
uniform float uRise;
uniform float uSpread;
uniform vec3 uColorHot;
uniform vec3 uColorWarm;
uniform vec3 uColorCool;
uniform vec3 uColorDying;

flat out vec3 vSparkColor;
out float vSparkDepth;

const float TAU = 6.28318530718;

float spark_hash(float n) {
  return fract(sin(n * 127.1) * 43758.5453);
}

void main() {
  vec4 c = aInstanceSeed;
  float period = uLife * (0.6 + 0.8 * c.g);
  float cycle = uSparkTime / period + c.r;
  float k = floor(cycle);
  float t = fract(cycle);
  float s = spark_hash(c.b * 91.7 + k * 7.31);
  bool flies = spark_hash(s * 3.1 + 2.0) < uSparkAmount * (1.0 + 0.6 * (uFlare - 0.5));
  float a = s * TAU;
  float r = uSpread * sqrt(spark_hash(s + 1.0));

  vec3 p = vec3(cos(a) * r, 0.95 + 0.35 * spark_hash(s + 2.0), sin(a) * r);
  p.y += uRise * (0.5 + spark_hash(s + 3.0)) * (1.0 - (1.0 - t) * (1.0 - t));
  p.xz += vec2(sin(t * 9.0 + s * 20.0), cos(t * 7.0 + s * 13.0)) * 0.08 * t;

  vec3 worldPos = (modelMatrix * vec4(p, 1.0)).xyz;

  bool blink = t > 0.75 && fract(uSparkTime * 5.0 + s * 5.0) < 0.4;
  float pixels = (flies && !blink) ? (t < 0.45 && spark_hash(s + 4.0) > 0.45 ? 2.0 : 1.0) : 0.0;

  vSparkColor = t < 0.25 ? uColorHot
              : t < 0.55 ? uColorWarm
              : t < 0.85 ? uColorCool
              : uColorDying;

  vec4 clip = projectionMatrix * (viewMatrix * vec4(worldPos, 1.0));
  vSparkDepth = (clip.z / clip.w) * 0.5 + 0.5;

  // Snap quad corners to exact integer pixel coordinates on the low-res pixel canvas!
  vec2 px = (clip.xy / clip.w * 0.5 + 0.5) * uLowResSize;
  vec2 corner = floor(px - pixels * 0.5 + 0.5) + aCorner * pixels;
  gl_Position = vec4((corner / uLowResSize * 2.0 - 1.0) * clip.w, clip.z, clip.w);
}
