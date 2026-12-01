#version 300 es
/*
 * Technique: PCSS Soft Shadows - Main Lit Receiver Vertex Shader
 * Contract:
 *   Inputs:
 *     - position        (vec3): Surface vertex in object space
 *     - normal          (vec3): Surface normal in object space
 *   Outputs:
 *     - vWorldPos       (vec3): High-precision world position
 *     - vWorldNormal    (vec3): World-space surface normal
 */
precision highp float;

in vec3 position;
in vec3 normal;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

out vec3 vWorldPos;
out vec3 vWorldNormal;

void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
}
