#version 300 es
/*
 * Technique: Percentage-Closer Soft Shadows (PCSS) - Main Lit Receiver Fragment Shader
 * Contract:
 *   Inputs:
 *     - vWorldPos          (vec3): Surface world position (highp)
 *     - vWorldNormal       (vec3): World-space surface normal
 *   Uniforms:
 *     - uShadowMap         (highp sampler2D): RAW depth map (DEPTH_COMPONENT24, NOT hardware PCF compare sampler!)
 *     - uLightViewProj     (mat4): Orthographic directional light view-projection matrix
 *     - uLightDir          (vec3): Normalized vector pointing toward directional light
 *     - uShadowTexelSize   (float): 1.0 / shadowMapResolution
 *     - uFrustumWorldSize  (float): Orthographic frustum width/height in world units
 *     - uFrustumDepthSpan  (float): Orthographic frustum (far - near) in world units
 *     - uLightSize         (float): Effective angular light size controlling penumbra widening
 *     - uMaxBlockerDistance(float): Largest receiver->blocker distance along the light ray (world units)
 *     - uNormalBias        (float): Normal offset bias in shadow texel units
 *     - uDepthBias         (float): Slope-scaled base depth bias in [0, 1] depth space
 *     - uBlockerSamples    (int): Number of Blocker Search taps (8..24)
 *     - uPcfSamples        (int): Number of variable-radius PCF taps (12..32)
 *     - uShadowStrength    (float): Direct light occlusion strength [0, 1]
 *   Outputs:
 *     - fragColor          (vec4): Lit sRGB surface color with contact-hardening soft shadows
 * Precision Notes:
 *   - Blocker depth accumulation & receiver depth comparison MUST remain highp (FP32).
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
uniform float uLightSize;
uniform float uMaxBlockerDistance;
uniform float uNormalBias;
uniform float uDepthBias;
uniform int uBlockerSamples;
uniform int uPcfSamples;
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
const int MAX_BLOCKER_TAPS = 24;
const int MAX_PCF_TAPS = 32;
// Largest receiver slope (tan of the angle between surface and light plane) the
// receiver-plane gradient is allowed to represent (~83 degrees).
const float MAX_RECEIVER_SLOPE = 8.0;
// Hard ceiling for the filter / search radius in UV space. ~1.6 world units on the
// 19-unit shadow-gym frustum; beyond this a 24-tap disk degenerates into pure noise.
const float MAX_FILTER_UV_CAP = 0.085;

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
 * This is mandatory for PCSS, not optional: the Blocker Search radius reaches tens of
 * texels, far beyond what any static bias can cover. Without it every receiver that is
 * itself a caster (ramp, stairs, pillars, curved meshes) reports its own up-slope
 * surface as a blocker, which kills the Early-Out, pollutes avgBlockerDepth and then
 * self-shadows the lit face in the variable-radius PCF stage.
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

float evaluatePcssShadow(vec3 worldPos, vec3 N, vec3 L) {
    float ndotl = clamp(dot(N, L), 0.0, 1.0);
    float texelWorld = uFrustumWorldSize * uShadowTexelSize;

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
    float rotation = interleavedGradientNoise(gl_FragCoord.xy) * (2.0 * PI);

    // Largest penumbra we intend to resolve = uMaxBlockerDistance * uLightSize (world).
    // The Blocker Search radius is tied to it, so the Early-Out boundary can never
    // cut the penumbra short (searchRadius >= filterRadius by construction).
    float maxFilterUv = clamp(uMaxBlockerDistance * uLightSize / uFrustumWorldSize,
                              4.0 * uShadowTexelSize, MAX_FILTER_UV_CAP);
    float searchRadiusUv = maxFilterUv;
    int blockerTaps = clamp(uBlockerSamples, 4, MAX_BLOCKER_TAPS);

    float blockerDepthSum = 0.0;
    int blockerCount = 0;

    // Stage 1: Blocker Search (raw depth lookup, receiver-plane aware)
    for (int i = 0; i < MAX_BLOCKER_TAPS; ++i) {
        if (i >= blockerTaps) break;
        vec2 offset = vogelDiskSample(i, blockerTaps, rotation) * searchRadiusUv;
        float sampleDepth = texture(uShadowMap, shadowCoord.xy + offset).r;
        float tapDepth = compareDepth + dot(offset, dzduv);
        if (sampleDepth < tapDepth) {
            blockerDepthSum += sampleDepth;
            blockerCount++;
        }
    }

    // Early-out when no occluder is found in search region
    if (blockerCount == 0) {
        return 1.0;
    }

    // Stage 2: Penumbra Size Estimation (linear depth difference for orthographic light)
    float avgBlockerDepth = blockerDepthSum / float(blockerCount);
    float receiverToBlockerWorld = max(shadowCoord.z - avgBlockerDepth, 0.0) * uFrustumDepthSpan;
    float penumbraWorld = receiverToBlockerWorld * uLightSize;

    // Minimum radius must exceed one texel: the depth map is NEAREST-filtered, so a
    // sub-texel disk collapses to a single point sample and contact hardening turns
    // into aliased stair-steps instead of a crisp edge.
    float minFilterUv = 1.5 * uShadowTexelSize;
    float filterRadiusUv = clamp(penumbraWorld / uFrustumWorldSize, minFilterUv, maxFilterUv);

    // Stage 3: Variable-Radius Rotated PCF (phase-shifted rotation prevents resonance with Stage 1)
    int pcfTaps = clamp(uPcfSamples, 4, MAX_PCF_TAPS);
    float pcfRotation = rotation + 1.5707963;
    float litSum = 0.0;

    for (int i = 0; i < MAX_PCF_TAPS; ++i) {
        if (i >= pcfTaps) break;
        vec2 offset = vogelDiskSample(i, pcfTaps, pcfRotation) * filterRadiusUv;
        float sampleDepth = texture(uShadowMap, shadowCoord.xy + offset).r;
        float tapDepth = compareDepth + dot(offset, dzduv);
        litSum += (tapDepth <= sampleDepth) ? 1.0 : 0.0;
    }

    return litSum / float(pcfTaps);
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

    float shadowVisibility = evaluatePcssShadow(vWorldPos, N, L);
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
