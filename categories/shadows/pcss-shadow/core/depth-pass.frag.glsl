#version 300 es
/*
 * Technique: PCSS Soft Shadows - Shadow Depth Pass Fragment Shader
 * Note:
 *   - Hardware depth (DEPTH_COMPONENT24) is consumed directly as raw depth by PCSS Blocker Search.
 */
precision highp float;

out vec4 fragColor;

void main() {
    fragColor = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0);
}
