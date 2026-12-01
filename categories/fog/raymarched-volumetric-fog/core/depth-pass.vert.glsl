#version 300 es
/*
 * Technique: Raymarched Volumetric Fog - Shadow Depth Pass Vertex Shader
 */
precision highp float;

in vec3 position;

uniform mat4 uModel;
uniform mat4 uLightViewProj;

void main() {
    gl_Position = uLightViewProj * uModel * vec4(position, 1.0);
}
