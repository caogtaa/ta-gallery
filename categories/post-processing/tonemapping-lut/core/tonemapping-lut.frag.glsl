#version 300 es
/*
 * Technique: HDR Tonemapping (Linear / Reinhard / ACES / AgX / PBR Neutral) & 3D Strip LUT - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vUv          (vec2): [0, 1] screen UV
 *   Uniforms:
 *     - uSceneColor  (sampler2D): Linear HDR scene color (RGBA16F, radiance 0..20+)
 *     - uLutTex      (sampler2D): 16x16x16 3D LUT packed as 256x16 2D horizontal strip (LinearFilter)
 *     - uTonemapMode (int): 0=None(Clip), 1=Reinhard, 2=ACES Filmic, 3=AgX, 4=Khronos PBR Neutral
 *     - uExposureEV  (float): Photographic exposure compensation in stops (EV)
 *     - uLutStrength (float): Blend weight of 3D LUT color grading [0, 1]
 *     - uVignette    (float): Subtle lens vignette darkening [0, 0.8]
 *   Outputs:
 *     - fragColor    (vec4): Display-ready sRGB output
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uLutTex;
uniform int uTonemapMode;
uniform float uExposureEV;
uniform float uLutStrength;
uniform float uVignette;

out vec4 fragColor;

// 1. Reinhard Extended
vec3 tonemapReinhard(vec3 c) {
    return c / (vec3(1.0) + c);
}

// 2. ACES Filmic (Stephen Hill / BakingLab RRT+ODT analytical fit)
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

// 3. AgX Minimal (Troy Sobotka / Benjamín E. 6th-order polynomial approximation; returns sRGB-encoded [0,1])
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

// 4. Khronos PBR Neutral (faithful low/mid albedo color, smooth highlight compression)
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

// Sample 16x16x16 3D LUT packed into 256x16 2D strip with strict half-texel slice clamping
vec3 applyStripLut16(vec3 srgbCol) {
    const float N = 16.0;
    const float maxIdx = N - 1.0;
    vec3 c = clamp(srgbCol, 0.0, 1.0);

    float bCoord = c.b * maxIdx;
    float s0 = floor(bCoord);
    float s1 = min(s0 + 1.0, maxIdx);
    float fracB = fract(bCoord);

    // Half-texel inset within each 16px slice prevents red=1 from bleeding into next blue slice!
    float localU = (c.r * maxIdx + 0.5) / N;
    float v = (c.g * maxIdx + 0.5) / N;

    vec3 col0 = texture(uLutTex, vec2((s0 + localU) / N, v)).rgb;
    vec3 col1 = texture(uLutTex, vec2((s1 + localU) / N, v)).rgb;
    return mix(col0, col1, fracB);
}

void main() {
    vec3 hdr = texture(uSceneColor, vUv).rgb * exp2(uExposureEV);

    // Subtle film vignette (folded into Uber-Post at near-zero cost)
    vec2 centered = vUv * 2.0 - 1.0;
    float vig = 1.0 - dot(centered, centered) * 0.28 * uVignette;
    hdr *= max(vig, 0.15);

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
    fragColor = vec4(graded, 1.0);
}
