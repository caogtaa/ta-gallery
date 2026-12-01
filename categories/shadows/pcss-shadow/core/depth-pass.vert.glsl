#version 300 es
/*
 * Technique: PCSS Soft Shadows - Shadow Depth Pass Vertex Shader
 * Contract:
 *   Inputs:
 *     - position       (vec3): Caster vertex in object space
 *   Uniforms:
 *     - uModel         (mat4): Object-to-world matrix
 *     - uLightViewProj (mat4): Orthographic directional light view-projection matrix
 */
precision highp float;

in vec3 position;

uniform mat4 uModel;
uniform mat4 uLightViewProj;

void main() {
    gl_Position = uLightViewProj * uModel * vec4(position, 1.0);
}
