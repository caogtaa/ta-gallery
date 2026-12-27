precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uHdrTex;
uniform sampler2D uBloomTex;
uniform float uBloomStrength;
uniform int uViewMode;

out vec4 fragColor;

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 hdr = texture(uHdrTex, vUv).rgb;

  // Diagnostic heatmaps (Modes 2, 3, 4) bypass bloom & filmic curves so scientific colors stay exact
  if (uViewMode >= 2) {
    fragColor = vec4(clamp(hdr, 0.0, 1.0), 1.0);
    return;
  }

  vec3 bloom = texture(uBloomTex, vUv).rgb;
  vec3 col = hdr + bloom * uBloomStrength;

  // Gentle optical vignette matching deep-space cinematography
  vec2 q = vUv - 0.5;
  float vig = 1.0 - dot(q, q) * 0.42;
  col *= clamp(vig, 0.65, 1.0);

  vec3 mapped = acesFilmic(col);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
