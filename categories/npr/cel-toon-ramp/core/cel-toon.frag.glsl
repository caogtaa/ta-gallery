#version 300 es
/*
 * Technique: Cel / Toon Ramp Shading - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vWorldPos, vWorldNormal, vUv
 *   Uniforms:
 *     - uBaseMap         (sampler2D): Diffuse albedo map (1x1 white if untextured)
 *     - uAlbedo          (vec3): Linear base tint
 *     - uIsGround        (float): 1.0 for courtyard plaza floor
 *     - uLightDir        (vec3): Normalized vector pointing toward directional light
 *     - uCameraPos       (vec3): Camera world position
 *     - uSunColor        (vec3): Warm key light tint (linear)
 *     - uShadowTint      (vec3): Cool hue-shifted shadow color multiplier (linear)
 *     - uBandCount       (int): Number of quantized shading bands (2..4)
 *     - uShadowThreshold (float): Half-Lambert terminator center [0.25, 0.75]
 *     - uFeather         (float): Smoothstep feather width (guarded by fwidth AA)
 *     - uSpecSize        (float): Stylized hard specular threshold size
 *     - uRimIntensity    (float): Fresnel rim strength [0, 1.2]
 *   Outputs:
 *     - fragColor        (vec4): sRGB cel-shaded color
 * Precision Notes:
 *   - Lighting ramp and Fresnel run cleanly in mediump (half on mobile).
 */
precision mediump float;

in highp vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;

uniform sampler2D uBaseMap;
uniform vec3 uAlbedo;
uniform float uIsGround;
uniform vec3 uLightDir;
uniform highp vec3 uCameraPos;
uniform vec3 uSunColor;
uniform vec3 uShadowTint;
uniform int uBandCount;
uniform float uShadowThreshold;
uniform float uFeather;
uniform float uSpecSize;
uniform float uRimIntensity;

out vec4 fragColor;

float plazaGrid(highp vec2 p) {
    highp vec2 g = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(0.0001));
    return 1.0 - min(min(g.x, g.y), 1.0);
}

void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uLightDir);
    vec3 V = normalize(vec3(uCameraPos - vWorldPos));

    vec3 albedo = uAlbedo * texture(uBaseMap, vUv).rgb;
    if (uIsGround > 0.5) {
        float g = plazaGrid(vWorldPos.xz);
        albedo = mix(albedo, albedo * 0.85, g * 0.45);
    }

    float ndl = dot(N, L);
    float halfL = ndl * 0.5 + 0.5;
    // Derivative-aware AA prevents hard-step terminator shimmer
    float aaFeather = max(uFeather, fwidth(halfL) * 1.25);

    float mainStep = smoothstep(uShadowThreshold - aaFeather, uShadowThreshold + aaFeather, halfL);
    float rampValue = mainStep;
    if (uBandCount >= 3) {
        float midStep = smoothstep(uShadowThreshold - 0.18 - aaFeather, uShadowThreshold - 0.18 + aaFeather, halfL);
        rampValue = mix(0.0, mix(0.46, 1.0, mainStep), midStep);
    }
    if (uBandCount >= 4) {
        float hiStep = smoothstep(uShadowThreshold + 0.22 - aaFeather, uShadowThreshold + 0.22 + aaFeather, halfL);
        rampValue = rampValue * 0.85 + hiStep * 0.15;
    }

    // Cool hue-shifted shadow + subtle warm terminator saturation bounce
    float terminatorBand = (1.0 - abs(halfL - uShadowThreshold) * 7.5);
    vec3 warmBounce = vec3(1.06, 0.94, 0.86) * clamp(terminatorBand, 0.0, 1.0) * 0.14;
    vec3 lightColor = mix(uShadowTint, uSunColor, rampValue) + warmBounce;
    vec3 lit = albedo * lightColor;

    // Stylized quantized Blinn-Phong highlight (suppressed on matte plaza floor)
    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float specCut = 1.0 - clamp(uSpecSize, 0.005, 0.35);
    float spec = smoothstep(specCut, specCut + 0.025, ndh) * mainStep * (1.0 - uIsGround);
    lit += uSunColor * spec * 0.42;

    // Classic view-dependent Fresnel rim (modulated by light direction)
    float ndv = max(dot(N, V), 0.0);
    float rimRaw = pow(1.0 - ndv, 3.2);
    float rimMask = smoothstep(0.42, 0.55, rimRaw) * smoothstep(-0.25, 0.35, ndl) * (1.0 - uIsGround);
    lit += mix(uSunColor, vec3(0.85, 0.94, 1.0), 0.35) * rimMask * uRimIntensity;

    vec3 srgb = pow(max(lit, vec3(0.0)), vec3(1.0 / 2.2));
    fragColor = vec4(srgb, 1.0);
}
