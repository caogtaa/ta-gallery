#version 300 es
/*
 * Technique: PCF ShadowMap - Shadow Depth Pass Fragment Shader
 * Contract:
 *   Outputs:
 *     - Hardware depth buffer (gl_FragCoord.z) is written automatically.
 *     - fragColor outputs depth only to satisfy WebGL2 draw buffer completeness when color attachment exists.
 * Note:
 *   - In Unity URP / native Vulkan/Metal, disable color writes (ColorMask 0) so zero color bandwidth is spent.
 */
precision highp float;

out vec4 fragColor;

void main() {
    fragColor = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0);
}
