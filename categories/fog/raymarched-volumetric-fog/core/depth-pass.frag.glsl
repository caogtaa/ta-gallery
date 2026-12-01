#version 300 es
/*
 * Technique: Raymarched Volumetric Fog - Shadow Depth Pass Fragment Shader
 */
precision highp float;

out vec4 fragColor;

void main() {
    fragColor = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0);
}
