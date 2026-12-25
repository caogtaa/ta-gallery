#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uOpaqueTex;
uniform sampler2D uAccumTex;
uniform sampler2D uOpticalTex;
uniform sampler2D uHistoryTex;
uniform sampler2D uBloomTex;
uniform vec2 uTexelSize;
uniform vec2 uBlurDir;
uniform float uHistoryWeight;
uniform float uBloomStrength;
uniform float uExposure;

layout(location = 0) out vec4 outColor;

vec3 rgbToYCoCg(vec3 c) {
  float Y  =  0.25 * c.r + 0.50 * c.g + 0.25 * c.b;
  float Co =  0.50 * c.r - 0.50 * c.b;
  float Cg = -0.25 * c.r + 0.50 * c.g - 0.25 * c.b;
  return vec3(Y, Co, Cg);
}

vec3 yCoCgToRgb(vec3 ycc) {
  float tmp = ycc.x - ycc.z;
  return vec3(tmp + ycc.y, ycc.x + ycc.z, tmp - ycc.y);
}

vec3 acesFilmic(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
#ifdef RESOLVE
  vec3 opaque = texture(uOpaqueTex, vUv).rgb;
  vec4 accum = clamp(texture(uAccumTex, vUv), vec4(0.0), vec4(60000.0));
  float opticalDepth = clamp(texture(uOpticalTex, vUv).r, 0.0, 40.0);
  // Exact Beer-Lambert order-independent transmittance T = exp(-sum(-ln(1 - alpha)))
  float transmittance = exp(-opticalDepth);
  vec3 furColor = accum.a > 1e-5 ? (accum.rgb / accum.a) : opaque;
  vec3 resolved = mix(furColor, opaque, transmittance);
  outColor = vec4(resolved, 1.0);
#endif

#ifdef TAA
  vec3 curr = texture(uOpaqueTex, vUv).rgb;
  vec3 hist = texture(uHistoryTex, vUv).rgb;

  // 3x3 YCoCg variance clipping prevents ghosting when orbiting or petting fur
  vec3 m1 = vec3(0.0);
  vec3 m2 = vec3(0.0);
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec3 s = rgbToYCoCg(texture(uOpaqueTex, vUv + vec2(float(dx), float(dy)) * uTexelSize).rgb);
      m1 += s;
      m2 += s * s;
    }
  }
  vec3 mu = m1 / 9.0;
  vec3 sigma = sqrt(max(vec3(0.0), m2 / 9.0 - mu * mu));
  vec3 boxMin = mu - sigma * 1.35;
  vec3 boxMax = mu + sigma * 1.35;

  vec3 histYcc = clamp(rgbToYCoCg(hist), boxMin, boxMax);
  vec3 clampedHist = max(vec3(0.0), yCoCgToRgb(histYcc));
  vec3 blended = mix(curr, clampedHist, uHistoryWeight);
  outColor = vec4(blended, 1.0);
#endif

#ifdef BLOOM_PRE
  // 4-tap box prefilter with soft knee threshold
  vec3 s0 = texture(uOpaqueTex, vUv + uTexelSize * vec2(-0.5, -0.5)).rgb;
  vec3 s1 = texture(uOpaqueTex, vUv + uTexelSize * vec2( 0.5, -0.5)).rgb;
  vec3 s2 = texture(uOpaqueTex, vUv + uTexelSize * vec2(-0.5,  0.5)).rgb;
  vec3 s3 = texture(uOpaqueTex, vUv + uTexelSize * vec2( 0.5,  0.5)).rgb;
  vec3 c = 0.25 * (s0 + s1 + s2 + s3);
  float luma = max(c.r, max(c.g, c.b));
  float threshold = 0.88;
  float knee = 0.42;
  float soft = clamp(luma - threshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee + 1e-4);
  float contrib = max(soft, luma - threshold) / max(luma, 1e-4);
  outColor = vec4(c * contrib, 1.0);
#endif

#ifdef BLOOM_BLUR
  // 9-tap separable Gaussian blur
  const float w0 = 0.22702703;
  const float w1 = 0.19459459;
  const float w2 = 0.12162162;
  const float w3 = 0.05405405;
  const float w4 = 0.01621622;
  vec3 sum = texture(uOpaqueTex, vUv).rgb * w0;
  sum += (texture(uOpaqueTex, vUv + uBlurDir * 1.25).rgb + texture(uOpaqueTex, vUv - uBlurDir * 1.25).rgb) * w1;
  sum += (texture(uOpaqueTex, vUv + uBlurDir * 2.50).rgb + texture(uOpaqueTex, vUv - uBlurDir * 2.50).rgb) * w2;
  sum += (texture(uOpaqueTex, vUv + uBlurDir * 3.75).rgb + texture(uOpaqueTex, vUv - uBlurDir * 3.75).rgb) * w3;
  sum += (texture(uOpaqueTex, vUv + uBlurDir * 5.00).rgb + texture(uOpaqueTex, vUv - uBlurDir * 5.00).rgb) * w4;
  outColor = vec4(sum, 1.0);
#endif

#ifdef TONEMAP
  vec3 hdr = texture(uOpaqueTex, vUv).rgb;
  vec3 bloom = texture(uBloomTex, vUv).rgb;
  vec3 col = (hdr + bloom * uBloomStrength) * uExposure;
  // Subtle cinematic edge vignette
  vec2 vig = vUv * 2.0 - 1.0;
  col *= 1.0 - 0.12 * dot(vig, vig);
  vec3 ldr = acesFilmic(col);
  // Linear -> sRGB encoding
  vec3 srgb = pow(max(ldr, vec3(0.0)), vec3(1.0 / 2.2));
  outColor = vec4(srgb, 1.0);
#endif
}
