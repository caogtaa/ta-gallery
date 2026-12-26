precision highp float;
precision highp int;

in vec2 vLocal;
in float vOpacity;

uniform float uShadowCutoff;

out vec4 fragColor;

void main() {
  float r2 = dot(vLocal, vLocal);
  float alpha = vOpacity * exp(-0.5 * r2);
  if (alpha < uShadowCutoff) {
    discard;
  }
  fragColor = vec4(alpha, 0.0, 0.0, 1.0);
}
