#version 300 es
/*
 * Technique: PCF ShadowMap (Rotated Vogel Disk) - Main Lit Receiver Fragment Shader
 * Contract:
 *   Inputs:
 *     - vWorldPos        (vec3): Surface world position (highp)
 *     - vWorldNormal     (vec3): Interpolated world normal
 *   Uniforms:
 *     - uShadowMap       (highp sampler2D): Orthographic shadow depth map (DEPTH_COMPONENT24, [0,1])
 *     - uLightViewProj   (mat4): Light view-projection matrix
 *     - uLightDir        (vec3): Normalized vector pointing toward directional light
 *     - uShadowTexelSize (float): 1.0 / shadowMapResolution
 *     - uFrustumWorldSize(float): World-space width/height of orthographic shadow frustum
 *     - uFrustumDepthSpan(float): Orthographic frustum (far - near) in world units
 *     - uNormalBias      (float): Normal offset bias in shadow texel units
 *     - uDepthBias       (float): Constant + slope base depth bias in [0, 1] depth space
 *     - uFilterRadius    (float): PCF disk radius in shadow texels
 *     - uSampleCount     (int): Number of Vogel Disk taps (4, 9, or 16)
 *     - uShadowStrength  (float): Direct light occlusion strength [0, 1]
 *   Outputs:
 *     - fragColor        (vec4): Lit sRGB surface color with filtered directional shadow
 * Precision Notes:
 *   - uShadowMap, lightClip, and shadowCoord MUST stay highp to prevent mobile depth acne.
 *   - Lighting color accumulation can downgrade to mediump (half in Unity HLSL).
 */
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;

uniform highp sampler2D uShadowMap;
uniform mat4 uLightViewProj;
uniform vec3 uLightDir;
uniform float uShadowTexelSize;
uniform float uFrustumWorldSize;
uniform float uFrustumDepthSpan;
uniform float uNormalBias;
uniform float uDepthBias;
uniform float uFilterRadius;
uniform int uSampleCount;
uniform float uShadowStrength;

// Shared surface lighting uniforms (matched across all techniques for seamless Split-Curtain A/B)
uniform vec3 uAlbedo;
uniform float uIsGround;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundBounce;

out vec4 fragColor;

const float PI = 3.14159265359;
const float GOLDEN_ANGLE = 2.399963229728653;
const int MAX_PCF_TAPS = 16;
// Largest receiver slope (tan of the angle between surface and light plane) the
// receiver-plane gradient is allowed to represent (~83 degrees).
const float MAX_RECEIVER_SLOPE = 8.0;

// Interleaved Gradient Noise (Jorge Jimenez, COD:AW) for low-discrepancy per-pixel rotation
float interleavedGradientNoise(vec2 screenPos) {
    vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
    return fract(magic.z * fract(dot(screenPos, magic.xy)));
}

vec2 vogelDiskSample(int index, int count, float phiOffset) {
    float r = sqrt((float(index) + 0.5) / float(count));
    float theta = float(index) * GOLDEN_ANGLE + phiOffset;
    return vec2(cos(theta), sin(theta)) * r;
}

/*
 * Receiver-plane depth gradient (Isidoro 2006): dz/duv of the receiving surface in
 * shadow-map UV space, recovered from screen-space derivatives of shadowCoord.
 *
 * Each PCF tap is then compared against the receiver plane's own depth at that tap
 * instead of the single centre depth. Without it, any tap that lands on the part of a
 * sloped receiver closer to the light reads as an occluder, so the filter radius is
 * limited to whatever the static bias can cover (~3 texels here) instead of the
 * user-selected radius.
 *
 * MUST be evaluated before any early-out: screen-space derivatives are undefined
 * inside non-uniform control flow.
 */
vec2 receiverPlaneDepthGradient(vec3 shadowCoord) {
    vec3 dx = dFdx(shadowCoord);
    vec3 dy = dFdy(shadowCoord);
    float det = dx.x * dy.y - dx.y * dy.x;
    if (abs(det) < 1e-12) {
        return vec2(0.0);
    }
    vec2 grad = vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det;
    // Clamp so silhouette pixels (2x2 quad straddling two surfaces) cannot explode.
    float maxGrad = MAX_RECEIVER_SLOPE * uFrustumWorldSize / uFrustumDepthSpan;
    return clamp(grad, vec2(-maxGrad), vec2(maxGrad));
}

float evaluatePcfShadow(vec3 worldPos, vec3 N, vec3 L) {
    float ndotl = clamp(dot(N, L), 0.0, 1.0);
    float texelWorld = uFrustumWorldSize * uShadowTexelSize;

    // Normal offset bias scales automatically with shadow map resolution
    vec3 biasedWorld = worldPos + N * (uNormalBias * texelWorld * (1.25 - ndotl * 0.75));
    vec4 lightClip = uLightViewProj * vec4(biasedWorld, 1.0);
    vec3 shadowCoord = (lightClip.xyz / lightClip.w) * 0.5 + 0.5;

    // Derivatives must be taken here, while control flow is still uniform.
    vec2 dzduv = receiverPlaneDepthGradient(shadowCoord);

    // Surfaces facing away from the light receive no direct light: skip every tap.
    if (ndotl <= 0.0) {
        return 1.0;
    }

    if (shadowCoord.x < 0.0 || shadowCoord.x > 1.0 ||
        shadowCoord.y < 0.0 || shadowCoord.y > 1.0 ||
        shadowCoord.z < 0.0 || shadowCoord.z > 1.0) {
        return 1.0;
    }

    float slopeBias = max(uDepthBias * (1.0 - ndotl), uDepthBias * 0.25);
    float compareDepth = shadowCoord.z - slopeBias;
    float radiusUv = uFilterRadius * uShadowTexelSize;
    float rotation = interleavedGradientNoise(gl_FragCoord.xy) * (2.0 * PI);

    int taps = clamp(uSampleCount, 1, MAX_PCF_TAPS);
    float litSum = 0.0;

    for (int i = 0; i < MAX_PCF_TAPS; ++i) {
        if (i >= taps) break;
        vec2 offset = vogelDiskSample(i, taps, rotation) * radiusUv;
        float mapDepth = texture(uShadowMap, shadowCoord.xy + offset).r;
        float tapDepth = compareDepth + dot(offset, dzduv);
        litSum += (tapDepth <= mapDepth) ? 1.0 : 0.0;
    }

    return litSum / float(taps);
}

float groundGrid(vec2 p) {
    vec2 grid = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(0.0001));
    float line = min(grid.x, grid.y);
    return 1.0 - min(line, 1.0);
}

void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uLightDir);
    float ndotl = max(dot(N, L), 0.0);

    float shadowVisibility = evaluatePcfShadow(vWorldPos, N, L);
    float directVisibility = mix(1.0 - uShadowStrength, 1.0, shadowVisibility);

    vec3 baseColor = uAlbedo;
    if (uIsGround > 0.5) {
        float g = groundGrid(vWorldPos.xz);
        baseColor = mix(baseColor, baseColor * 0.87, g * 0.45);
    }

    vec3 hemi = mix(uGroundBounce, uSkyColor, N.y * 0.5 + 0.5) * 0.40;
    vec3 direct = uSunColor * ndotl * 0.92 * directVisibility;
    vec3 linearCol = baseColor * (hemi + direct);
    vec3 srgb = pow(max(linearCol, vec3(0.0)), vec3(1.0 / 2.2));
    fragColor = vec4(srgb, 1.0);
}
