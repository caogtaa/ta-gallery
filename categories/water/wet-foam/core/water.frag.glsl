#version 300 es
precision highp float;
precision highp int;

// Deep-teal ocean surface shader compositing:
// - Dynamic wake & capillary micro-normals + Schlick Fresnel sky reflection + GGX sun glints
// - Subsurface cyan underwater bubble scatter (Weta Sec. 5 / Video 1)
// - Compressible Eulerian RT wet foam (Video 2 left panel) + Hybrid under-glow
// - Diagnostic overlays: Surface Divergence (div u_surface), 3-Band Energy (L0/L1/L2), Lifecycle

in vec2 vUv;
in vec3 vWorldPos;
in float vWaveH;

out vec4 fragColor;

uniform sampler2D uFoam;     // R = RT surface foam, G = RT underwater bubbles, B = age, A = wave height
uniform sampler2D uSurfVel;  // RG = u_surface, B = div(u_surface), A = phi_total
uniform sampler2D uEnergy;   // R = L0, G = L1, B = L2
uniform sampler2D uPartDens; // R = splatted particle density

uniform vec2 uTexel;
uniform float uWorldSize;
uniform vec3 uCamPos;
uniform vec3 uLightDir;
uniform float uTime;
uniform int uView; // 0 = hybrid, 1 = particles-only, 2 = RT-only, 3 = divergence, 4 = 3-band energy, 5 = layers

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

vec3 linearToSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  vec4 foamData = texture(uFoam, vUv);
  vec4 surfData = texture(uSurfVel, vUv);
  vec4 energyData = texture(uEnergy, vUv);

  // Diagnostic view 3: Surface Divergence (red = upwelling / opening holes, blue/cyan = downwelling / converging ridges)
  if (uView == 3) {
    float div = surfData.z * 0.42;
    vec3 base = vec3(0.025, 0.045, 0.075);
    vec3 upCol = vec3(0.95, 0.16, 0.24) * smoothstep(0.02, 1.1, div);
    vec3 downCol = vec3(0.10, 0.65, 1.00) * smoothstep(0.02, 1.1, -div);
    float ridge = smoothstep(0.25, 0.95, foamData.r) * 0.35;
    vec3 col = base + upCol + downCol + vec3(ridge);
    fragColor = vec4(linearToSrgb(col), 1.0);
    return;
  }

  // Diagnostic view 4: 3-Band Independent Turbulence Energy (R = L0 0.45s, G = L1 1.25s, B = L2 3.1s)
  if (uView == 4) {
    vec3 col = vec3(0.015, 0.03, 0.05) + clamp(energyData.rgb, 0.0, 1.2) * vec3(1.0, 0.85, 1.05);
    fragColor = vec4(linearToSrgb(col), 1.0);
    return;
  }

  // Compute dynamic water surface normal from simulated wave height + animated capillary ripples
  float hL = texture(uFoam, vUv - vec2(uTexel.x, 0.0)).a;
  float hR = texture(uFoam, vUv + vec2(uTexel.x, 0.0)).a;
  float hB = texture(uFoam, vUv - vec2(0.0, uTexel.y)).a;
  float hT = texture(uFoam, vUv + vec2(0.0, uTexel.y)).a;
  float dx = uWorldSize * uTexel.x;

  vec2 p1 = vWorldPos.xz * 1.45 + vec2(uTime * 0.38, -uTime * 0.26);
  vec2 p2 = vWorldPos.xz * 3.10 + vec2(-uTime * 0.52, uTime * 0.44);
  float capX = (vnoise(p1 + vec2(0.15, 0.0)) - vnoise(p1 - vec2(0.15, 0.0))) * 0.055
             + (vnoise(p2 + vec2(0.15, 0.0)) - vnoise(p2 - vec2(0.15, 0.0))) * 0.032;
  float capZ = (vnoise(p1 + vec2(0.0, 0.15)) - vnoise(p1 - vec2(0.0, 0.15))) * 0.055
             + (vnoise(p2 + vec2(0.0, 0.15)) - vnoise(p2 - vec2(0.0, 0.15))) * 0.032;

  vec3 N = normalize(vec3(-(hR - hL) / (2.0 * dx) * 1.4 + capX, 1.0, -(hT - hB) / (2.0 * dx) * 1.4 + capZ));
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(L + V);

  // Rich deep-teal ocean base matching OrbitFoam / Boat Fluid Foam reference palette
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - ndotv, 5.0);
  vec3 deepWater = vec3(0.004, 0.052, 0.088);
  vec3 shallowTeal = vec3(0.010, 0.118, 0.165);
  vec3 skyCol = vec3(0.24, 0.38, 0.52);
  vec3 waterCol = mix(deepWater, shallowTeal, 0.36 + 0.32 * clamp(N.x * 2.0 + N.z * 2.0 + 0.5, 0.0, 1.0));
  waterCol = mix(waterCol, skyCol, fresnel * 0.42);

  // Crisp GGX-like sun sparkle on water ripples (controlled glare so white foam webs pop cleanly)
  float ndoth = max(dot(N, H), 0.0);
  float spec = pow(ndoth, 220.0) * 0.95 + pow(ndoth, 36.0) * 0.042;
  vec3 sunCol = vec3(1.0, 0.95, 0.86);

  // Subsurface cyan-turquoise underwater bubble scatter (Weta Sec. 5 / Video 1 Bubble Tint)
  float bubbles = foamData.g;
  float bubbleMask = smoothstep(0.02, 1.15, bubbles);
  vec3 bubbleTint = vec3(0.14, 0.48, 0.56) * bubbleMask * (uView == 2 ? 0.55 : 0.42);

  // Eulerian RT surface wet foam (full intensity in RT view, soft lacy backing in Hybrid view)
  float rtFoam = foamData.r;
  float microTex = 0.78 + 0.22 * vnoise(vWorldPos.xz * 7.5 + surfData.xy * 0.2);
  float rtCoverage = 0.0;
  if (uView == 2) {
    // Pure 2D RT Continuous Foam mode (exact Video 2 left panel!)
    rtCoverage = smoothstep(0.07, 0.88, rtFoam * microTex);
  } else if (uView == 0) {
    // Hybrid mode: subtle lacy continuous backing under crisp 65K GPU particles
    rtCoverage = smoothstep(0.12, 1.15, rtFoam * microTex) * 0.46;
  }

  float sunDiff = 0.62 + 0.38 * clamp(dot(N, L), 0.0, 1.0);
  vec3 foamColor = vec3(0.92, 0.96, 0.98) * sunDiff;

  vec3 col = waterCol + bubbleTint + sunCol * spec * (1.0 - rtCoverage * 0.85);
  col = mix(col, foamColor, clamp(rtCoverage, 0.0, 0.96));

  // Subtle basin border frame so simulation domain boundaries read cleanly
  float border = smoothstep(0.012, 0.0, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
  col = mix(col, vec3(0.006, 0.04, 0.07), border * 0.75);

  fragColor = vec4(linearToSrgb(col), 1.0);
}
