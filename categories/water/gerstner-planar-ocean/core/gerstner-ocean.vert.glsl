#version 300 es
precision highp float;

in vec3 position;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uSteepness;
uniform float uWaveScale;

out vec3 vWorldPos;
out vec3 vWaveNormal;
out float vWaveHeight;
out float vCrestFold;
out float vViewDepth;
out vec2 vUv;

// Analytical seabed depth estimate used purely to damp Gerstner wave height smoothly at the shallow beach edge
float estimateShoreDamp(vec2 xz) {
  float shoreRamp = (-xz.y - 7.8) * 0.19 + (-xz.x - 8.5) * 0.055;
  float rCove = length(vec2(xz.x * 0.68, (xz.y + 2.8) * 0.82));
  float rimRise = max(0.0, (rCove - 12.2) * 0.28);
  float barDist = length(xz + vec2(3.2, -1.4));
  float sandbar = exp(-(barDist * barDist) / 26.0) * 0.85;
  float bedY = -2.05 + shoreRamp + rimRise * (xz.y < 1.5 ? 1.0 : 0.18) + sandbar;
  return smoothstep(0.08, 1.55, max(0.0, -bedY));
}

// Single Gerstner trochoidal wave accumulating 3D displacement + analytical Tangent/Binormal derivatives
// Combined steepness is globally normalized so sum(q_i * ampScale) <= 0.82 -> strictly loop-free at all params!
void evalGerstnerWave(
  vec4 wave, // (dirX, dirZ, baseSteepness, wavelength)
  vec2 posXZ,
  float effSteepScale,
  inout vec3 disp,
  inout vec3 tangent,
  inout vec3 binormal,
  inout float crestAccum
) {
  vec2 d = normalize(wave.xy);
  float lambda = wave.w;
  float k = 6.2831853 / lambda;
  float c = sqrt(9.8 / k);
  float q = wave.z * effSteepScale;
  float a = q / k;
  float f = k * (dot(d, posXZ) - c * uTime);

  float cosF = cos(f);
  float sinF = sin(f);

  disp.x += d.x * (a * cosF);
  disp.y += a * sinF;
  disp.z += d.y * (a * cosF);

  tangent += vec3(-d.x * d.x * q * sinF, d.x * q * cosF, -d.x * d.y * q * sinF);
  binormal += vec3(-d.x * d.y * q * sinF, d.y * q * cosF, -d.y * d.y * q * sinF);
  crestAccum += q * max(0.0, sinF);
}

void main() {
  vec4 baseWp = modelMatrix * vec4(position, 1.0);
  float shoreDamp = estimateShoreDamp(baseWp.xz);
  float ampScale = uWaveScale * mix(0.18, 1.0, shoreDamp);
  // Global steepness guard: base sum = 0.78, hard cap total <= 0.82 so crests NEVER self-intersect!
  float effSteepScale = min(uSteepness * ampScale, 0.82 / 0.78);

  vec3 disp = vec3(0.0);
  vec3 tangent = vec3(1.0, 0.0, 0.0);
  vec3 binormal = vec3(0.0, 0.0, 1.0);
  float crest = 0.0;

  // 6 multi-directional ocean swells (base steepness sum = 0.78)
  evalGerstnerWave(vec4( 0.86,  0.51, 0.18, 11.5), baseWp.xz, effSteepScale, disp, tangent, binormal, crest);
  evalGerstnerWave(vec4( 0.34,  0.94, 0.15,  7.8), baseWp.xz, effSteepScale, disp, tangent, binormal, crest);
  evalGerstnerWave(vec4(-0.62,  0.78, 0.13,  5.6), baseWp.xz, effSteepScale, disp, tangent, binormal, crest);
  evalGerstnerWave(vec4( 0.95, -0.31, 0.12,  4.1), baseWp.xz, effSteepScale, disp, tangent, binormal, crest);
  evalGerstnerWave(vec4(-0.44, -0.90, 0.10,  2.9), baseWp.xz, effSteepScale, disp, tangent, binormal, crest);
  evalGerstnerWave(vec4( 0.21, -0.98, 0.10,  2.1), baseWp.xz, effSteepScale, disp, tangent, binormal, crest);

  vec3 worldPos = baseWp.xyz + disp;
  // Cross(binormal, tangent) yields +Y up when flat (0,0,1) x (1,0,0) = (0,+1,0)
  vec3 waveNormal = normalize(cross(binormal, tangent));

  vec4 viewPos = viewMatrix * vec4(worldPos, 1.0);
  vWorldPos = worldPos;
  vWaveNormal = waveNormal;
  vWaveHeight = disp.y;
  vCrestFold = crest;
  vViewDepth = -viewPos.z;
  vUv = uv;

  gl_Position = projectionMatrix * viewPos;
}
