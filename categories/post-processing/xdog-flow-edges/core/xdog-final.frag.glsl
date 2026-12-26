#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uTensorTex;
uniform sampler2D uDogTex;
uniform vec2 uTexelSize;
uniform float uSigmaE;
uniform float uKappa;
uniform float uTau;
uniform float uSigmaM;      // LIC streamline integration length along ETF
uniform float uEpsilon;     // XDoG threshold epsilon
uniform float uPhi;         // XDoG soft ramp steepness phi
uniform int uMode;          // 0=FDoG Ink, 1=XDoG Comic, 2=Classic DoG, 3=Watercolor XDoG, 4=2-Tone Hatch XDoG
uniform int uDebugMode;     // 0=Final, 1=ETF Flow Field, 2=Raw DoG Response, 3=Split Classic DoG | FDoG
uniform vec3 uRevealLoupe;  // xy = uv, z = active 0..1

out vec4 fragColor;

vec2 getTangentAndCoherence(vec3 st, out float coh) {
  float trace = st.x + st.y;
  float diff = st.x - st.y;
  float disc = sqrt(max(diff * diff + 4.0 * st.z * st.z, 0.0));
  float l1 = 0.5 * (trace + disc);
  float l2 = 0.5 * (trace - disc);
  coh = (l1 + l2) > 1e-6 ? clamp((l1 - l2) / (l1 + l2), 0.0, 1.0) : 0.0;
  vec2 t = vec2(st.z, l2 - st.x);
  float len = length(t);
  return len > 1e-6 ? t / len : vec2(0.0, 1.0);
}

vec3 tonemapScene(vec3 hdr) {
  vec3 x = hdr * 0.92;
  vec3 aces = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  return pow(max(aces, vec3(0.0)), vec3(1.0 / 2.2));
}

// Evaluate Winnemoller 2012 XDoG soft hyperbolic-tangent thresholding
float xdogThreshold(float d, float eps, float phi) {
  if (d >= eps) return 1.0;
  return clamp(1.0 + tanh(phi * (d - eps)), 0.0, 1.0);
}

// Integrate across-edge DoG along curved Edge Tangent Flow streamlines (LIC)
float integrateFlowDoG(vec2 startUv, float sigmaM) {
  float sM = max(sigmaM, 0.5);
  int steps = clamp(int(ceil(sM * 2.0)), 1, 9);
  float inv2m = 1.0 / (2.0 * sM * sM);

  float sum = texture(uDogTex, startUv).r;
  float wSum = 1.0;

  for (int signDir = -1; signDir <= 1; signDir += 2) {
    vec2 curUv = startUv;
    float dummyC;
    vec2 prevT = getTangentAndCoherence(texture(uTensorTex, curUv).rgb, dummyC) * float(signDir);

    for (int i = 1; i <= 9; i++) {
      if (i > steps) break;
      vec2 t = getTangentAndCoherence(texture(uTensorTex, curUv).rgb, dummyC);
      if (dot(t, prevT) < 0.0) t = -t;
      curUv += t * uTexelSize * 1.15;
      prevT = t;

      float x = float(i);
      float w = exp(-x * x * inv2m);
      sum += texture(uDogTex, clamp(curUv, vec2(0.0), vec2(1.0))).r * w;
      wSum += w;
    }
  }
  return sum / max(wSum, 1e-5);
}

// Complete isotropic vertical pass for non-flow Classic DoG / XDoG comparison
float evalIsotropicDoG(vec2 uv, float tau) {
  float sE = max(uSigmaE, 0.5);
  float sK = sE * max(uKappa, 1.1);
  int halfK = clamp(int(ceil(sK * 2.2)), 2, 10);
  float inv2e = 1.0 / (2.0 * sE * sE);
  float inv2k = 1.0 / (2.0 * sK * sK);

  vec2 sum = vec2(0.0);
  vec2 wSum = vec2(0.0);
  for (int i = -10; i <= 10; i++) {
    if (abs(i) > halfK) continue;
    float x = float(i);
    float we = exp(-x * x * inv2e);
    float wk = exp(-x * x * inv2k);
    vec2 hv = texture(uDogTex, uv + vec2(0.0, x * uTexelSize.y)).rg;
    sum += vec2(hv.x * we, hv.y * wk);
    wSum += vec2(we, wk);
  }
  vec2 mean = sum / max(wSum, vec2(1e-5));
  return (1.0 + tau) * mean.x - tau * mean.y;
}

void main() {
  vec3 rawSrgb = tonemapScene(texture(uSceneColor, vUv).rgb);
  vec3 st = texture(uTensorTex, vUv).rgb;
  float coh = 0.0;
  vec2 tangent = getTangentAndCoherence(st, coh);

  // Diagnostic View 1: Edge Tangent Flow (ETF) visualization
  if (uDebugMode == 1) {
    float ang = atan(tangent.y, tangent.x);
    vec3 dirCol = 0.5 + 0.5 * cos(vec3(0.0, 2.094, 4.188) + ang * 2.0);
    vec3 vis = mix(vec3(0.08, 0.09, 0.13), dirCol, smoothstep(0.05, 0.65, coh));
    fragColor = vec4(vis, 1.0);
    return;
  }

  bool isFlowMode = (uMode == 0 || uMode == 3 || uMode == 4 || (uDebugMode == 3 && vUv.x >= 0.5));
  float resp = 0.0;
  if (uDebugMode == 3) {
    // Split compare: Left = Classic un-flowed DoG (from center sample diff), Right = FDoG LIC
    if (vUv.x < 0.5) {
      vec3 dSample = texture(uDogTex, vUv).rgb;
      resp = dSample.g - dSample.b; // raw un-sharpened narrow - wide
    } else {
      resp = integrateFlowDoG(vUv, uSigmaM);
    }
  } else if (isFlowMode) {
    resp = integrateFlowDoG(vUv, uSigmaM);
  } else {
    float effTau = uMode == 2 ? 0.0 : uTau;
    resp = evalIsotropicDoG(vUv, effTau);
  }

  // Diagnostic View 2: Raw Difference-of-Gaussians bandpass signal
  if (uDebugMode == 2) {
    float v = clamp(0.5 + resp * 2.8, 0.0, 1.0);
    vec3 heat = mix(vec3(0.08, 0.22, 0.78), vec3(0.95, 0.94, 0.90), smoothstep(0.0, 0.5, v));
    heat = mix(heat, vec3(0.92, 0.24, 0.12), smoothstep(0.5, 1.0, v));
    fragColor = vec4(heat, 1.0);
    return;
  }

  // Compute stylized ink/paper composite
  vec3 inkCol = vec3(0.075, 0.068, 0.078);
  vec3 paperCol = vec3(0.962, 0.942, 0.895);
  vec3 outCol = paperCol;

  if (uDebugMode == 3) {
    if (vUv.x < 0.5) {
      float edge = smoothstep(0.015, 0.065, abs(resp));
      outCol = mix(paperCol, inkCol, edge);
    } else {
      float edgeVal = xdogThreshold(resp, uEpsilon, uPhi);
      outCol = mix(inkCol, paperCol, edgeVal);
    }
    if (abs(vUv.x - 0.5) < uTexelSize.x * 1.5) {
      outCol = vec3(0.92, 0.55, 0.22);
    }
  } else if (uMode == 2) {
    // Classic Marr-Hildreth DoG baseline (zero-crossing threshold)
    float edgeVal = smoothstep(uEpsilon * 0.45 - 0.03, uEpsilon * 0.45 + 0.03, resp);
    outCol = mix(inkCol, paperCol, edgeVal);
  } else if (uMode == 3) {
    // Watercolor / Comic Quantized Color + FDoG Ink Lines
    float edgeVal = xdogThreshold(resp, uEpsilon, uPhi);
    vec3 pastel = floor(rawSrgb * 6.0 + 0.5) / 6.0;
    pastel = mix(pastel, rawSrgb, 0.35);
    outCol = mix(inkCol, pastel * vec3(1.03, 1.01, 0.96), edgeVal);
  } else if (uMode == 4) {
    // Dual-Threshold Engraving XDoG (deep black core + warm midtone shadow wash)
    float core = xdogThreshold(resp, uEpsilon, uPhi);
    float mid = xdogThreshold(resp, uEpsilon + 0.14, uPhi * 0.55);
    vec3 midInk = vec3(0.54, 0.42, 0.34);
    outCol = mix(midInk, paperCol, mid);
    outCol = mix(inkCol, outCol, core);
  } else {
    // Mode 0 (FDoG) or Mode 1 (Isotropic XDoG): crisp ink on warm drawing paper
    float edgeVal = xdogThreshold(resp, uEpsilon, uPhi);
    outCol = mix(inkCol, paperCol, edgeVal);
  }

  // Interactive LMB Before/After inspection lens revealing raw HDR scene underneath
  if (uRevealLoupe.z > 0.01) {
    vec2 aspect = vec2(uTexelSize.y / max(uTexelSize.x, 1e-6), 1.0);
    float dist = length((vUv - uRevealLoupe.xy) * aspect);
    float inside = (1.0 - smoothstep(0.155, 0.165, dist)) * uRevealLoupe.z;
    float ring = smoothstep(0.0045, 0.001, abs(dist - 0.16)) * uRevealLoupe.z;
    outCol = mix(outCol, rawSrgb, inside);
    outCol = mix(outCol, vec3(0.95, 0.62, 0.24), ring);
  }

  fragColor = vec4(outCol, 1.0);
}
