#version 300 es
precision highp float;
precision highp int;

in vec3 position;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uWaveAmp;
uniform float uWaveSpeed;

out vec3 vWorldPos;
out vec3 vWaveNormal;
out float vWaveHeight;
out float vViewDepth;
out float vApproxShoreDepth;

// Approximate cove seabed height for zero-RT GameCube fallback mode
float approxCoveBed(vec2 xz) {
  float shoreRamp = (-xz.y - 7.8) * 0.19 + (-xz.x - 8.5) * 0.055;
  float rCove = length(vec2(xz.x * 0.68, (xz.y + 2.8) * 0.82));
  float rimRise = max(0.0, (rCove - 12.2) * 0.28);
  return clamp(-2.05 + shoreRamp + rimRise * (xz.y < 1.5 ? 1.0 : 0.18), -4.2, 2.2);
}

// Stylized Wind Waker compound sine-cosine ocean swells (chunky, playful cel wave rhythm!)
void evalStylizedWave(vec2 xz, float t, float amp, out float h, out vec2 grad) {
  float f1 = xz.x * 0.38 + t * 1.45;
  float g1 = xz.y * 0.34 - t * 1.15;
  float h1 = sin(f1) * cos(g1) * 0.28 * amp;
  vec2 gr1 = vec2(cos(f1) * cos(g1) * 0.38, -sin(f1) * sin(g1) * 0.34) * (0.28 * amp);

  float f2 = (xz.x * 0.62 - xz.y * 0.54) * 0.52 + t * 1.95;
  float h2 = sin(f2) * 0.13 * amp;
  vec2 gr2 = vec2(0.62, -0.54) * (cos(f2) * 0.52 * 0.13 * amp);

  float f3 = (xz.x * 0.25 + xz.y * 0.78) * 0.85 - t * 2.35;
  float h3 = cos(f3) * 0.06 * amp;
  vec2 gr3 = vec2(0.25, 0.78) * (-sin(f3) * 0.85 * 0.06 * amp);

  h = h1 + h2 + h3;
  grad = gr1 + gr2 + gr3;
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float t = uTime * uWaveSpeed;

  float h;
  vec2 grad;
  evalStylizedWave(wp.xz, t, uWaveAmp, h, grad);
  wp.y += h;

  vWorldPos = wp.xyz;
  vWaveNormal = normalize(vec3(-grad.x, 1.0, -grad.y));
  vWaveHeight = h;
  vApproxShoreDepth = max(0.0, wp.y - approxCoveBed(wp.xz));

  vec4 viewPos = viewMatrix * wp;
  vViewDepth = -viewPos.z;
  gl_Position = projectionMatrix * viewPos;
}
