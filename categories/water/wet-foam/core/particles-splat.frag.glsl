#version 300 es
precision highp float;

in float vWeight;
out vec4 fragColor;

void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float w = (1.0 - r2) * (1.0 - r2) * vWeight;
  fragColor = vec4(w, w, 0.0, 1.0);
}
