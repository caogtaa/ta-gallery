#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec2 vSimUv;
in float vRippleHeight;
in float vApproxDepth;

uniform sampler2D uWaveField;
uniform sampler2D uNormalMap;
uniform sampler2D uFoamMap;
uniform vec2 uTexelSize;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uNormalStrength;
uniform int uDebugField; // 0 = Water Shading, 1 = PDE Heightfield & Obstacle Mask Diagnostic

out vec4 fragColor;

vec3 sampleSkyLinear(vec3 R, vec3 sunDir) {
  float h = clamp(R.y, 0.0, 1.0);
  vec3 horizon = vec3(0.54, 0.72, 0.88);
  vec3 zenith  = vec3(0.03, 0.12, 0.42);
  vec3 sky = mix(horizon, zenith, pow(h, 0.58));
  float sunAmt = max(dot(R, sunDir), 0.0);
  sky += vec3(1.0, 0.58, 0.24) * pow(sunAmt, 10.0) * 0.45;
  return sky;
}

void main() {
  vec4 stC = texture(uWaveField, vSimUv);
  float hC = stC.r;
  float obsC = stC.b;
  float wake = stC.a;

  if (uDebugField == 1) {
    // Diagnostic view: Cyan/White = positive ripple crest, Indigo/Blue = trough, Amber = solid obstacle boundary
    vec3 crestCol  = vec3(0.18, 0.94, 0.98) * clamp(hC * 2.8, 0.0, 1.0);
    vec3 troughCol = vec3(0.10, 0.24, 0.75) * clamp(-hC * 2.8, 0.0, 1.0);
    vec3 baseCol   = vec3(0.05, 0.08, 0.14) + crestCol + troughCol + vec3(0.95, 0.98, 1.0) * wake * 0.35;
    vec3 dbg = mix(baseCol, vec3(0.95, 0.55, 0.12), step(0.5, obsC));
    fragColor = vec4(dbg, 0.95);
    return;
  }

  // Central-difference finite gradient normal with Neumann solid-obstacle guard (eliminates pillar cliff halos!)
  vec4 sL = texture(uWaveField, vSimUv - vec2(uTexelSize.x, 0.0));
  vec4 sR = texture(uWaveField, vSimUv + vec2(uTexelSize.x, 0.0));
  vec4 sD = texture(uWaveField, vSimUv - vec2(0.0, uTexelSize.y));
  vec4 sU = texture(uWaveField, vSimUv + vec2(0.0, uTexelSize.y));

  float hL = sL.b > 0.5 ? hC : sL.r;
  float hR = sR.b > 0.5 ? hC : sR.r;
  float hD = sD.b > 0.5 ? hC : sD.r;
  float hU = sU.b > 0.5 ? hC : sU.r;

  float dhdx = (hR - hL) * uNormalStrength;
  float dhdz = (hU - hD) * uNormalStrength;
  vec3 pdeNormal = normalize(vec3(-dhdx, 1.0, -dhdz));

  // Blend subtle high-frequency capillary ripples on top of physical PDE wave slopes
  vec2 microUv = vWorldPos.xz * 0.22 + vec2(uTime * 0.024, -uTime * 0.018);
  vec3 microN = texture(uNormalMap, microUv).xyz * 2.0 - 1.0;
  vec3 N = normalize(pdeNormal + vec3(microN.x, 0.0, microN.y) * 0.14);

  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Schlick Fresnel (F0 = 0.02)
  float NoV = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);

  // Shallow-to-deep body tint + ripple-focused bright caustics convergence (-Laplacian > 0)
  float lap = (hL + hR + hD + hU) - 4.0 * hC;
  float causticFocus = clamp(-lap * 3.2, 0.0, 1.0);
  float depthFactor = 1.0 - exp(-vApproxDepth * 0.72);
  vec3 bodyCol = mix(vec3(0.025, 0.28, 0.30), vec3(0.005, 0.06, 0.14), depthFactor);
  bodyCol += vec3(0.14, 0.55, 0.58) * causticFocus * (1.0 - depthFactor * 0.55);

  vec3 envRefl = sampleSkyLinear(reflect(-V, N), L);

  // Crisp sun specular tracing every physical ripple ring
  vec3 H = normalize(L + V);
  float NoH = max(dot(N, H), 0.0);
  vec3 sunSpec = vec3(1.0, 0.90, 0.70) * (pow(NoH, 380.0) * 5.0 + pow(NoH, 46.0) * 0.25);

  // Wake trail & energetic ripple crest foam
  float foamNoise = texture(uFoamMap, vWorldPos.xz * 0.34 + vec2(uTime * 0.02, -uTime * 0.02)).g;
  float wakeFoam = smoothstep(0.24, 0.72, wake * 1.15 - foamNoise * 0.32);

  vec3 colorLinear = mix(bodyCol, envRefl, clamp(fresnel * 1.16, 0.04, 0.95)) + sunSpec;
  colorLinear = mix(colorLinear, vec3(0.86, 0.93, 0.97), wakeFoam * 0.85);

  // Encode linear -> sRGB for WebGL2 default framebuffer (OMIT in Unity URP Linear pipeline!)
  vec3 colorSrgb = pow(max(colorLinear, vec3(0.0)), vec3(1.0 / 2.2));
  float alpha = clamp(mix(0.56, 0.94, depthFactor) + fresnel * 0.34 + wakeFoam * 0.45, 0.0, 0.98);
  fragColor = vec4(colorSrgb, alpha);
}
