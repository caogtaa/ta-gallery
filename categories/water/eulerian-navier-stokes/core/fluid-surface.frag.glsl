#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec2 vSimUv;
in float vApproxDepth;

uniform sampler2D uVelDye;
uniform sampler2D uDivCurl;
uniform sampler2D uPressure;
uniform sampler2D uNormalMap;
uniform vec2 uTexelSize;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform float uTime;
uniform int uDebugView; // 0 = Advected Water & Dye, 1 = Velocity & Vorticity Curl Field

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
  vec4 st = texture(uVelDye, vSimUv);
  vec4 dc = texture(uDivCurl, vSimUv);
  vec2 vel = st.xy;
  float dyeA = clamp(st.z, 0.0, 1.2);
  float dyeB = clamp(st.w, 0.0, 1.2);
  float curl = dc.g;

  if (uDebugView == 1) {
    // Diagnostic view: Red/Orange = CCW positive vorticity, Cyan/Blue = CW negative vorticity, White = flow speed
    float speed = clamp(length(vel) * 0.22, 0.0, 1.0);
    vec3 posCurl = vec3(0.98, 0.36, 0.18) * clamp(curl * 0.55, 0.0, 1.0);
    vec3 negCurl = vec3(0.14, 0.82, 0.98) * clamp(-curl * 0.55, 0.0, 1.0);
    vec3 col = vec3(0.05, 0.08, 0.13) + posCurl + negCurl + vec3(0.28, 0.36, 0.45) * speed;
    col = mix(col, vec3(0.65, 0.52, 0.28), step(0.5, dc.b));
    fragColor = vec4(col, 0.96);
    return;
  }

  // Derive subtle water surface normal from pressure with Neumann obstacle guard + flow-advected micro ripples
  float pC = texture(uPressure, vSimUv).r;
  vec2 uvL = vSimUv - vec2(uTexelSize.x, 0.0);
  vec2 uvR = vSimUv + vec2(uTexelSize.x, 0.0);
  vec2 uvD = vSimUv - vec2(0.0, uTexelSize.y);
  vec2 uvU = vSimUv + vec2(0.0, uTexelSize.y);

  float pL = texture(uDivCurl, uvL).b > 0.5 ? pC : texture(uPressure, uvL).r;
  float pR = texture(uDivCurl, uvR).b > 0.5 ? pC : texture(uPressure, uvR).r;
  float pD = texture(uDivCurl, uvD).b > 0.5 ? pC : texture(uPressure, uvD).r;
  float pU = texture(uDivCurl, uvU).b > 0.5 ? pC : texture(uPressure, uvU).r;

  // Dual-phase micro-normal advected directly by the live Eulerian velocity field!
  vec2 baseUv = vWorldPos.xz * 0.17;
  vec2 flowUv = vel * 0.045;
  float cyc = uTime * 0.35;
  float p0 = fract(cyc);
  float p1 = fract(cyc + 0.5);
  float blend = abs(2.0 * p0 - 1.0);
  vec3 m0 = texture(uNormalMap, baseUv - flowUv * p0).xyz * 2.0 - 1.0;
  vec3 m1 = texture(uNormalMap, baseUv - flowUv * p1 + vec2(0.41, 0.73)).xyz * 2.0 - 1.0;
  vec3 micro = normalize(mix(m0, m1, blend));

  vec3 N = normalize(vec3(-(pR - pL) * 1.4 + micro.x * 0.34, 1.0, -(pU - pD) * 1.4 + micro.y * 0.34));
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  float NoV = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
  float depthFactor = 1.0 - exp(-vApproxDepth * 0.75);

  vec3 waterBody = mix(vec3(0.015, 0.17, 0.22), vec3(0.004, 0.036, 0.095), depthFactor);

  // Advected incompressible vortex ribbons (crisp turquoise foam & warm coral-gold tracer dye without whiteout)
  vec3 foamCol  = vec3(0.24, 0.78, 0.86);
  vec3 amberCol = vec3(0.96, 0.42, 0.08);
  waterBody = mix(waterBody, foamCol, smoothstep(0.06, 0.95, dyeA) * 0.76);
  waterBody = mix(waterBody, amberCol, smoothstep(0.06, 0.95, dyeB) * 0.78);

  // Highlight high-vorticity eddy cores subtly with frothy white spray
  float eddyFroth = clamp(abs(curl) * 0.18 * (dyeA + dyeB), 0.0, 0.55);
  waterBody = mix(waterBody, vec3(0.88, 0.95, 0.99), eddyFroth);

  vec3 envRefl = sampleSkyLinear(reflect(-V, N), L);
  vec3 H = normalize(L + V);
  float NoH = max(dot(N, H), 1e-4);
  vec3 sunSpec = vec3(1.0, 0.90, 0.70) * (pow(NoH, 300.0) * 3.8 + pow(NoH, 40.0) * 0.20);

  vec3 colorLinear = mix(waterBody, envRefl, clamp(fresnel * 1.05, 0.04, 0.88)) + sunSpec;

  // Encode linear -> sRGB for WebGL2 default framebuffer (OMIT in Unity URP Linear pipeline!)
  vec3 colorSrgb = pow(max(colorLinear, vec3(0.0)), vec3(1.0 / 2.2));
  float alpha = clamp(mix(0.62, 0.95, depthFactor) + (dyeA + dyeB) * 0.35 + fresnel * 0.25, 0.0, 0.98);
  fragColor = vec4(colorSrgb, alpha);
}
