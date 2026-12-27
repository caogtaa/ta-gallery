precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPrevFog;
uniform vec2 uRes;
uniform float uDt;
uniform float uRecondenseSec;
uniform float uClearAll;
uniform float uPointerActive;
uniform vec2 uPointerUv;
uniform vec2 uPrevPointerUv;
uniform float uBrushRadius;

float distToSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(1e-6, dot(ba, ba)), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  if (uClearAll > 0.5) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec2 prev = texture(uPrevFog, vUv).rg;
  // Smooth re-condensation decay back toward frosted glass (0.0)
  float decay = uDt / max(1.5, uRecondenseSec);
  float clearMask = max(0.0, prev.r - decay);
  float edgeDamp = max(0.0, prev.g - decay * 1.15);

  if (uPointerActive > 0.5) {
    float aspect = uRes.x / max(1.0, uRes.y);
    vec2 p = vUv * vec2(aspect, 1.0);
    vec2 a = uPrevPointerUv * vec2(aspect, 1.0);
    vec2 b = uPointerUv * vec2(aspect, 1.0);
    float d = distToSegment(p, a, b);

    float r = uBrushRadius;
    float stroke = 1.0 - smoothstep(r * 0.55, r, d);
    // Subtle damp moisture ridge along wiper perimeter
    float ridge = smoothstep(r * 0.72, r * 0.96, d) * (1.0 - smoothstep(r * 0.96, r * 1.30, d));

    clearMask = max(clearMask, stroke);
    edgeDamp = max(edgeDamp, ridge * 0.85);
  }

  fragColor = vec4(clearMask, edgeDamp, 0.0, 1.0);
}
