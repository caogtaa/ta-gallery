#version 300 es
/*
 * Technique: Planar Projection Shadow - Fragment Shader
 * Contract:
 *   Uniforms:
 *     - uShadowColor (vec3): Shadow tint color
 *     - uOpacity     (float): Global uniform shadow opacity [0, 1]
 *   Outputs:
 *     - fragColor    (vec4): Alpha-blended shadow pixel (guarded by Stencil != 1)
 * Precision Notes:
 *   - Entire fragment stage runs in mediump (half on Unity URP HLSL) with zero varyings and zero texture taps.
 *   - Using a global uniform opacity ensures all overlapping flattened faces evaluate identical alpha,
 *     eliminating draw-order seams when paired with Stencil (NotEqual 1 / Replace).
 */
precision mediump float;

uniform vec3 uShadowColor;
uniform float uOpacity;

out vec4 fragColor;

void main() {
    fragColor = vec4(uShadowColor, clamp(uOpacity, 0.0, 1.0));
}
