precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vWaveNormal;
in vec2 vWakeUv;
in float vWaveCrest;

out vec4 fragColor;

uniform sampler2D uWakeTex;
uniform vec3 uCamPos;
uniform vec3 uMoonDir;
uniform vec2 uRes;
uniform vec2 uVpOrigin;
uniform float uTime;
uniform float uWakeGlow;
uniform float uAmbientBloom;
uniform float uChoppiness;
uniform int uViewMode; // 0: Full Bioluminescent Night Ocean, 1: Split Biolum vs White Foam, 2: Wake RT Channels, 3: Kelvin Angle & Shear, 4: Underwater Scatter Only
uniform vec2 uBoatPos;
uniform vec2 uBoatDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 2; i++) {
    v += a * noise2(p);
    p = rot * p * 2.12 + vec2(9.2, 4.7);
    a *= 0.45;
  }
  return v;
}

// High-frequency twinkling bioluminescent plankton specks (Noctiluca scintillans!)
float planktonSparkles(vec2 p, float t) {
  vec2 i = floor(p);
  vec2 f = fract(p) - 0.5;
  vec2 rnd = hash22(i);
  if (rnd.x < 0.42) return 0.0;
  vec2 c = (rnd - 0.5) * 0.72 + vec2(sin(t * 1.4 + rnd.y * 10.0), cos(t * 1.2 + rnd.x * 8.0)) * 0.09;
  float d = length(f - c);
  float twinkle = 0.45 + 0.55 * sin(t * 3.8 + rnd.x * 29.0);
  return smoothstep(0.19, 0.02, d) * twinkle;
}

// Analytical multi-octave capillary ripple normal perturbation (distance anti-aliased!)
vec3 evalCapillaryNormal(vec2 xz, float dist, float t, float chop) {
  float aa = 1.0 / (1.0 + dist * 0.045);
  vec2 p1 = xz * 1.35 + vec2(t * 0.42, -t * 0.35);
  vec2 p2 = xz * 2.85 + vec2(-t * 0.55, t * 0.48);
  float eps = 0.08;
  float h0 = noise2(p1) * 0.65 + noise2(p2) * 0.35;
  float hx = noise2(p1 + vec2(eps, 0.0)) * 0.65 + noise2(p2 + vec2(eps, 0.0)) * 0.35;
  float hz = noise2(p1 + vec2(0.0, eps)) * 0.65 + noise2(p2 + vec2(0.0, eps)) * 0.35;
  float s = 0.22 * chop * aa;
  return normalize(vec3((h0 - hx) * s / eps, 1.0, (h0 - hz) * s / eps));
}

void main() {
  vec2 screenUv = (gl_FragCoord.xy - uVpOrigin) / max(vec2(1.0), uRes);
  vec3 V = normalize(uCamPos - vWorldPos);
  float camDist = length(uCamPos - vWorldPos);
  float horizonFade = exp(-camDist * 0.015);

  vec2 inBoundsVec = step(vec2(0.005), vWakeUv) * step(vWakeUv, vec2(0.995));
  float inWake = inBoundsVec.x * inBoundsVec.y;
  vec4 wake = (inWake > 0.5) ? texture(uWakeTex, vWakeUv) : vec4(0.0);

  // Diagnostic View 2: Raw GPU RGBA16F Bioluminescent Wake Buffer Inspector
  if (uViewMode == 2) {
    vec3 col = vec3(0.01, 0.02, 0.06);
    col += vec3(0.0, 0.78, 1.0) * wake.r;  // R: Shear-excited luminescence
    col += vec3(0.95, 0.98, 1.0) * wake.g * 0.85; // G: Aerated hull foam
    col += vec3(0.35, 1.0, 0.75) * wake.b * 0.45; // B: Plankton sparkle density
    col += vec3(0.04, 0.24, 0.85) * wake.a * 0.60; // A: Diffused subsurface glow
    // Grid border showing simulation patch extent
    float border = (1.0 - step(0.015, min(min(vWakeUv.x, 1.0 - vWakeUv.x), min(vWakeUv.y, 1.0 - vWakeUv.y)))) * inWake;
    col = mix(col, vec3(0.35, 0.92, 1.0), border * 0.75);
    fragColor = vec4(col, 0.96);
    return;
  }

  // Diagnostic View 3: Kelvin 19.47° Wake Wedge & Shear Gradient Analysis
  if (uViewMode == 3) {
    vec2 fwd = normalize(uBoatDir);
    vec2 right = vec2(-fwd.y, fwd.x);
    vec2 rel = vWorldPos.xz - uBoatPos;
    float behind = max(0.0, 1.5 - dot(rel, fwd));
    float across = abs(dot(rel, right));
    // Theoretical Kelvin angle half-wedge = asin(1/3) = 19.4712° -> tan(19.4712°) = 0.35355
    float kelvinX = 0.45 + behind * 0.35355;
    float wedgeLine = smoothstep(0.22, 0.03, abs(across - kelvinX)) * step(0.1, behind) * exp(-behind * 0.06);
    float shearGrad = clamp(length(vec2(dFdx(wake.r), dFdy(wake.r))) * 35.0, 0.0, 1.0);
    vec3 col = vec3(0.015, 0.04, 0.12) + vec3(0.0, 0.65, 1.0) * wake.r * 0.85 + vec3(1.0, 0.42, 0.15) * shearGrad;
    col = mix(col, vec3(1.0, 0.92, 0.25), wedgeLine * 0.95);
    fragColor = vec4(col, 0.95);
    return;
  }

  // Combine Gerstner swell normal + capillary ripple micro-normal + wake surface disturbance
  vec3 capN = evalCapillaryNormal(vWorldPos.xz, camDist, uTime, uChoppiness);
  vec3 N = normalize(vec3(vWaveNormal.x + capN.x * 0.72, vWaveNormal.y * capN.y, vWaveNormal.z + capN.z * 0.72));

  // Schlick Fresnel (water IOR = 1.333 -> F0 = 0.02)
  float ndv = max(0.0, dot(N, V));
  float fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 4.4);

  // Night Sky & Moonlight Specular Column Reflection (crisp shimmering moonlight column on dark sapphire waves!)
  vec3 R = reflect(-V, N);
  vec3 skyRefl = mix(vec3(0.032, 0.068, 0.165), vec3(0.006, 0.018, 0.065), smoothstep(0.0, 0.50, max(0.0, R.y)));
  vec3 moonDir = normalize(uMoonDir);
  vec3 H = normalize(moonDir + V);
  float ndh = max(0.0, dot(N, H));
  // Crisp broken moonlight glitter + restrained narrow moon reflection column across dark ripples
  float moonTight = pow(ndh, 360.0) * 4.2;
  float moonBroad = pow(ndh, 68.0) * 0.42;
  vec3 moonSpec = vec3(0.72, 0.88, 1.15) * (moonTight + moonBroad) * (0.35 + 0.65 * horizonFade);

  // Rich Deep Midnight-Sapphire Ocean Body (matching final_step_472.png!)
  vec3 deepWater = mix(vec3(0.003, 0.014, 0.060), vec3(0.010, 0.044, 0.145), vWaveCrest * 0.55);

  // Ambient offshore natural dinoflagellate bloom ribbons ("蓝眼泪" natural glowing blue wave bands across bay!)
  float flowNoise = fbm2(vWorldPos.xz * 0.22 + vec2(uTime * 0.12, -uTime * 0.09));
  float lacyNoise = fbm2(vWorldPos.xz * 1.35 + vec2(flowNoise * 1.6 + uTime * 0.22, -uTime * 0.18));
  float ambientCrest = smoothstep(0.56, 0.88, flowNoise * 0.68 + vWaveCrest * 0.48) * smoothstep(0.32, 0.78, lacyNoise);
  float ambientStrength = ambientCrest * uAmbientBloom * exp(-camDist * 0.022);

  // Early-out cellular plankton sparkles (zero ALU wasted across dark non-glowing ocean pixels!)
  float sparkleWeight = wake.b * 0.95 + ambientStrength * 0.65;
  float sparkleField = 0.0;
  if (sparkleWeight > 0.035) {
    float sp1 = planktonSparkles(vWorldPos.xz * 2.4 + vec2(uTime * 0.12, -uTime * 0.08), uTime);
    float sp2 = planktonSparkles(vWorldPos.xz * 5.2 + vec2(-uTime * 0.16, uTime * 0.11) + 17.2, uTime * 1.3);
    sparkleField = sp1 * 0.85 + sp2 * 0.80;
  }

  // Saturated Bioluminescent Wake Spectrum: Vivid Royal Electric Blue -> Glowing Cyan Core -> Pinpoint Star-Glints!
  float lacyWeb    = 0.42 + 0.58 * lacyNoise;
  float wakeCore   = wake.r * lacyWeb * uWakeGlow;
  float wakeHalo   = wake.a * uWakeGlow;
  float wakeSparks = sparkleWeight * sparkleField * uWakeGlow;
  float hullFoam   = wake.g * (0.55 + 0.45 * lacyNoise);

  vec3 biolumColor =
    vec3(0.01, 0.22, 1.00) * (wakeHalo * 0.72 + ambientStrength * 0.95) +
    vec3(0.01, 0.68, 1.00) * (wakeCore * 0.92 + ambientStrength * 0.48) +
    vec3(0.52, 0.96, 1.00) * (wakeSparks * 1.45 + hullFoam * 0.58);

  // Split Mode (View 1): Left = Nocturnal Bioluminescent Glow, Right = Classical White Ocean Foam
  bool showWhiteFoam = (uViewMode == 1 && screenUv.x > 0.5);
  if (showWhiteFoam) {
    float whiteMask = clamp(wake.r * lacyWeb * 0.95 + hullFoam * 1.15 + wake.a * 0.30, 0.0, 1.0);
    biolumColor = mix(vec3(0.45, 0.58, 0.72), vec3(0.92, 0.96, 1.0), whiteMask) * whiteMask * 0.85;
  }

  // Combine Surface Reflection + Deep Water + Bioluminescence
  vec3 col;
  float alpha;
  if (uViewMode == 4) {
    col = deepWater * 0.75 + biolumColor * 0.95;
    alpha = clamp(0.42 + wakeCore * 0.32 + hullFoam * 0.32, 0.38, 0.90);
  } else {
    col = mix(deepWater, skyRefl, fresnel * 0.78) + moonSpec + biolumColor;
    float nearClear = smoothstep(5.5, 24.0, camDist);
    alpha = clamp(mix(0.62, 0.98, max(nearClear, fresnel * 0.86)) + wakeCore * 0.20 + hullFoam * 0.28, 0.58, 0.99);
  }

  // Atmospheric distance mist blending cleanly into bay horizon sky
  vec3 horizonFog = vec3(0.036, 0.068, 0.165);
  col = mix(horizonFog, col, clamp(exp(-max(0.0, camDist - 24.0) * 0.026), 0.0, 1.0));

  // Filmic ACES tonemap + sRGB encode
  col = max(col, vec3(0.0));
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));

  if (uViewMode == 1 && abs(screenUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) {
    col = vec3(0.55, 0.92, 1.0);
  }

  fragColor = vec4(col, alpha);
}
