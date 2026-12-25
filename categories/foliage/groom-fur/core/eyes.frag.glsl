#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
in float vViewZ;
in vec3 vWorldPos;
in vec3 vWorldNorm;

uniform vec3 cameraPosition;
uniform sampler2D uBaseDepthTex;
uniform vec2 uViewportPx;
uniform int uExpression;   // 0: Classic pill/iris, 1: ^ ^ smile, 2: — — chill, 3: > < wind
uniform float uBlink;      // 0 open -> 1 closed
uniform float uSide;       // -1 left eye, +1 right eye
uniform float uMonsterEye; // 1.0 = Pixar glossy iris in neutral expression, 0.0 = luminous fox eye
uniform vec3 uGlowTint;

layout(location = 0) out vec4 outColor;

float sdCapsule2D(vec2 p, vec2 a, vec2 b, float r) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

void main() {
  // Hide cleanly when viewing character from behind
  vec3 V = normalize(cameraPosition - vWorldPos);
  float frontFace = smoothstep(0.02, 0.22, dot(normalize(vWorldNorm), V));
  if (frontFace < 0.01) discard;

  // Depth check against base head prepass so orbiting behind cheeks/ears occludes the eyes
  vec2 depthOcc = texelFetch(uBaseDepthTex, ivec2(gl_FragCoord.xy), 0).rg;
  if (depthOcc.x > 0.001 && vViewZ > depthOcc.x + 0.16 && depthOcc.y > 0.45) discard;

  vec2 p = vUv * 2.0 - 1.0;

  // Monster glossy Pixar eye when neutral (expression == 0)
  if (uMonsterEye > 0.5 && uExpression == 0) {
    vec2 bp = vec2(p.x, p.y / max(0.12, 1.0 - uBlink * 0.88));
    float dOuter = length(bp * vec2(1.06, 0.96)) - 0.68;
    float mask = (1.0 - smoothstep(-0.04, 0.04, dOuter)) * frontFace;
    if (mask < 0.01) discard;

    float r = length(bp);
    vec3 sclera = mix(vec3(0.96, 0.98, 1.0), vec3(0.68, 0.78, 0.88), smoothstep(0.35, 0.68, r));
    vec2 irisP = bp - vec2(-uSide * 0.03, -0.02);
    float irisR = length(irisP);
    float irisMask = 1.0 - smoothstep(0.42, 0.47, irisR);
    vec3 irisCol = mix(vec3(0.06, 0.42, 0.46), vec3(0.18, 0.82, 0.76), smoothstep(0.14, 0.44, irisR));
    irisCol *= 0.82 + 0.18 * sin(atan(irisP.y, irisP.x) * 18.0);
    float pupilMask = 1.0 - smoothstep(0.21, 0.26, irisR);

    vec3 col = mix(sclera, irisCol, irisMask);
    col = mix(col, vec3(0.04, 0.05, 0.09), pupilMask);
    col *= 0.72 + 0.28 * smoothstep(0.55, -0.25, bp.y);
    float catch1 = 1.0 - smoothstep(0.07, 0.12, length(bp - vec2(-0.16, 0.20)));
    float catch2 = 1.0 - smoothstep(0.03, 0.06, length(bp - vec2(0.14, -0.15)));
    col += vec3(1.55) * catch1 + vec3(0.75) * catch2;
    float rim = smoothstep(0.56, 0.68, length(bp * vec2(1.06, 0.96)));
    col = mix(col, vec3(0.08, 0.14, 0.22), rim * 0.72);
    outColor = vec4(col, mask);
    return;
  }

  // Analytical 2D SDF luminous plush eyes
  float d = 1.0;
  if (uExpression == 0) {
    float halfH = mix(0.38, 0.01, uBlink);
    float rad = mix(0.22, 0.08, uBlink);
    d = sdCapsule2D(p, vec2(0.0, -halfH), vec2(0.0, halfH), rad);
  } else if (uExpression == 1) {
    // ^ ^ Happy smiling upward arc
    vec2 ap = vec2(p.x, p.y + 0.12);
    float segX = clamp(ap.x, -0.58, 0.58);
    float segY = 0.28 - 0.72 * segX * segX;
    d = length(ap - vec2(segX, segY)) - 0.13;
  } else if (uExpression == 2) {
    // — — Calm chill horizontal bar
    d = sdCapsule2D(p, vec2(-0.46, 0.0), vec2(0.46, 0.0), 0.12);
  } else {
    // > < Delighted wind-blown chevrons
    vec2 cp = vec2(p.x * -uSide, p.y);
    float dTop = sdCapsule2D(cp, vec2(-0.34, 0.40), vec2(0.30, 0.0), 0.115);
    float dBot = sdCapsule2D(cp, vec2(-0.34, -0.40), vec2(0.30, 0.0), 0.115);
    d = min(dTop, dBot);
  }

  float core = 1.0 - smoothstep(-0.04, 0.04, d);
  float halo = exp(-max(d, 0.0) * 5.2) * 0.40;
  float alpha = clamp((core + halo) * frontFace, 0.0, 1.0);
  if (alpha < 0.008) discard;

  vec3 col = mix(uGlowTint * 1.15, vec3(1.52, 1.54, 1.64), core);
  outColor = vec4(col, alpha);
}
