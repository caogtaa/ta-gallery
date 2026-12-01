#version 300 es
// ============================================================================
// TA Gallery — Thin-Lens Signed CoC & HDR Color Packing Pass
//
// Contract:
//   Inputs : uSceneColor (RGBA16F Linear HDR), uDepthTex (DEPTH24 [0..1])
//   Output : RGBA16F where RGB = sanitized Linear HDR, A = signedCoC * 0.5 + 0.5
//            (0.0 = max near blur, 0.5 = crisp in-focus, 1.0 = max far blur)
// ============================================================================
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uDepthTex;
uniform float uNear;
uniform float uFar;
uniform float uFocusDistance; // Default 7.1 m
uniform float uFocusRange;    // Default 3.2 m (smaller = shallower DoF)

out vec4 fragColor;

float linearizeDepth(float rawDepth) {
  if (rawDepth >= 0.9999) return uFar;
  return (uNear * uFar) / max(uFar - rawDepth * (uFar - uNear), 1e-4);
}

void main() {
  vec3 hdr = clamp(texture(uSceneColor, vUv).rgb, vec3(0.0), vec3(65000.0));
  float rawDepth = texture(uDepthTex, vUv).r;
  float viewZ = linearizeDepth(rawDepth);

  // Optical thin-lens Circle of Confusion normalized to [-1, +1]
  float coc = ((viewZ - uFocusDistance) / max(viewZ, 0.25)) * (uFocusDistance / max(uFocusRange, 0.25));
  coc = clamp(coc, -1.0, 1.0);

  // Encode signed CoC into [0..1] alpha for single-tap gather & unsigned fallback safety
  fragColor = vec4(hdr, coc * 0.5 + 0.5);
}
