#version 300 es
/*
 * Technique: Planar Projection Shadow - Vertex Shader
 * Contract:
 *   Inputs:
 *     - position      (vec3): Caster mesh vertex in object space
 *   Uniforms:
 *     - uModel        (mat4): Caster object-to-world matrix
 *     - uViewProj     (mat4): Camera view-projection matrix
 *     - uLightDir     (vec3): Normalized vector pointing TOWARD the directional light
 *     - uPlaneY       (float): Target horizontal receiving plane height
 *     - uPlaneOffset  (float): Small Y epsilon to prevent ground Z-fighting
 *     - uFadeDistance (float): Maximum ray projection length before shadow fades to 0
 *   Outputs:
 *     - vDistFade     (float): Normalized distance attenuation factor in [0, 1]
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
uniform float uFadeDistance;

out float vDistFade;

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

    float fade = 1.0 - clamp(rayT / max(uFadeDistance, 0.001), 0.0, 1.0);
    vDistFade = fade * fade;

    gl_Position = uViewProj * vec4(projected, 1.0);
}
