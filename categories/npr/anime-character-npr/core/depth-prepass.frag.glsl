#version 300 es
/*
 * Technique: Anime Character NPR - Depth Prepass Fragment Shader
 */
precision highp float;
out vec4 fragColor;
void main() {
    fragColor = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0);
}
