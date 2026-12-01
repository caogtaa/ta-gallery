#version 300 es
/*
 * Technique: Planar Projection Shadow - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vDistFade    (float): Distance fade factor from vertex stage [0, 1]
 *   Uniforms:
 *     - uShadowColor (vec3): Shadow tint color
 *     - uOpacity     (float): Base shadow opacity [0, 1]
 *   Outputs:
 *     - fragColor    (vec4): Alpha-blended shadow pixel (guarded by Stencil != 1)
 * Precision Notes:
 *   - Entire fragment stage runs in mediump (half on Unity URP HLSL) with zero texture taps.
 */
precision mediump float;

in float vDistFade;

uniform vec3 uShadowColor;
uniform float uOpacity;

out vec4 fragColor;

void main() {
    float alpha = clamp(uOpacity * vDistFade, 0.0, 1.0);
    fragColor = vec4(uShadowColor, alpha);
}
