#version 300 es
/*
 * Technique: Distance Linear / Exp / Exp2 Fog - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vWorldPos        (vec3): Surface world position (highp)
 *     - vWorldNormal     (vec3): World-space normal
 *     - vVertexColor     (vec3): Terrain/object vertex tint
 *   Uniforms:
 *     - uCameraPos       (vec3): Camera world position
 *     - uLightDir        (vec3): Normalized vector pointing toward directional sun
 *     - uFogMode         (int): 0 = Linear, 1 = Exp, 2 = Exp2
 *     - uFogDensity      (float): Exponential fog density
 *     - uFogStart        (float): Linear fog start distance (meters)
 *     - uFogEnd          (float): Linear fog full-occlusion distance (meters)
 *     - uFogColor        (vec3): Base horizon fog color (linear)
 *     - uSunScatterColor (vec3): Directional sun in-scattering tint (linear)
 *     - uSunInscatter    (float): Directional Mie-like tint strength [0, 1]
 *   Outputs:
 *     - fragColor        (vec4): Tone-mapped sRGB output with inline distance fog
 * Precision Notes:
 *   - World distance remains highp; fog factor & color mix safely downgrade to mediump (half).
 */
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vVertexColor;
in vec2 vUv;

uniform vec3 uCameraPos;
uniform vec3 uLightDir;
uniform int uFogMode;
uniform float uFogDensity;
uniform float uFogStart;
uniform float uFogEnd;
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

float computeDistanceFog(float dist) {
    if (uFogMode == 0) {
        return clamp((dist - uFogStart) / max(uFogEnd - uFogStart, 0.001), 0.0, 1.0);
    } else if (uFogMode == 1) {
        return 1.0 - exp(-dist * uFogDensity);
    } else {
        float f = dist * uFogDensity;
        return 1.0 - exp(-(f * f));
    }
}

void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uLightDir);
    float ndotl = max(dot(N, L), 0.0);

    vec3 albedo = uAlbedo * vVertexColor * mix(vec3(1.0), texture(uMap, vUv).rgb, uUseMap);
    vec3 hemi = mix(uSkyZenith * 0.45, uSkyHorizon * 0.55, N.y * 0.5 + 0.5);
    vec3 litLinear = albedo * (hemi * 0.65 + uSunLightColor * ndotl * 1.15);

    vec3 viewVec = vWorldPos - uCameraPos;
    float dist = length(viewVec);
    vec3 viewDir = viewVec / max(dist, 0.0001);

    float fogFactor = computeDistanceFog(dist);
    float sunAmt = pow(max(dot(viewDir, L), 0.0), 8.0);
    vec3 fogTint = mix(uFogColor, uSunScatterColor, sunAmt * uSunInscatter);

    vec3 finalLinear = mix(litLinear, fogTint, fogFactor);
    vec3 mapped = finalLinear / (finalLinear + vec3(1.0));
    vec3 srgb = pow(max(mapped * 1.32, vec3(0.0)), vec3(1.0 / 2.2));
    fragColor = vec4(srgb, 1.0);
}
