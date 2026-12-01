#version 300 es
/*
 * Technique: Screen-Space Depth & ShadowMap Volumetric Raymarching - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vUv              (vec2): [0, 1] screen UV
 *   Uniforms:
 *     - uSceneColor      (sampler2D): Linear scene color render target
 *     - uSceneDepth      (highp sampler2D): Scene DEPTH_COMPONENT24 depth buffer ([0, 1], sky = 1.0)
 *     - uShadowMap       (highp sampler2D): Directional light DEPTH_COMPONENT24 shadow map
 *     - uInvViewProj     (mat4): Inverse camera view-projection matrix
 *     - uLightViewProj   (mat4): Orthographic directional light view-projection matrix
 *     - uCameraPos       (vec3): Camera world position
 *     - uLightDir        (vec3): Normalized vector pointing toward directional light
 *     - uStepCount       (int): Raymarch steps per pixel (16..64)
 *     - uMaxFogDistance  (float): Maximum raymarch distance in meters
 *     - uFogDensity      (float): Base volumetric density at uFogBaseHeight
 *     - uFogBaseHeight   (float): Reference height y0 (meters)
 *     - uHeightFalloff   (float): Exponential height falloff slope
 *     - uAnisotropyG     (float): Henyey-Greenstein phase anisotropy [0, 0.88]
 *     - uSunIntensity    (float): Directional light in-scattering boost
 *     - uAmbientScatter  (float): Ambient sky/fog scattering multiplier inside shadows
 *     - uNoiseStrength   (float): Subtle 3D drifting mist modulation [0, 1]
 *     - uUseJitter       (float): 1.0 = enable IGN ray start jitter, 0.0 = disable (exposes banding!)
 *     - uTime            (float): Animation clock for drifting volumetric mist
 *     - uFogColor        (vec3): Linear ambient fog color
 *     - uSunScatterColor (vec3): Linear directional sun scattering color
 *   Outputs:
 *     - fragColor        (vec4): Tone-mapped sRGB composite with shadowed God Rays
 * Precision Notes:
 *   - World reconstruction, shadow coords, and Beer-Lambert integration stay highp (float).
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform highp sampler2D uSceneDepth;
uniform highp sampler2D uShadowMap;

uniform mat4 uInvViewProj;
uniform mat4 uLightViewProj;
uniform vec3 uCameraPos;
uniform vec3 uLightDir;

uniform int uStepCount;
uniform float uMaxFogDistance;
uniform float uFogDensity;
uniform float uFogBaseHeight;
uniform float uHeightFalloff;
uniform float uAnisotropyG;
uniform float uSunIntensity;
uniform float uAmbientScatter;
uniform float uNoiseStrength;
uniform float uUseJitter;
uniform float uTime;

uniform vec3 uFogColor;
uniform vec3 uSunScatterColor;

out vec4 fragColor;

const float PI = 3.14159265359;
const int MAX_STEPS = 64;

float interleavedGradientNoise(vec2 screenPos) {
    vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
    return fract(magic.z * fract(dot(screenPos, magic.xy)));
}

// Fast procedural 3D hash-free trigonometric mist modulation (zero extra 3D LUT asset)
float proceduralMistNoise(vec3 p) {
    float n1 = sin(p.x * 1.15 + sin(p.z * 0.92 + uTime * 0.35)) * cos(p.y * 1.35 + p.z * 0.65);
    float n2 = sin(p.x * 2.4 - p.z * 2.1 + uTime * 0.5) * cos(p.y * 2.2 - p.x * 1.3);
    return clamp(0.68 + 0.28 * n1 + 0.14 * n2, 0.25, 1.35);
}

float henyeyGreenstein(float cosTheta, float g) {
    float g2 = g * g;
    float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
    return (1.0 - g2) / (4.0 * PI * pow(denom, 1.5));
}

float sampleLightVisibility(vec3 worldPos) {
    vec4 lc = uLightViewProj * vec4(worldPos, 1.0);
    vec3 sc = (lc.xyz / lc.w) * 0.5 + 0.5;
    if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) {
        return 1.0;
    }
    float mapDepth = texture(uShadowMap, sc.xy).r;
    return (sc.z - 0.0025 <= mapDepth) ? 1.0 : 0.0;
}

void main() {
    vec3 sceneLinear = texture(uSceneColor, vUv).rgb;
    float rawDepth = texture(uSceneDepth, vUv).r;

    // Reconstruct world position from depth buffer (OpenGL NDC z in [-1, 1])
    vec4 ndc = vec4(vUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
    vec4 worldH = uInvViewProj * ndc;
    vec3 worldPos = worldH.xyz / worldH.w;

    vec3 rayVec = worldPos - uCameraPos;
    float surfaceDist = length(rayVec);
    vec3 rayDir = rayVec / max(surfaceDist, 0.0001);

    // Sky pixels (depth >= 0.9999) march to max volumetric distance so shafts shine across open sky
    bool isSky = rawDepth >= 0.9999;
    float marchDist = isSky ? uMaxFogDistance : min(surfaceDist, uMaxFogDistance);

    int steps = clamp(uStepCount, 8, MAX_STEPS);
    float stepLen = marchDist / float(steps);
    float jitter = mix(0.5, interleavedGradientNoise(gl_FragCoord.xy), uUseJitter);

    vec3 L = normalize(uLightDir);
    float cosTheta = dot(rayDir, L);
    // Normalize HG phase mildly so ambient + sun balance stays intuitive across g values
    float phase = henyeyGreenstein(cosTheta, clamp(uAnisotropyG, 0.0, 0.88)) * 4.0 * PI;

    vec3 accumScattering = vec3(0.0);
    float transmittance = 1.0;

    for (int i = 0; i < MAX_STEPS; ++i) {
        if (i >= steps) break;
        float t = (float(i) + jitter) * stepLen;
        vec3 samplePos = uCameraPos + rayDir * t;

        float hArg = clamp(-uHeightFalloff * (samplePos.y - uFogBaseHeight), -20.0, 4.0);
        float baseDensity = uFogDensity * exp(hArg);
        float noiseMod = mix(1.0, proceduralMistNoise(samplePos * 0.14), uNoiseStrength);
        float density = baseDensity * noiseMod;

        float vis = sampleLightVisibility(samplePos);
        vec3 ambientTerm = uFogColor * uAmbientScatter;
        vec3 sunTerm = uSunScatterColor * (phase * uSunIntensity * vis);
        vec3 stepScattering = (ambientTerm + sunTerm) * density;

        float extinction = max(density * 1.15, 1e-5);
        float stepTrans = exp(-extinction * stepLen);

        // Energy-conserving analytical slice integration (Frostbite / Hillaire 2015)
        vec3 sliceIntegral = (stepScattering - stepScattering * stepTrans) / extinction;
        accumScattering += transmittance * sliceIntegral;
        transmittance *= stepTrans;

        if (transmittance < 0.01) break;
    }

    vec3 finalLinear = sceneLinear * transmittance + accumScattering;
    vec3 mapped = finalLinear / (finalLinear + vec3(1.0));
    vec3 srgb = pow(max(mapped * 1.32, vec3(0.0)), vec3(1.0 / 2.2));
    fragColor = vec4(srgb, 1.0);
}
