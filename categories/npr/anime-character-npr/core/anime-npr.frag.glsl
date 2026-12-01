#version 300 es
/*
 * Technique: Modern Anime Character NPR (Depth-Offset Crisp Rim & Hair Specular) - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vWorldPos, vWorldNormal, vViewNormal, vUv
 *   Uniforms:
 *     - uSceneDepth     (highp sampler2D): Scene Depth Prepass DEPTH_COMPONENT24 ([0, 1])
 *     - uBaseMap        (sampler2D): Character / prop diffuse texture
 *     - uViewportOrigin (vec2): Current viewport origin in physical framebuffer pixels
 *     - uViewportSize   (vec2): Current viewport dimensions in physical framebuffer pixels
 *     - uCameraNear/Far (float): Perspective camera planes for exact depth linearization
 *     - uRimMode        (int): 1 = Screen-Space Depth-Offset Crisp Rim, 0 = Classic Fresnel (comparison)
 *     - uRimPixelWidth  (float): Crisp rim width in logical screen pixels
 *     - uDepthThreshold (float): Linear eye-depth jump (meters) required to trigger rim edge
 *     - uRimIntensity   (float): Rim highlight brightness
 *     - uShadowThreshold(float): Anime cel terminator center
 *     - uHairSpecPower  (float): Stylized hair/upper-silhouette specular highlight intensity
 *   Outputs:
 *     - fragColor       (vec4): sRGB modern anime shaded output
 */
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vViewNormal;
in vec2 vUv;

uniform highp sampler2D uSceneDepth;
uniform sampler2D uBaseMap;
uniform vec3 uAlbedo;
uniform float uIsGround;
uniform float uIsCharacter;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform vec3 uSunColor;

uniform vec2 uViewportOrigin;
uniform vec2 uViewportSize;
uniform float uPixelRatio;
uniform float uCameraNear;
uniform float uCameraFar;

uniform int uRimMode;
uniform float uRimPixelWidth;
uniform float uDepthThreshold;
uniform float uRimIntensity;
uniform float uShadowThreshold;
uniform float uHairSpecPower;

out vec4 fragColor;

float linearizeDepth(float rawDepth, float nearP, float farP) {
    float ndcZ = rawDepth * 2.0 - 1.0;
    return (2.0 * nearP * farP) / max(farP + nearP - ndcZ * (farP - nearP), 0.0001);
}

float plazaGrid(vec2 p) {
    vec2 g = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(0.0001));
    return 1.0 - min(min(g.x, g.y), 1.0);
}

void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 VN = normalize(vViewNormal);
    vec3 L = normalize(uLightDir);
    vec3 V = normalize(uCameraPos - vWorldPos);

    vec3 albedo = uAlbedo * texture(uBaseMap, vUv).rgb;
    if (uIsGround > 0.5) {
        float g = plazaGrid(vWorldPos.xz);
        albedo = mix(albedo, albedo * 0.86, g * 0.42);
    }

    // Smooth face/character-friendly anime ramp (softer terminator on character skin/fabric)
    float ndl = dot(N, L);
    float halfL = ndl * 0.5 + 0.5;
    float feather = mix(0.032, 0.055, uIsCharacter);
    float aaFeather = max(feather, fwidth(halfL) * 1.25);

    float litMask = smoothstep(uShadowThreshold - aaFeather, uShadowThreshold + aaFeather, halfL);
    float deepMask = smoothstep(uShadowThreshold - 0.22 - aaFeather, uShadowThreshold - 0.22 + aaFeather, halfL);

    // Warm peach terminator SSS tint (classic Genshin / Star Rail skin & fabric warmth)
    float sssBand = clamp(1.0 - abs(halfL - uShadowThreshold) * 6.5, 0.0, 1.0);
    vec3 shadowCol = vec3(0.56, 0.58, 0.78);
    vec3 midCol = vec3(0.76, 0.74, 0.86);
    vec3 rampLight = mix(shadowCol, mix(midCol, uSunColor, litMask), deepMask);
    rampLight += vec3(1.0, 0.62, 0.52) * sssBand * mix(0.08, 0.22, uIsCharacter);

    vec3 lit = albedo * rampLight;

    // Stylized Anisotropic Hair Angel-Ring Specular on upper character silhouette (y > 1.15m)
    if (uIsCharacter > 0.5) {
        float headMask = smoothstep(1.12, 1.38, vWorldPos.y);
        vec3 H = normalize(L + V);
        // Shift normal slightly upward to mimic combed vertical hair strands
        vec3 shiftedN = normalize(N + vec3(0.0, 0.35, 0.0));
        float ringSin = sqrt(max(1.0 - dot(shiftedN, H) * dot(shiftedN, H), 0.0));
        float ringSpec = smoothstep(0.955, 0.982, ringSin) * litMask * headMask;
        lit += vec3(1.0, 0.96, 0.88) * ringSpec * uHairSpecPower;
    }

    // Rim Light: Screen-Space Depth-Offset Crisp Rim vs Classic Fresnel Rim
    float rimMask = 0.0;
    if (uIsGround < 0.5) {
        if (uRimMode == 1) {
            vec2 screenUv = (gl_FragCoord.xy - uViewportOrigin) / max(uViewportSize, vec2(1.0));
            float selfEyeZ = linearizeDepth(gl_FragCoord.z, uCameraNear, uCameraFar);
            float distScale = clamp(6.0 / max(selfEyeZ, 1.0), 0.45, 1.15);
            vec2 offsetDir = normalize(VN.xy + vec2(1e-5, 0.0));
            vec2 offsetUv = offsetDir * (uRimPixelWidth * uPixelRatio * distScale / max(uViewportSize, vec2(1.0)));
            vec2 sampleUv = clamp(screenUv + offsetUv, vec2(0.001), vec2(0.999));

            float neighborEyeZ = linearizeDepth(texture(uSceneDepth, sampleUv).r, uCameraNear, uCameraFar);
            float depthJump = neighborEyeZ - selfEyeZ;
            rimMask = smoothstep(uDepthThreshold, uDepthThreshold * 2.0, depthJump);
            rimMask *= smoothstep(-0.35, 0.25, ndl);
        } else {
            // Classic Fresnel fallback for direct comparison
            float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
            rimMask = smoothstep(0.42, 0.54, fres) * smoothstep(-0.25, 0.35, ndl);
        }
    }

    vec3 rimColor = mix(vec3(0.92, 0.96, 1.0), uSunColor, 0.55);
    lit += rimColor * rimMask * uRimIntensity;

    vec3 srgb = pow(max(lit, vec3(0.0)), vec3(1.0 / 2.2));
    fragColor = vec4(srgb, 1.0);
}
