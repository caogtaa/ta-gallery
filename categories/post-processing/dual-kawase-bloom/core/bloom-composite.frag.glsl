#version 300 es
/*
 * Technique: Dual Kawase Bloom - Stage 4: Final Uber-Post Composite + AgX Tonemapping
 * Contract:
 *   Uniforms:
 *     - uSceneColor (sampler2D): Full-resolution Linear HDR scene color
 *     - uBloomTex   (sampler2D): Upsampled half-res Dual Kawase bloom texture
 *     - uIntensity  (float): Bloom energy contribution multiplier
 *     - uBloomOnly  (float): 1.0 = isolate bloom pyramid debug view
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uBloomTex;
uniform float uIntensity;
uniform float uBloomOnly;

out vec4 fragColor;

vec3 agxApprox(vec3 x) {
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return + 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

vec3 tonemapAgxSrgb(vec3 val) {
    const mat3 agxMat = mat3(
        0.84247906, 0.04232824, 0.04237565,
        0.07843360, 0.87846864, 0.07843360,
        0.07922375, 0.07916613, 0.87914297
    );
    const mat3 agxMatInv = mat3(
         1.19687901, -0.05289685, -0.05297164,
        -0.09802088,  1.15190313, -0.09804345,
        -0.09902974, -0.09896118,  1.15107367
    );
    val = agxMat * max(val, vec3(1e-6));
    val = clamp((log2(val) + 12.47393) / 16.5, 0.0, 1.0);
    val = agxMatInv * agxApprox(val);
    return clamp(val, 0.0, 1.0);
}

void main() {
    vec3 sceneHdr = texture(uSceneColor, vUv).rgb;
    vec3 bloomHdr = texture(uBloomTex, vUv).rgb * uIntensity;
    vec3 combined = mix(sceneHdr + bloomHdr, bloomHdr * 1.4, uBloomOnly);
    fragColor = vec4(tonemapAgxSrgb(combined), 1.0);
}
