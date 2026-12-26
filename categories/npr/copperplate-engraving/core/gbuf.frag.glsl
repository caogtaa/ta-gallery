#version 300 es
precision highp float;
precision highp int;

in vec3 vViewNorm;
in float vDepthNorm;

uniform int uShadowPass;

out vec4 fragColor;

void main() {
  if (uShadowPass == 1) {
    fragColor = vec4(0.0, 1.0, 0.0, 1.0);
    return;
  }
  vec3 n = normalize(vViewNorm);
  if (n.z < 0.0) n = -n;
  fragColor = vec4(n.xy * 0.5 + 0.5, vDepthNorm, 1.0);
}
