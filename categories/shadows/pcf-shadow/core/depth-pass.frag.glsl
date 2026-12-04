#version 300 es
/*
 * Technique: PCF ShadowMap - Shadow Depth Pass Fragment Shader
 *   Outputs:
 *     - Hardware depth buffer (gl_FragCoord.z) is written automatically.
 *     - fragColor is a no-op placeholder for targets that still own a color attachment.
 * Note:
 *   - The demo binds this material with colorWrite: false, so no color bandwidth is spent.
 *   - In Unity URP / native Vulkan/Metal, use ColorMask 0 (or a depth-only RT) as well.
 */
precision highp float;

out vec4 fragColor;

void main() {
    fragColor = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0);
}
