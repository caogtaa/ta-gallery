precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uInput;
uniform vec2 uTexelSize;
uniform int uStage; // 0: threshold prefilter + 4-tap box downsample, 1: horizontal 9-tap Gaussian, 2: vertical 9-tap Gaussian
uniform float uThreshold;

out vec4 fragColor;

vec3 softThreshold(vec3 c, float thresh) {
  float peak = max(c.r, max(c.g, c.b));
  float knee = thresh * 0.5 + 1e-4;
  float soft = clamp(peak - thresh + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee + 1e-5);
  float contrib = max(soft, peak - thresh) / max(peak, 1e-4);
  return c * max(contrib, 0.0);
}

void main() {
  if (uStage == 0) {
    // 4-tap box downsample + soft knee HDR threshold
    vec2 d = uTexelSize;
    vec3 c = 0.25 * (
      texture(uInput, vUv + vec2(-d.x, -d.y)).rgb +
      texture(uInput, vUv + vec2( d.x, -d.y)).rgb +
      texture(uInput, vUv + vec2(-d.x,  d.y)).rgb +
      texture(uInput, vUv + vec2( d.x,  d.y)).rgb
    );
    fragColor = vec4(softThreshold(c, uThreshold), 1.0);
    return;
  }

  // 9-tap separable wide Gaussian kernel at quarter resolution
  vec2 dir = uStage == 1 ? vec2(uTexelSize.x, 0.0) : vec2(0.0, uTexelSize.y);
  const float w0 = 0.227027;
  const float w1 = 0.1945946;
  const float w2 = 0.1216216;
  const float w3 = 0.054054;
  const float w4 = 0.016216;

  vec3 acc = texture(uInput, vUv).rgb * w0;
  acc += (texture(uInput, vUv + dir * 1.4).rgb + texture(uInput, vUv - dir * 1.4).rgb) * w1;
  acc += (texture(uInput, vUv + dir * 3.1).rgb + texture(uInput, vUv - dir * 3.1).rgb) * w2;
  acc += (texture(uInput, vUv + dir * 5.0).rgb + texture(uInput, vUv - dir * 5.0).rgb) * w3;
  acc += (texture(uInput, vUv + dir * 7.2).rgb + texture(uInput, vUv - dir * 7.2).rgb) * w4;

  fragColor = vec4(acc, 1.0);
}
