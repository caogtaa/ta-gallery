#version 300 es
/*
 * Technique: Tonal Cross-Hatching & Ben-Day Halftone - Vertex Shader
 * Contract:
 *   Inputs:
 *     - position, normal, uv (+ optional skinIndex, skinWeight when USE_SKINNING defined)
 *   Outputs:
 *     - vWorldPos    (vec3): World position (for static triplanar mapping)
 *     - vWorldNormal (vec3): World-space surface normal
 *     - vUv          (vec2): Bound character UV (prevents swimming on animated SkinnedMesh!)
 */
precision highp float;

in vec3 position;
in vec3 normal;
in vec2 uv;

#ifdef USE_SKINNING
in vec4 skinIndex;
in vec4 skinWeight;
uniform mat4 bindMatrix;
uniform mat4 bindMatrixInverse;
uniform highp sampler2D boneTexture;

mat4 getBoneMatrix(float i) {
    int size = textureSize(boneTexture, 0).x;
    int j = int(i) * 4;
    int x = j % size;
    int y = j / size;
    return mat4(
        texelFetch(boneTexture, ivec2(x, y), 0),
        texelFetch(boneTexture, ivec2(x + 1, y), 0),
        texelFetch(boneTexture, ivec2(x + 2, y), 0),
        texelFetch(boneTexture, ivec2(x + 3, y), 0)
    );
}
#endif

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;

void main() {
    vec3 localPos = position;
    vec3 localNormal = normal;

#ifdef USE_SKINNING
    mat4 skinMat = skinWeight.x * getBoneMatrix(skinIndex.x)
                 + skinWeight.y * getBoneMatrix(skinIndex.y)
                 + skinWeight.z * getBoneMatrix(skinIndex.z)
                 + skinWeight.w * getBoneMatrix(skinIndex.w);
    skinMat = bindMatrixInverse * skinMat * bindMatrix;
    localPos = (skinMat * vec4(position, 1.0)).xyz;
    localNormal = normalize(mat3(skinMat) * normal);
#endif

    vec4 wp = modelMatrix * vec4(localPos, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * localNormal);
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * wp;
}
