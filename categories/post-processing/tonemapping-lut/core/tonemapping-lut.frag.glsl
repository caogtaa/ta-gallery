#version 300 es
/*
 * Technique: Color Adjustment (X-PostProcessing-Library), HDR Tonemapping & 3D Strip LUT - Fragment Shader
 * References:
 *   - QianMo/X-PostProcessing-Library (Effects/ColorAdjustment*)
 *   - Stephen Hill ACES Fit / Troy Sobotka AgX / Khronos PBR Neutral
 * Contract:
 *   Inputs:
 *     - vUv             (vec2): [0, 1] screen UV
 *   Uniforms:
 *     - uSceneColor     (sampler2D): Linear HDR scene color (RGBA16F)
 *     - uLutTex         (sampler2D): 16x16x16 3D LUT packed as 256x16 2D strip
 *     - uTonemapMode    (int): 0=None(Clip), 1=Reinhard, 2=ACES Filmic, 3=AgX, 4=Khronos PBR Neutral
 *     - uColorAdjMode   (int): 0=Standard, 1=Bleach Bypass, 2=Lens Filter, 3=White Balance, 4=Technicolor, 5=Grayscale/Sepia
 *     - uExposureEV     (float): Photographic exposure compensation in stops (EV)
 *     - uContrast       (float): Perceptual contrast multiplier [0.5, 1.8]
 *     - uSaturation     (float): Perceptual saturation multiplier [0.0, 2.0]
 *     - uHueShift       (float): Hue rotation [-0.5, +0.5]
 *     - uAdjIntensity   (float): ColorAdjustment effect blend [0, 1]
 *     - uLutStrength    (float): 3D LUT blend weight [0, 1]
 *   Outputs:
 *     - fragColor       (vec4): Display-ready sRGB output
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uLutTex;
uniform int uTonemapMode;
uniform int uColorAdjMode;
uniform float uExposureEV;
uniform float uContrast;
uniform float uSaturation;
uniform float uHueShift;
uniform float uAdjIntensity;
uniform float uLutStrength;

out vec4 fragColor;

vec3 tonemapReinhard(vec3 c) {
    return c / (vec3(1.0) + c);
}

vec3 rrtAndOdtFit(vec3 v) {
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
}

vec3 tonemapACES(vec3 color) {
    const mat3 acesInput = mat3(
        0.59719, 0.07600, 0.02840,
        0.35458, 0.90834, 0.13383,
        0.04823, 0.01566, 0.83777
    );
    const mat3 acesOutput = mat3(
         1.60475, -0.10208, -0.00327,
        -0.53108,  1.10813, -0.07276,
        -0.07367, -0.00605,  1.07602
    );
    vec3 v = acesInput * color;
    v = rrtAndOdtFit(v);
    return clamp(acesOutput * v, 0.0, 1.0);
}

vec3 agxDefaultContrastApprox(vec3 x) {
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return + 15.5     * x4 * x2
           - 40.14    * x4 * x
           + 31.96    * x4
           - 6.868    * x2 * x
           + 0.4298   * x2
           + 0.1191   * x
           - 0.00232;
}

vec3 tonemapAgxSrgb(vec3 val) {
    const mat3 agxMat = mat3(
        0.842479062253094,  0.0423282422610123, 0.0423756549057051,
        0.0784335999999992, 0.878468636469772,  0.0784336,
        0.0792237451477643, 0.0791661274605434, 0.879142973793104
    );
    const mat3 agxMatInv = mat3(
         1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
        -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
        -0.0990297440797205, -0.0989611768448433,  1.15107367264116
    );
    const float minEv = -12.47393;
    const float maxEv = 4.026069;

    val = agxMat * max(val, vec3(1e-6));
    val = clamp((log2(val) - minEv) / (maxEv - minEv), 0.0, 1.0);
    val = agxDefaultContrastApprox(val);
    val = agxMatInv * val;
    return clamp(val, 0.0, 1.0);
}

vec3 tonemapPbrNeutral(vec3 color) {
    const float startCompression = 0.8 - 0.04;
    const float desaturation = 0.15;
    float x = min(color.r, min(color.g, color.b));
    float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    color -= offset;
    float peak = max(color.r, max(color.g, color.b));
    if (peak < startCompression) return clamp(color, 0.0, 1.0);
    float d = 1.0 - startCompression;
    float newPeak = 1.0 - d * d / (peak + d - startCompression);
    color *= newPeak / peak;
    float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
    return clamp(mix(color, vec3(newPeak), g), 0.0, 1.0);
}

vec3 applyStripLut16(vec3 srgbCol) {
    const float N = 16.0;
    const float maxIdx = N - 1.0;
    vec3 c = clamp(srgbCol, 0.0, 1.0);
    float bCoord = c.b * maxIdx;
    float s0 = floor(bCoord);
    float s1 = min(s0 + 1.0, maxIdx);
    float fracB = fract(bCoord);
    float localU = (c.r * maxIdx + 0.5) / N;
    float v = (c.g * maxIdx + 0.5) / N;
    vec3 col0 = texture(uLutTex, vec2((s0 + localU) / N, v)).rgb;
    vec3 col1 = texture(uLutTex, vec2((s1 + localU) / N, v)).rgb;
    return mix(col0, col1, fracB);
}

vec3 rotateHue(vec3 col, float shift) {
    const vec3 k = vec3(0.57735, 0.57735, 0.57735);
    float ang = shift * 6.2831853;
    float cosA = cos(ang);
    return col * cosA + cross(k, col) * sin(ang) + k * dot(k, col) * (1.0 - cosA);
}

vec3 applyXplColorAdjustment(vec3 srgb) {
    vec3 c = srgb;
    // Universal Contrast, Saturation & Hue Shift (XPL Contrast / Saturation / Hue)
    float luma = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(vec3(luma), c, uSaturation);
    c = (c - 0.5) * uContrast + 0.5;
    if (abs(uHueShift) > 0.001) {
        c = rotateHue(c, uHueShift);
    }
    c = clamp(c, 0.0, 1.0);

    if (uColorAdjMode == 1) {
        // XPL Bleach Bypass (high-contrast silver-retention overlay blend)
        float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        vec3 base = vec3(lum);
        vec3 lo = 2.0 * c * base;
        vec3 hi = 1.0 - 2.0 * (1.0 - c) * (1.0 - base);
        vec3 bypassed = mix(lo, hi, smoothstep(0.45, 0.55, lum));
        c = mix(c, bypassed, uAdjIntensity);
    } else if (uColorAdjMode == 2) {
        // XPL Lens Filter (warm amber photographic gel filter)
        vec3 filterTint = vec3(1.0, 0.78, 0.42);
        c = mix(c, c * filterTint * 1.18, uAdjIntensity);
    } else if (uColorAdjMode == 3) {
        // XPL White Balance (cool cyan shadows / warm golden highlights split-tone)
        vec3 balanced = c * vec3(1.12, 1.01, 0.86) + vec3(-0.02, 0.0, 0.04) * (1.0 - dot(c, vec3(0.333)));
        c = mix(c, clamp(balanced, 0.0, 1.0), uAdjIntensity);
    } else if (uColorAdjMode == 4) {
        // XPL Technicolor (classic two-strip red-cyan film process)
        vec3 tech = vec3(
            c.r * 1.15 - (c.g + c.b) * 0.12,
            (c.g + c.b) * 0.54,
            (c.g + c.b) * 0.58
        );
        c = mix(c, clamp(tech, 0.0, 1.0), uAdjIntensity);
    } else if (uColorAdjMode == 5) {
        // XPL Grayscale / Vintage Sepia
        float lum = dot(c, vec3(0.299, 0.587, 0.114));
        vec3 sepia = vec3(lum * 1.12, lum * 0.96, lum * 0.74);
        c = mix(c, clamp(sepia, 0.0, 1.0), uAdjIntensity);
    }
    return clamp(c, 0.0, 1.0);
}

void main() {
    vec3 hdr = texture(uSceneColor, vUv).rgb * exp2(uExposureEV);

    vec3 srgb;
    if (uTonemapMode == 0) {
        srgb = pow(clamp(hdr, 0.0, 1.0), vec3(1.0 / 2.2));
    } else if (uTonemapMode == 1) {
        srgb = pow(clamp(tonemapReinhard(hdr), 0.0, 1.0), vec3(1.0 / 2.2));
    } else if (uTonemapMode == 2) {
        srgb = pow(tonemapACES(hdr), vec3(1.0 / 2.2));
    } else if (uTonemapMode == 3) {
        srgb = tonemapAgxSrgb(hdr);
    } else {
        srgb = pow(tonemapPbrNeutral(hdr), vec3(1.0 / 2.2));
    }

    vec3 graded = mix(srgb, applyStripLut16(srgb), clamp(uLutStrength, 0.0, 1.0));
    graded = applyXplColorAdjustment(graded);
    fragColor = vec4(graded, 1.0);
}
