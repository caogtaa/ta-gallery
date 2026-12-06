#version 300 es
precision highp float;
precision highp int;

in vec3 position;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uWaveAmp;
uniform float uWaterLevel;

out vec3 vWorldPos;
out vec3 vWaveNormal;
out float vViewDepth;

// Analytical multi-wave height + exact gradient (matched 1:1 with underwater-post.frag.glsl waterline meniscus!)
void evalWaterWave(vec2 xz, float t, float amp, out float h, out vec2 grad) {
  h = 0.0;
  grad = vec2(0.0);

  // (dirX, dirZ, k, speed, weight)
  const vec4 w0 = vec4( 0.88,  0.47, 0.42, 1.35);
  const vec4 w1 = vec4(-0.54,  0.84, 0.68, 1.72);
  const vec4 w2 = vec4( 0.31, -0.95, 1.08, 2.15);
  const vec4 w3 = vec4(-0.92, -0.39, 1.65, 2.68);

  float a0 = 0.22 * amp;
  float p0 = dot(w0.xy, xz) * w0.z - t * w0.w;
  h += sin(p0) * a0;
  grad += w0.xy * (cos(p0) * a0 * w0.z);

  float a1 = 0.14 * amp;
  float p1 = dot(w1.xy, xz) * w1.z - t * w1.w;
  h += sin(p1) * a1;
  grad += w1.xy * (cos(p1) * a1 * w1.z);

  float a2 = 0.075 * amp;
  float p2 = dot(w2.xy, xz) * w2.z - t * w2.w;
  h += sin(p2) * a2;
  grad += w2.xy * (cos(p2) * a2 * w2.z);

  float a3 = 0.038 * amp;
  float p3 = dot(w3.xy, xz) * w3.z - t * w3.w;
  h += sin(p3) * a3;
  grad += w3.xy * (cos(p3) * a3 * w3.z);
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float h;
  vec2 grad;
  evalWaterWave(wp.xz, uTime, uWaveAmp, h, grad);
  wp.y += h + uWaterLevel;

  vWorldPos = wp.xyz;
  vWaveNormal = normalize(vec3(-grad.x, 1.0, -grad.y));

  vec4 viewPos = viewMatrix * wp;
  vViewDepth = -viewPos.z;
  gl_Position = projectionMatrix * viewPos;
}
