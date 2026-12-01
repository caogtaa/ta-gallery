#version 300 es
/*
 * Technique: Anime Character NPR - Depth Prepass Vertex Shader (supports SkinnedMesh)
 */
precision highp float;

in vec3 position;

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

void main() {
    vec3 localPos = position;
#ifdef USE_SKINNING
    mat4 skinMat = skinWeight.x * getBoneMatrix(skinIndex.x)
                 + skinWeight.y * getBoneMatrix(skinIndex.y)
                 + skinWeight.z * getBoneMatrix(skinIndex.z)
                 + skinWeight.w * getBoneMatrix(skinIndex.w);
    skinMat = bindMatrixInverse * skinMat * bindMatrix;
    localPos = (skinMat * vec4(position, 1.0)).xyz;
#endif
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(localPos, 1.0);
}
