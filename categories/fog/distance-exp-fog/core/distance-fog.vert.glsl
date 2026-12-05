#version 300 es
/*
 * Technique: Distance / Exponential Squared Fog - Vertex Shader
 * Contract:
 *   Inputs:
 *     - position        (vec3): Object-space vertex position
 *     - normal          (vec3): Object-space vertex normal
 *     - color           (vec3): Optional vertex color (used by terrain elevation tint)
 *   Outputs:
 *     - vWorldPos       (vec3): High-precision world position for Euclidean fog distance
 *     - vWorldNormal    (vec3): World-space surface normal
 *     - vVertexColor    (vec3): Vertex tint color
 */
precision highp float;

in vec3 position;
in vec3 normal;
in vec3 color;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uUseVertexColor;

out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vVertexColor;
out vec2 vUv;

void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vVertexColor = mix(vec3(1.0), color, uUseVertexColor);
  vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * wp;
}
