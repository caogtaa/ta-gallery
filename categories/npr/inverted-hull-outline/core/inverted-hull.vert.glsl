#version 300 es
/*
 * Technique: Inverted Hull Backface Extrusion Outline - Vertex Shader
 * Contract:
 *   Inputs:
 *     - position      (vec3): Object-space vertex position
 *     - normal        (vec3): Hard/original vertex normal
 *     - aSmoothNormal (vec3): Pre-baked welded average smooth normal (prevents hard-edge cracking!)
 *     - uv            (vec2): Mesh UV (optional albedo tint sampling in fragment)
 *     - skinIndex/skinWeight (optional when USE_SKINNING defined)
 *   Uniforms:
 *     - uOutlineWidth     (float): Base extrusion width in world meters (~0.018)
 *     - uUseSmoothNormal  (float): 1.0 = welded smooth normal, 0.0 = raw normal (exposes corner split)
 *     - uDistanceAdaptive (float): 1.0 = clamped camera-distance scaling, 0.0 = fixed world width
 *   Outputs:
 *     - vUv               (vec2): Interpolated UV
 */
precision highp float;

in vec3 position;
in vec3 normal;
in vec3 aSmoothNormal;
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

uniform float uOutlineWidth;
uniform float uUseSmoothNormal;
uniform float uDistanceAdaptive;

out vec2 vUv;

void main() {
    vec3 localPos = position;
    vec3 extrudeN = normalize(mix(normal, aSmoothNormal, uUseSmoothNormal));

#ifdef USE_SKINNING
    mat4 skinMat = skinWeight.x * getBoneMatrix(skinIndex.x)
                 + skinWeight.y * getBoneMatrix(skinIndex.y)
                 + skinWeight.z * getBoneMatrix(skinIndex.z)
                 + skinWeight.w * getBoneMatrix(skinIndex.w);
    skinMat = bindMatrixInverse * skinMat * bindMatrix;
    localPos = (skinMat * vec4(position, 1.0)).xyz;
    extrudeN = normalize(mat3(skinMat) * extrudeN);
#endif

    // Extrude in view space with normalized world normal so armature scale (e.g. 0.01) never shrinks width
    vec4 worldPos = modelMatrix * vec4(localPos, 1.0);
    vec3 worldNormal = normalize(mat3(modelMatrix) * extrudeN);
    vec4 viewPos = viewMatrix * worldPos;
    vec3 viewNormal = normalize(mat3(viewMatrix) * worldNormal);

    float camDist = max(-viewPos.z, 0.5);
    float distScale = mix(1.0, clamp(camDist * 0.16, 0.55, 2.2), uDistanceAdaptive);
    float width = uOutlineWidth * distScale;

    viewPos.xyz += viewNormal * width;
    // Slight view-Z pullback avoids concave joint poke-through
    viewPos.z -= width * 0.35;

    vUv = uv;
    gl_Position = projectionMatrix * viewPos;
}
