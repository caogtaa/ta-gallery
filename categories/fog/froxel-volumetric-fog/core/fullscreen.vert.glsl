#version 300 es
/*
 * Technique: Froxel Volumetric Fog - Fullscreen Quad Vertex Shader (shared by Inject / Accumulate / Apply)
 */
precision highp float;

in vec3 position;
out vec2 vUv;

void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
