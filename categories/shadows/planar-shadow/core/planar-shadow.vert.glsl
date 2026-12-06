#version 300 es
/*
 * Technique: Planar Projection Shadow - Vertex Shader
 * Contract:
 *   Inputs:
 *     - position     (vec3): Caster mesh vertex in object space
 *   Uniforms:
 *     - uModel       (mat4): Caster object-to-world matrix
 *     - uViewProj    (mat4): Camera view-projection matrix (synced to current frame)
 *     - uLightDir    (vec3): Normalized vector pointing TOWARD the directional light
 *     - uPlaneY      (float): Target horizontal receiving plane height
 *     - uPlaneOffset (float): Small Y epsilon to prevent ground Z-fighting
 *   Outputs:
 *     - gl_Position  (vec4): Projected clip-space vertex on y = uPlaneY + uPlaneOffset
 * Precision Notes:
 *   - World-space ray-plane intersection must remain highp to avoid projection jitter.
 */
precision highp float;

in vec3 position;

uniform mat4 uModel;
uniform mat4 uViewProj;
uniform vec3 uLightDir;
uniform float uPlaneY;
uniform float uPlaneOffset;

void main() {
    vec3 worldPos = (uModel * vec4(position, 1.0)).xyz;
    float heightAbove = max(worldPos.y - uPlaneY, 0.0);

    // Clamp light Y denominator to prevent infinite stretch at grazing angles
    float denom = max(uLightDir.y, 0.12);
    float rayT = heightAbove / denom;

    vec3 projected;
    projected.x = worldPos.x - uLightDir.x * rayT;
    projected.y = uPlaneY + uPlaneOffset;
    projected.z = worldPos.z - uLightDir.z * rayT;

    gl_Position = uViewProj * vec4(projected, 1.0);
}
