#version 300 es
/*
 * Technique: Screen-Space Raymarched Volumetric Fog - Fullscreen Vertex Shader
 * Contract:
 *   Inputs:
 *     - position (vec3): Clip-space quad [-1, 1]
 *   Outputs:
 *     - vUv      (vec2): [0, 1] screen-space UV
 */
precision highp float;

in vec3 position;
out vec2 vUv;

void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
