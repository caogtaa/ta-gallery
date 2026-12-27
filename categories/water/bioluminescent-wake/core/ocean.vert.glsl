precision highp float;
precision highp int;

in vec3 position;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uChoppiness;
uniform float uWorldSpan;
uniform vec2 uWorldCenter;

out vec3 vWorldPos;
out vec3 vWaveNormal;
out vec2 vWakeUv;
out float vWaveCrest;

// 4-wave animated Gerstner swell matching CPU yacht buoyancy function in demo.ts!
void evalGerstnerWave(vec2 xz, float t, float chop, out float height, out vec3 normal, out float crest) {
  float h = 0.0;
  float dhdx = 0.0;
  float dhdz = 0.0;
  float c = 0.0;

  // Wave 1: Primary gentle nocturnal bay swell
  {
    vec2 d = normalize(vec2(0.42, 0.91));
    float k = 0.42;
    float a = 0.11 * chop;
    float ph = dot(d, xz) * k - t * 1.15;
    float s = sin(ph);
    float cs = cos(ph);
    h += s * a;
    dhdx += cs * a * k * d.x;
    dhdz += cs * a * k * d.y;
    c += max(0.0, s) * 0.45;
  }
  // Wave 2: Cross-swell creating organic moonlight reflection diamonds
  {
    vec2 d = normalize(vec2(-0.74, 0.67));
    float k = 0.68;
    float a = 0.072 * chop;
    float ph = dot(d, xz) * k - t * 1.48 + 1.3;
    float s = sin(ph);
    float cs = cos(ph);
    h += s * a;
    dhdx += cs * a * k * d.x;
    dhdz += cs * a * k * d.y;
    c += max(0.0, s) * 0.35;
  }
  // Wave 3: Medium bay chop
  {
    vec2 d = normalize(vec2(0.86, -0.51));
    float k = 1.18;
    float a = 0.038 * chop;
    float ph = dot(d, xz) * k - t * 1.92 + 2.7;
    float s = sin(ph);
    float cs = cos(ph);
    h += s * a;
    dhdx += cs * a * k * d.x;
    dhdz += cs * a * k * d.y;
    c += max(0.0, s) * 0.25;
  }
  // Wave 4: Fine swell
  {
    vec2 d = normalize(vec2(-0.24, -0.97));
    float k = 1.85;
    float a = 0.022 * chop;
    float ph = dot(d, xz) * k - t * 2.35 + 4.1;
    float s = sin(ph);
    float cs = cos(ph);
    h += s * a;
    dhdx += cs * a * k * d.x;
    dhdz += cs * a * k * d.y;
  }

  height = h;
  normal = normalize(vec3(-dhdx, 1.0, -dhdz));
  crest = clamp(c, 0.0, 1.0);
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // Dampen displacement gracefully toward distant bay horizon so skyline stays crisp
  float distFade = 1.0 - smoothstep(18.0, 75.0, length(wp.xz));
  float h;
  vec3 n;
  float crest;
  evalGerstnerWave(wp.xz, uTime, uChoppiness * distFade, h, n, crest);

  wp.y += h;
  vWorldPos = wp.xyz;
  vWaveNormal = n;
  vWaveCrest = crest;
  vWakeUv = (wp.xz - uWorldCenter) / uWorldSpan + 0.5;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
