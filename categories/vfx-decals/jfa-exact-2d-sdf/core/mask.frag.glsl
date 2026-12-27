precision highp float;
precision highp int;

in vec3 vWorldPos;
out vec4 fragColor;

void main() {
  // Capture exact submerged waterline cross-section (y <= 0.04) so bobbing/tilted 3D primitives
  // project their true water-intersection footprint onto the top-down JFA grid!
  if (vWorldPos.y > 0.04) discard;
  fragColor = vec4(1.0, 1.0, 1.0, 1.0);
}
