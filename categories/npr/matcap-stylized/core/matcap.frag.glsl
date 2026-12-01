#version 300 es
/*
 * Technique: Stylized MatCap (View-Space Spherical Lighting) - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vWorldPos, vViewPos, vViewNormal, vUv
 *   Uniforms:
 *     - uMatCapTex         (sampler2D): 2D spherical MatCap lighting LUT
 *     - uBaseMap           (sampler2D): Object diffuse texture (1x1 white if untextured)
 *     - uAlbedo            (vec3): Linear base tint
 *     - uIsGround          (float): 1.0 for courtyard plaza floor (draws meter grid)
 *     - uMatCapScale       (float): UV radius scale (~0.485 to avoid border dark bleed)
 *     - uAlbedoBlend       (float): Mix between pure MatCap (0.0) and Albedo-modulated MatCap (1.0)
 *     - uUsePerspectiveFix (float): 1.0 = view-ray reflection correction, 0.0 = raw viewNormal.xy
 *     - uMatCapStrength    (float): Lighting brightness multiplier
 *   Outputs:
 *     - fragColor          (vec4): sRGB stylized MatCap output (note: ignores uLightDir!)
 * Precision Notes:
 *   - MatCap lookup & blending run safely in mediump (half on mobile GPUs).
 */
precision mediump float;

in highp vec3 vWorldPos;
in vec3 vViewPos;
in vec3 vViewNormal;
in vec2 vUv;

uniform sampler2D uMatCapTex;
uniform sampler2D uBaseMap;
uniform vec3 uAlbedo;
uniform float uIsGround;
uniform float uMatCapScale;
uniform float uAlbedoBlend;
uniform float uUsePerspectiveFix;
uniform float uMatCapStrength;

out vec4 fragColor;

float plazaGrid(highp vec2 p) {
    highp vec2 g = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(0.0001));
    return 1.0 - min(min(g.x, g.y), 1.0);
}

void main() {
    vec3 N = normalize(vViewNormal);

    // Raw orthographic-assumption MatCap UV
    vec2 rawUv = N.xy * uMatCapScale + 0.5;

    // Perspective-corrected spherical cap UV (prevents highlight skew near screen corners)
    vec3 V = normalize(-vViewPos);
    vec3 viewUp = vec3(0.0, 1.0, 0.0);
    vec3 side = normalize(cross(viewUp, V));
    vec3 up = cross(V, side);
    vec2 perspUv = vec2(dot(N, side), dot(N, up)) * uMatCapScale + 0.5;

    vec2 matcapUv = mix(rawUv, perspUv, uUsePerspectiveFix);
    vec3 matcapLight = texture(uMatCapTex, clamp(matcapUv, 0.01, 0.99)).rgb;

    vec3 albedo = uAlbedo * texture(uBaseMap, vUv).rgb;
    if (uIsGround > 0.5) {
        float g = plazaGrid(vWorldPos.xz);
        albedo = mix(albedo, albedo * 0.85, g * 0.45);
    }

    vec3 linearCol = mix(matcapLight, albedo * matcapLight * uMatCapStrength, uAlbedoBlend);
    vec3 srgb = pow(max(linearCol, vec3(0.0)), vec3(1.0 / 2.2));
    fragColor = vec4(srgb, 1.0);
}
