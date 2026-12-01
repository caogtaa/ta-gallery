#version 300 es
/*
 * Technique: Screen-Space Outline - View-Space Normal & MaterialID Pass Fragment Shader
 */
precision mediump float;

in vec3 vViewNormal;
uniform float uMaterialId; // normalized [0, 1] object category id
out vec4 fragColor;

void main() {
    vec3 n = normalize(vViewNormal) * 0.5 + 0.5;
    fragColor = vec4(n, uMaterialId);
}
