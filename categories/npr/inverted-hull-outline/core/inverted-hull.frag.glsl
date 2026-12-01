#version 300 es
/*
 * Technique: Inverted Hull Backface Extrusion Outline - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vUv           (vec2): Mesh UV
 *   Uniforms:
 *     - uBaseMap      (sampler2D): Diffuse albedo map (1x1 white if untextured)
 *     - uAlbedo       (vec3): Object base tint (linear)
 *     - uOutlineColor (vec3): Dark ink base outline color (linear)
 *     - uColorTintMix (float): Mix ratio of darkened object albedo into ink color [0, 1]
 *   Outputs:
 *     - fragColor     (vec4): sRGB outline ink pixel
 * Precision Notes:
 *   - Runs entirely in mediump/lowp with minimal ALU.
 */
precision mediump float;

in vec2 vUv;

uniform sampler2D uBaseMap;
uniform vec3 uAlbedo;
uniform vec3 uOutlineColor;
uniform float uColorTintMix;

out vec4 fragColor;

void main() {
    // Stylized anime convention: darken object albedo slightly instead of flat pure black
    vec3 albedo = uAlbedo * texture(uBaseMap, vUv).rgb;
    vec3 tintedInk = albedo * albedo * 0.24;
    vec3 finalLinear = mix(uOutlineColor, tintedInk, uColorTintMix);
    vec3 srgb = pow(max(finalLinear, vec3(0.0)), vec3(1.0 / 2.2));
    fragColor = vec4(srgb, 1.0);
}
