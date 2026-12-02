#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uSrcDepthTex;
uniform vec2 uSrcTexelSize; // 1.0 / srcResolution
uniform int uIsBasePass;    // 1 = convert raw NDC hardware DepthTexture -> linear view-space depth; 0 = downsample previous Hi-Z mip
uniform float uNear;
uniform float uFar;

out vec4 fragColor;

float linearizeRawDepth(float rawZ) {
  float ndcZ = rawZ * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(uFar + uNear - ndcZ * (uFar - uNear), 1e-5);
}

float readLinearZ(vec2 uv) {
  float d = texture(uSrcDepthTex, clamp(uv, vec2(0.0005), vec2(0.9995))).r;
  return (uIsBasePass == 1) ? linearizeRawDepth(d) : d;
}

// Conservative 2x2 Min-Z Depth Pyramid Reduction (Linear Positive View-Space Depth in meters).
// Storing positive linear depth (-viewPos.z) in FP16 preserves millimeter precision across [0.5m..25m],
// eliminating the catastrophic FP16 NDC depth quantization banding near Z=1.0!
// NOTE (Unity Reversed-Z Porting): When storing raw hardware depth in Unity DX11/Metal/Vulkan,
// nearest depth is MAX (1.0=near, 0.0=far), whereas linear view-space depth is ALWAYS MIN!
void main() {
  vec2 halfStep = uSrcTexelSize * 0.5;
  float d00 = readLinearZ(vUv + vec2(-halfStep.x, -halfStep.y));
  float d10 = readLinearZ(vUv + vec2( halfStep.x, -halfStep.y));
  float d01 = readLinearZ(vUv + vec2(-halfStep.x,  halfStep.y));
  float d11 = readLinearZ(vUv + vec2( halfStep.x,  halfStep.y));

  float minLinZ = min(min(d00, d10), min(d01, d11));
  // Clamp below FP16 max (65504) so far planes > 65km never write +Inf into R16_SFloat / RGBA16F
  minLinZ = min(minLinZ, 65000.0);
  fragColor = vec4(minLinZ, minLinZ, minLinZ, 1.0);
}
