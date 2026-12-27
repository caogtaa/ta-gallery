precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uJfaTex;
uniform vec2 uTexelSize;
uniform float uStepSize; // N/2, N/4, ..., 2, 1 (+ optional final 1 for JFA+1)

void main() {
  vec2 bestOut = vec2(-1.0);
  float bestOutD2 = 1e9;
  vec2 bestIn = vec2(-1.0);
  float bestInD2 = 1e9;

  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 suv = vUv + vec2(float(dx), float(dy)) * uStepSize * uTexelSize;
      if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) continue;

      vec4 s = texture(uJfaTex, suv);

      // Update nearest obstacle seed (RG)
      if (s.x >= 0.0) {
        vec2 diff = s.xy - vUv;
        float d2 = dot(diff, diff);
        if (d2 < bestOutD2) {
          bestOutD2 = d2;
          bestOut = s.xy;
        }
      }

      // Update nearest water seed (BA)
      if (s.z >= 0.0) {
        vec2 diff = s.zw - vUv;
        float d2 = dot(diff, diff);
        if (d2 < bestInD2) {
          bestInD2 = d2;
          bestIn = s.zw;
        }
      }
    }
  }

  fragColor = vec4(bestOut, bestIn);
}
