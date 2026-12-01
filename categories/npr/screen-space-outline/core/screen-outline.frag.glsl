#version 300 es
/*
 * Technique: Screen-Space Depth & Normal Edge Detection (Roberts Cross) - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vUv               (vec2): [0, 1] screen UV
 *   Uniforms:
 *     - uSceneColor       (sampler2D): Stylized scene sRGB/linear color buffer
 *     - uSceneDepth       (highp sampler2D): Scene DEPTH_COMPONENT24 depth buffer ([0, 1])
 *     - uViewNormalMap    (sampler2D): Encoded view-space normal (rgb) + material ID (a)
 *     - uTexelSize        (vec2): 1.0 / sceneTargetResolution
 *     - uCameraNear/Far   (float): Perspective camera planes for exact depth linearization
 *     - uOutlineThickness (float): Sampling kernel span in pixels
 *     - uDepthThreshold   (float): Relative linear depth sensitivity
 *     - uNormalThreshold  (float): View-normal angle sensitivity
 *     - uGrazingScale     (float): Oblique view-angle depth threshold boost (prevents ground blackening!)
 *     - uOutlineOpacity   (float): Final ink blend weight [0, 1]
 *     - uDebugView        (int): 0=Final, 1=White-Paper Ink Only, 2=Depth Edges, 3=Normal Creases
 *   Outputs:
 *     - fragColor         (vec4): Composited screen-space outlined frame
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform highp sampler2D uSceneDepth;
uniform sampler2D uViewNormalMap;

uniform vec2 uTexelSize;
uniform float uCameraNear;
uniform float uCameraFar;
uniform float uOutlineThickness;
uniform float uDepthThreshold;
uniform float uNormalThreshold;
uniform float uGrazingScale;
uniform float uOutlineOpacity;
uniform int uDebugView;

out vec4 fragColor;

float linearizeDepth(float rawDepth) {
    if (rawDepth >= 0.9999) return uCameraFar;
    float ndcZ = rawDepth * 2.0 - 1.0;
    return (2.0 * uCameraNear * uCameraFar) / max(uCameraFar + uCameraNear - ndcZ * (uCameraFar - uCameraNear), 0.0001);
}

void main() {
    vec3 baseCol = texture(uSceneColor, vUv).rgb;

    float halfFloor = floor(uOutlineThickness * 0.5);
    float halfCeil = ceil(uOutlineThickness * 0.5);

    vec2 uv0 = clamp(vUv + vec2(-halfFloor, -halfFloor) * uTexelSize, 0.001, 0.999);
    vec2 uv1 = clamp(vUv + vec2( halfCeil,   halfCeil)  * uTexelSize, 0.001, 0.999);
    vec2 uv2 = clamp(vUv + vec2( halfCeil,  -halfFloor) * uTexelSize, 0.001, 0.999);
    vec2 uv3 = clamp(vUv + vec2(-halfFloor,  halfCeil)  * uTexelSize, 0.001, 0.999);

    float d0 = linearizeDepth(texture(uSceneDepth, uv0).r);
    float d1 = linearizeDepth(texture(uSceneDepth, uv1).r);
    float d2 = linearizeDepth(texture(uSceneDepth, uv2).r);
    float d3 = linearizeDepth(texture(uSceneDepth, uv3).r);

    vec4 nm0 = texture(uViewNormalMap, uv0);
    vec4 nm1 = texture(uViewNormalMap, uv1);
    vec4 nm2 = texture(uViewNormalMap, uv2);
    vec4 nm3 = texture(uViewNormalMap, uv3);

    vec3 n0 = nm0.rgb * 2.0 - 1.0;
    vec3 n1 = nm1.rgb * 2.0 - 1.0;
    vec3 n2 = nm2.rgb * 2.0 - 1.0;
    vec3 n3 = nm3.rgb * 2.0 - 1.0;

    // Grazing-angle depth threshold boost: avoids flat floor/wall false depth edges!
    float ndv = clamp(n0.z, 0.0, 1.0); // In view space, camera view vector ≈ (0, 0, +1)
    float grazing = smoothstep(0.45, 1.0, 1.0 - ndv);
    float minD = min(min(d0, d1), min(d2, d3));
    float depthThresh = uDepthThreshold * minD * (1.0 + grazing * uGrazingScale);

    float dd0 = d1 - d0;
    float dd1 = d3 - d2;
    float edgeDepth = sqrt(dd0 * dd0 + dd1 * dd1);
    float depthMask = smoothstep(depthThresh * 0.75, depthThresh * 1.25, edgeDepth);

    // Suppress normal crease detection on sky pixels (depth == far)
    float skyGuard = step(minD, uCameraFar * 0.95);
    vec3 dn0 = n1 - n0;
    vec3 dn1 = n3 - n2;
    float edgeNormal = sqrt(dot(dn0, dn0) + dot(dn1, dn1));
    float normalMask = smoothstep(uNormalThreshold * 0.75, uNormalThreshold * 1.25, edgeNormal) * skyGuard;

    // Distance fade keeps far background clean without clumping into black blobs
    float distFade = 1.0 - smoothstep(14.0, 28.0, minD);
    float edge = max(depthMask, normalMask) * distFade;

    vec3 inkCol = vec3(0.08, 0.07, 0.12);
    if (uDebugView == 1) {
        fragColor = vec4(mix(vec3(0.95, 0.94, 0.90), inkCol, edge), 1.0);
        return;
    }
    if (uDebugView == 2) {
        fragColor = vec4(mix(vec3(0.10, 0.12, 0.16), vec3(0.35, 0.85, 1.0), depthMask * distFade), 1.0);
        return;
    }
    if (uDebugView == 3) {
        fragColor = vec4(mix(vec3(0.10, 0.12, 0.16), vec3(1.0, 0.65, 0.35), normalMask * distFade), 1.0);
        return;
    }

    vec3 finalCol = mix(baseCol, inkCol, edge * uOutlineOpacity);
    fragColor = vec4(finalCol, 1.0);
}
