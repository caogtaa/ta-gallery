#version 300 es
/*
 * Technique: Blob Shadow (Analytical Ground Decal) - Vertex Shader
 * Contract:
 *   Inputs:
 *     - position (vec3): Unit quad in XZ plane, X/Z in [-0.5, 0.5], Y = 0
 *     - uv       (vec2): [0, 1] quad texture coordinates
 *   Uniforms:
 *     - uViewProj        (mat4): Camera view-projection matrix
 *     - uCenterXZ        (vec2): Projected blob center on ground plane
 *     - uGroundY         (float): Ground plane height + anti-z-fighting epsilon
 *     - uRadius          (float): Final world-space blob radius (height-adjusted)
 *   Outputs:
 *     - vUv              (vec2): Interpolated [0, 1] quad UV
 * Precision Notes:
 *   - World transform stays highp; vUv can safely downgrade to mediump on mobile.
 */
precision highp float;

in vec3 position;
in vec2 uv;

uniform mat4 uViewProj;
uniform vec2 uCenterXZ;
uniform float uGroundY;
uniform float uRadius;

out vec2 vUv;

void main() {
    vec3 worldPos = vec3(
        uCenterXZ.x + position.x * uRadius * 2.0,
        uGroundY,
        uCenterXZ.y + position.z * uRadius * 2.0
    );
    vUv = uv;
    gl_Position = uViewProj * vec4(worldPos, 1.0);
}
