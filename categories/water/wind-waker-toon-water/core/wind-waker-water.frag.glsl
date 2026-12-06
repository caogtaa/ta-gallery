#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vWaveNormal;
in float vWaveHeight;
in float vViewDepth;
in float vApproxShoreDepth;

uniform sampler2D uFoamWebTex;   // Seamless Wind Waker stylized cellular loop foam (R: primary web, G: secondary curls, B: noise)
uniform sampler2D uSceneDepth;   // Optional hardware depth for crisp shoreline & pillar contact foam rings
uniform vec4 uViewportRect;      // (x, y, width, height) in physical pixels
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform float uWaveSpeed;
uniform float uUvDistort;        // Sine-wave UV distortion strength (organic breathing foam loops)
uniform float uFoamCutoff;       // Hard cel foam threshold (lower = thicker stylized white loops)
uniform float uShoreFoamWidth;   // Depth threshold for crisp Wind Waker shoreline foam rings
uniform int uEnableDepthFoam;    // 1 = Modern hardware-depth shoreline/pillar rings, 0 = 0-RT GameCube classic mode
uniform int uDualLayerFoam;      // 1 = Authentic dual-layer (white foreground + darker cyan shadow web), 0 = single layer

out vec4 fragColor;

// Linearize WebGL2 [0..1] hardware depth (PORTING NOTE: Use LinearEyeDepth in Unity URP for Reversed-Z!)
float linearizeDepth(float rawDepth) {
  float ndcZ = rawDepth * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(1e-5, (uFar + uNear - ndcZ * (uFar - uNear)));
}

// Crisp anti-aliased cel step (keeps Wind Waker hard graphic edges free of jagged shimmering!)
float celStep(float edge, float x) {
  float w = max(fwidth(x) * 1.15, 0.015);
  return smoothstep(edge - w, edge + w, x);
}

void main() {
  float t = uTime * uWaveSpeed;
  vec3 N = normalize(vWaveNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  // 1. Water Depth (Hardware Depth Intersection vs 0-RT GameCube Analytical Fallback)
  float waterDepth = vApproxShoreDepth;
  if (uEnableDepthFoam == 1) {
    vec2 screenUv = clamp((gl_FragCoord.xy - uViewportRect.xy) / max(uViewportRect.zw, vec2(1.0)), 0.001, 0.999);
    float rawDepth = texture(uSceneDepth, screenUv).r;
    bool isSky = rawDepth >= 0.99995;
    float sceneEyeZ = linearizeDepth(rawDepth);
    waterDepth = isSky ? 18.0 : max(0.0, sceneEyeZ - vViewDepth);
  }

  // 2. Wind Waker Stepped Cel Sea Base Palette (Turquoise Shallows -> Cerulean Mid -> Royal Cobalt Trough)
  vec3 colDeepCobalt  = vec3(0.055, 0.415, 0.785);
  vec3 colMidCerulean = vec3(0.115, 0.575, 0.895);
  vec3 colCrestCyan   = vec3(0.245, 0.745, 0.955);
  vec3 colShallowTeal = vec3(0.195, 0.825, 0.845);
  vec3 colShadowWeb   = vec3(0.042, 0.325, 0.675);
  vec3 colFoamWhite   = vec3(0.955, 0.985, 1.000);

  // Quantize wave crest lighting into crisp 2-step Wind Waker ocean color bands
  float crestVal = clamp(vWaveHeight * 2.2 + dot(N, L) * 0.45, 0.0, 1.0);
  vec3 seaColor = mix(colDeepCobalt, colMidCerulean, celStep(0.32, crestVal));
  seaColor = mix(seaColor, colCrestCyan, celStep(0.72, crestVal) * 0.55);

  // Stepped turquoise shallow band hugging coastlines & submerged ruins
  float shallowBand = 1.0 - celStep(max(0.85, uShoreFoamWidth * 2.1), waterDepth);
  seaColor = mix(seaColor, colShallowTeal, shallowBand * 0.78);

  // 3. Signature Wind Waker Compound Sine UV Distortion + Dual-Layer Cellular Foam Web!
  vec2 baseUv = vWorldPos.xz * 0.145;
  vec2 sineWarpA = vec2(
    sin(baseUv.y * 9.5 + t * 1.65) + cos(baseUv.x * 5.2 - t * 1.1),
    cos(baseUv.x * 8.8 - t * 1.45) + sin(baseUv.y * 6.0 + t * 1.25)
  ) * (0.042 * uUvDistort);

  vec2 uvFore = baseUv + vec2(t * 0.036, t * 0.024) + sineWarpA;
  vec2 uvBack = baseUv * 0.92 + vec2(-t * 0.025 + 0.31, t * 0.032 + 0.47) - sineWarpA * 0.75;

  vec3 sampleFore = texture(uFoamWebTex, uvFore).rgb;
  vec3 sampleBack = texture(uFoamWebTex, uvBack).rgb;

  // Background shadow/echo web layer (staggered darker azure pattern gives authentic GameCube TEV depth!)
  if (uDualLayerFoam == 1) {
    float backWebMask = celStep(uFoamCutoff - 0.05, sampleBack.r);
    seaColor = mix(seaColor, colShadowWeb, backWebMask * 0.52);

    // Secondary soft pale-cyan swirl highlights between foreground & background webs
    float midSwirl = celStep(uFoamCutoff + 0.04, sampleBack.g);
    seaColor = mix(seaColor, colCrestCyan * 1.06, midSwirl * 0.35);
  }

  // Foreground crisp white Wind Waker foam loops (slightly thicker on wave crests!)
  float crestBias = clamp(vWaveHeight * 0.25, -0.04, 0.08);
  float foreWebMask = celStep(uFoamCutoff - crestBias, sampleFore.r);
  seaColor = mix(seaColor, colFoamWhite, foreWebMask * 0.92);

  // 4. Hard-Stepped Wind Waker Shoreline & Dynamic Pillar/Buoy Concentric Foam Rings!
  float shoreRipple = sin(waterDepth * 9.5 - t * 3.4) * 0.5 + 0.5;
  float shoreNoise = sampleFore.b * 0.55 + sampleBack.b * 0.45;
  float innerRing = 1.0 - celStep(uShoreFoamWidth * (0.68 + shoreNoise * 0.42), waterDepth);
  float outerWaveBand = (1.0 - celStep(uShoreFoamWidth * 1.55, waterDepth))
                      * celStep(uShoreFoamWidth * 0.85, waterDepth)
                      * celStep(0.58, shoreRipple * 0.85 + shoreNoise * 0.35);
  float shoreFoam = clamp(max(innerRing, outerWaveBand * 0.88), 0.0, 1.0);
  seaColor = mix(seaColor, colFoamWhite, shoreFoam);

  // 5. Stylized Cel Sun Sparkle Flecks (discrete white glint dashes on sunlit wave facets)
  vec3 H = normalize(L + V);
  float specDot = max(dot(N, H), 0.0);
  float sparkleMask = celStep(0.962, specDot + (sampleFore.b - 0.5) * 0.065);
  seaColor = mix(seaColor, vec3(1.0, 0.99, 0.90), sparkleMask * 0.82);

  // Subtle horizon stylization lift toward bright sky blue at distance
  float camDist = length(uCameraPos - vWorldPos);
  float horizonHaze = smoothstep(22.0, 46.0, camDist) * 0.22;
  seaColor = mix(seaColor, vec3(0.46, 0.82, 0.98), horizonHaze);

  // Crisp opaque cel ocean with tiny shoreline anti-alias feather when Depth Foam is active
  float alpha = (uEnableDepthFoam == 1) ? smoothstep(0.0, 0.06, waterDepth) : 0.96;
  fragColor = vec4(seaColor, clamp(max(alpha, shoreFoam), 0.0, 1.0));
}
