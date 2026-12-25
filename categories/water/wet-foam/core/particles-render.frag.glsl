#version 300 es
precision highp float;
precision highp int;

in float vDepth;
in float vAlpha;
in float vDens;

uniform int uView;

out vec4 fragColor;

vec3 linearToSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;

  float soft = (vDepth < -0.01) ? pow(1.0 - r2, 1.8) : smoothstep(1.0, 0.18, r2);
  vec3 col;

  if (uView == 5) {
    // Lifecycle color-coded inspection (Video 1 3-layer breakdown)
    if (vDepth > 0.01) col = vec3(1.0, 0.98, 0.95);        // Airborne Splash = White
    else if (vDepth < -0.01) col = vec3(0.06, 0.82, 0.98); // Underwater Bubble = Bright Cyan
    else col = vec3(1.0, 0.62, 0.12);                      // Surface Wet Foam = Amber-Gold
  } else if (vDepth > 0.01) {
    col = vec3(0.96, 0.98, 1.0);
  } else if (vDepth < -0.01) {
    // Beer-Lambert depth-tinted turquoise underwater bubble scatter
    vec3 absorb = exp(vDepth * vec3(2.8, 0.72, 0.35));
    col = vec3(0.24, 0.76, 0.86) * absorb;
  } else {
    // Crisp bright ivory-white surface wet foam (brighter where tightly packed)
    col = mix(vec3(0.76, 0.88, 0.93), vec3(0.97, 0.99, 1.0), smoothstep(0.15, 0.9, vDens));
  }

  fragColor = vec4(linearToSrgb(col), clamp(vAlpha * soft, 0.0, 1.0));
}
