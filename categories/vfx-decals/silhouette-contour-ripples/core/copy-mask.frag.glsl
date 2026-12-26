precision highp float;
precision highp int;

in vec2 vUv;
uniform sampler2D uGbuf;

out vec4 fragColor;

void main() {
  // Downsample resolved MSAA silhouette coverage into a clean mipmapped pyramid target
  float cov = texture(uGbuf, vUv).a;
  fragColor = vec4(cov, cov, cov, cov);
}
