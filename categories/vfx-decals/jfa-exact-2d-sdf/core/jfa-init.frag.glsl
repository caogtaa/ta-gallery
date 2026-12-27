precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uMaskTex;

void main() {
  float m = textureLod(uMaskTex, vUv, 0.0).r;
  // Dual-seed RGBA16F encoding:
  // RG = nearest OBSTACLE seed (valid inside obstacle -> propagates outward into water for positive distance)
  // BA = nearest WATER seed (valid outside obstacle -> propagates inward for exact signed interior distance)
  // Invalid seed encoded as (-1.0, -1.0).
  if (m > 0.5) {
    fragColor = vec4(vUv, -1.0, -1.0);
  } else {
    fragColor = vec4(-1.0, -1.0, vUv);
  }
}
