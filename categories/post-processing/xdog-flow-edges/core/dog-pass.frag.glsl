#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uTensorTex;
uniform vec2 uTexelSize;
uniform float uSigmaE;    // narrow Gaussian sigma
uniform float uKappa;     // wide/narrow ratio k (typically 1.6)
uniform float uTau;       // sharpening weight p (XDoG tau)
uniform int uFlowAligned; // 1 = orthogonal to ETF (FDoG), 0 = isotropic horizontal prepass

out vec4 fragColor;

float perceptualLuma(vec3 hdr) {
  vec3 c = hdr / (1.0 + hdr);
  c = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec2 getTangent(vec3 st) {
  float trace = st.x + st.y;
  float diff = st.x - st.y;
  float disc = sqrt(max(diff * diff + 4.0 * st.z * st.z, 0.0));
  float lambda2 = 0.5 * (trace - disc);
  vec2 t = vec2(st.z, lambda2 - st.x);
  float len = length(t);
  return len > 1e-6 ? t / len : vec2(0.0, 1.0);
}

void main() {
  float sE = max(uSigmaE, 0.5);
  float sK = sE * max(uKappa, 1.1);
  int halfK = clamp(int(ceil(sK * 2.2)), 2, 10);
  float inv2e = 1.0 / (2.0 * sE * sE);
  float inv2k = 1.0 / (2.0 * sK * sK);

  vec3 st = texture(uTensorTex, vUv).rgb;
  vec2 tangent = getTangent(st);
  // Gradient normal points ACROSS edges (perpendicular to ETF tangent)
  vec2 gradDir = uFlowAligned == 1 ? vec2(-tangent.y, tangent.x) : vec2(1.0, 0.0);

  vec2 sum = vec2(0.0);
  vec2 wSum = vec2(0.0);
  for (int i = -10; i <= 10; i++) {
    if (abs(i) > halfK) continue;
    float x = float(i);
    float we = exp(-x * x * inv2e);
    float wk = exp(-x * x * inv2k);
    float lum = perceptualLuma(texture(uSceneColor, vUv + gradDir * x * uTexelSize).rgb);
    sum += vec2(lum * we, lum * wk);
    wSum += vec2(we, wk);
  }
  vec2 mean = sum / max(wSum, vec2(1e-5));

  // For FDoG: store sharpened across-edge DoG response in R, center narrow blur in G
  // For isotropic DoG: store (blurE_H, blurK_H) for vertical completion in final pass
  if (uFlowAligned == 1) {
    float dog = (1.0 + uTau) * mean.x - uTau * mean.y;
    fragColor = vec4(dog, mean.x, mean.y, 1.0);
  } else {
    fragColor = vec4(mean.x, mean.y, 0.0, 1.0);
  }
}
