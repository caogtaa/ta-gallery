#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uPrevState; // R = h(t), G = h(t - dt), B = obstacleMask, A = foamWake
uniform vec2 uTexelSize;      // 1.0 / 256.0
uniform float uBasinSize;     // 34.0 m
uniform float uWaveSpeedSq;   // CFL factor c^2 * (dt/dx)^2, strictly clamped <= 0.42 (< 0.5 stability bound!)
uniform float uDamping;       // Per-step energy retention, e.g. 0.986
uniform vec4 uBuoy0;          // (worldX, worldZ, speed, radius)
uniform vec4 uBuoy1;          // (worldX, worldZ, speed, radius)
uniform vec3 uRainDrop;       // (uvX, uvY, impulseStrength) — strength == 0 when no drop this step

out vec4 fragColor;

// Shared cove shoreline & 4 stone pillar solid boundaries for physical Neumann wave reflection
float evalObstacleMask(vec2 uv) {
  vec2 xz = (uv - 0.5) * uBasinSize;
  float shoreRamp = (-xz.y - 7.8) * 0.19 + (-xz.x - 8.5) * 0.055;
  float rCove = length(vec2(xz.x * 0.68, (xz.y + 2.8) * 0.82));
  float rimRise = max(0.0, (rCove - 12.2) * 0.28);
  float barDist = length(xz + vec2(3.2, -1.4));
  float sandbar = exp(-(barDist * barDist) / 26.0) * 0.85;
  float bedY = -2.05 + shoreRamp + rimRise * (xz.y < 1.5 ? 1.0 : 0.18) + sandbar;

  if (bedY > 0.04) return 1.0;

  // 4 Stone Pillars protruding through water
  if (length(xz - vec2(-5.4, -1.8)) < 1.12) return 1.0;
  if (length(xz - vec2( 4.8, -2.4)) < 1.22) return 1.0;
  if (length(xz - vec2(-1.2,  3.6)) < 0.92) return 1.0;
  if (length(xz - vec2( 6.2,  3.4)) < 0.98) return 1.0;

  return 0.0;
}

void main() {
  float obsC = evalObstacleMask(vUv);
  if (obsC > 0.5) {
    fragColor = vec4(0.0, 0.0, 1.0, 0.0);
    return;
  }

  vec4 stC = texture(uPrevState, vUv);
  float hCurr = stC.r;
  float hPrev = stC.g;
  float wake  = stC.a;

  // Sample 4 cardinal neighbors aligned strictly to texel centers [0.5*texel, 1 - 0.5*texel] with Neumann reflection
  vec2 halfTexel = uTexelSize * 0.5;
  vec2 uvL = clamp(vUv - vec2(uTexelSize.x, 0.0), halfTexel, 1.0 - halfTexel);
  vec2 uvR = clamp(vUv + vec2(uTexelSize.x, 0.0), halfTexel, 1.0 - halfTexel);
  vec2 uvD = clamp(vUv - vec2(0.0, uTexelSize.y), halfTexel, 1.0 - halfTexel);
  vec2 uvU = clamp(vUv + vec2(0.0, uTexelSize.y), halfTexel, 1.0 - halfTexel);

  float hL = evalObstacleMask(uvL) > 0.5 ? hCurr : texture(uPrevState, uvL).r;
  float hR = evalObstacleMask(uvR) > 0.5 ? hCurr : texture(uPrevState, uvR).r;
  float hD = evalObstacleMask(uvD) > 0.5 ? hCurr : texture(uPrevState, uvD).r;
  float hU = evalObstacleMask(uvU) > 0.5 ? hCurr : texture(uPrevState, uvU).r;

  // 2D Wave Equation explicit finite-difference step:
  //   h(t+dt) = (2*h(t) - h(t-dt) + c2 * Laplacian(h)) * damping
  float c2 = clamp(uWaveSpeedSq, 0.05, 0.42);
  float laplacian = (hL + hR + hD + hU) - 4.0 * hCurr;
  float hNext = (2.0 * hCurr - hPrev + c2 * laplacian) * uDamping;

  // Sponge damping ring near open-ocean basin borders to absorb outgoing waves cleanly
  vec2 edgeDist = min(vUv, 1.0 - vUv);
  float borderSponge = smoothstep(0.0, 0.065, min(edgeDist.x, edgeDist.y));
  hNext *= mix(0.86, 1.0, borderSponge);

  // Inject smooth Gaussian impulses proportional to buoy velocity (zero when stationary!)
  vec2 worldXZ = (vUv - 0.5) * uBasinSize;
  float d0 = length(worldXZ - uBuoy0.xy);
  float imp0 = exp(-(d0 * d0) / max(0.08, uBuoy0.w * uBuoy0.w * 0.72)) * clamp(uBuoy0.z * 0.14, 0.0, 0.36);

  float d1 = length(worldXZ - uBuoy1.xy);
  float imp1 = exp(-(d1 * d1) / max(0.08, uBuoy1.w * uBuoy1.w * 0.72)) * clamp(uBuoy1.z * 0.14, 0.0, 0.36);

  // Periodic raindrop impulse (negative dip creates crisp expanding ring)
  float rainImp = 0.0;
  if (uRainDrop.z > 0.001) {
    float dr = length(vUv - uRainDrop.xy);
    rainImp = -exp(-(dr * dr) / 0.00018) * uRainDrop.z;
  }

  hNext = clamp(hNext - imp0 - imp1 + rainImp, -1.45, 1.45);

  // Persistent foaming wake trail behind moving buoys & energetic ripple crests
  float nextWake = max(wake * 0.972, clamp((imp0 + imp1) * 4.5 + abs(laplacian) * 0.45, 0.0, 1.0));
  nextWake *= borderSponge;

  fragColor = vec4(hNext, hCurr, 0.0, nextWake);
}
