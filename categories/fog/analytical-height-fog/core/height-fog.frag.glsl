#version 300 es
/*
 * Technique: Analytical Exponential Height Fog - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vWorldPos        (vec3): Surface world position (highp)
 *     - vWorldNormal     (vec3): World-space normal
 *     - vVertexColor     (vec3): Terrain/object vertex tint
 *   Uniforms:
 *     - uCameraPos       (vec3): Camera world position
 *     - uLightDir        (vec3): Normalized vector pointing toward directional sun
 *     - uFogDensity      (float): Base fog density at uFogBaseHeight
 *     - uFogBaseHeight   (float): Reference world altitude y0 (meters)
 *     - uHeightFalloff   (float): Exponential vertical falloff rate b (> 0)
 *     - uMaxOpacity      (float): Upper cap on fog opacity [0, 1]
 *     - uFogColor        (vec3): Base fog in-scattering color (linear)
 *     - uSunScatterColor (vec3): Directional sun glow color (linear)
 *     - uSunInscatter    (float): Directional forward-scattering intensity
 *   Outputs:
 *     - fragColor        (vec4): Tone-mapped sRGB output with closed-form height fog
 * Precision Notes:
 *   - Height exponential arguments & Taylor singularity guard MUST remain highp (float) to avoid FP16 Inf/NaN.
 */
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vVertexColor;
in vec2 vUv;

uniform vec3 uCameraPos;
uniform vec3 uLightDir;
uniform float uFogDensity;
uniform float uFogBaseHeight;
uniform float uHeightFalloff;
uniform float uMaxOpacity;
uniform vec3 uFogColor;
uniform vec3 uSunScatterColor;
uniform float uSunInscatter;

// Shared fog-valley surface lighting uniforms
uniform vec3 uAlbedo;
uniform sampler2D uMap;
uniform float uUseMap;
uniform vec3 uSunLightColor;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;

out vec4 fragColor;

float computeAnalyticalHeightFog(vec3 camPos, vec3 worldPos) {
    vec3 viewVec = worldPos - camPos;
    float dist = length(viewVec);
    float deltaY = viewVec.y;

    float camExpArg = clamp(-uHeightFalloff * (camPos.y - uFogBaseHeight), -40.0, 20.0);
    float densityAtCam = uFogDensity * exp(camExpArg);

    // Closed-form integral factor (1 - exp(-x)) / x with Taylor fallback near horizon (x ≈ 0)
    float x = clamp(uHeightFalloff * deltaY, -40.0, 40.0);
    float integralFactor = (abs(x) > 1e-4)
        ? ((1.0 - exp(-x)) / x)
        : (1.0 - 0.5 * x + (x * x) * 0.16666667);

    float opticalDepth = max(densityAtCam * dist * integralFactor, 0.0);
    return min(1.0 - exp(-opticalDepth), uMaxOpacity);
}

void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uLightDir);
    float ndotl = max(dot(N, L), 0.0);

    vec3 albedo = uAlbedo * vVertexColor * mix(vec3(1.0), texture(uMap, vUv).rgb, uUseMap);
    vec3 hemi = mix(uSkyZenith * 0.45, uSkyHorizon * 0.55, N.y * 0.5 + 0.5);
    vec3 litLinear = albedo * (hemi * 0.65 + uSunLightColor * ndotl * 1.15);

    vec3 viewDir = normalize(vWorldPos - uCameraPos);
    float fogFactor = computeAnalyticalHeightFog(uCameraPos, vWorldPos);

    // Unoccluded directional Mie-like sun glow (exposes lack of volumetric shadowing vs Raymarched/Froxel)
    float cosTheta = max(dot(viewDir, L), 0.0);
    float sunGlow = pow(cosTheta, 7.0) * uSunInscatter;
    vec3 fogTint = mix(uFogColor, uSunScatterColor, clamp(sunGlow, 0.0, 1.0));

    vec3 finalLinear = mix(litLinear, fogTint, fogFactor);
    vec3 mapped = finalLinear / (finalLinear + vec3(1.0));
    vec3 srgb = pow(max(mapped * 1.32, vec3(0.0)), vec3(1.0 / 2.2));
    fragColor = vec4(srgb, 1.0);
}
