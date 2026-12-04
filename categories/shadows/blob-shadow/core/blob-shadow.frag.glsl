#version 300 es
/*
 * Technique: Blob Shadow (Analytical Ground Decal) - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vUv         (vec2): [0, 1] quad UV
 *   Uniforms:
 *     - uShadowColor(vec3): Shadow tint color (dark cool grey)
 *     - uOpacity    (float): Height-attenuated peak shadow opacity [0, 1]
 *     - uSoftness   (float): Inner core ratio before smoothstep falloff [0, 0.9]
 *   Outputs:
 *     - fragColor   (vec4): Alpha-blended blob shadow fragment
 * Precision Notes:
 *   - Entire fragment shader is safe in mediump (half on Unity URP HLSL).
 */
precision mediump float;

in vec2 vUv;

uniform vec3 uShadowColor;
uniform float uOpacity;
uniform float uSoftness;

out vec4 fragColor;

void main() {
    vec2 centered = vUv * 2.0 - 1.0;
    float distSq = dot(centered, centered);
    float dist = sqrt(distSq);

    // Smooth radial falloff that reaches exact zero at unit circle boundary.
    // NOTE: keep smoothstep edges ascending — smoothstep(1.0, softness, dist) has
    // edge0 > edge1, which is undefined behaviour in the GLSL spec (works on most
    // desktop drivers, but is a real portability risk on Mali / Adreno).
    float falloff = 1.0 - smoothstep(clamp(uSoftness, 0.0, 0.92), 1.0, dist);
    float alpha = falloff * falloff * uOpacity;

    fragColor = vec4(uShadowColor, alpha);
}
