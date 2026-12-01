#version 300 es
/*
 * Technique: Dual Kawase Bloom - Stage 3: 8-Tap Tent Upsample + Energy-Conserving Scatter Blend
 */
precision mediump float;

in highp vec2 vUv;

uniform sampler2D uLowMipTex;
uniform sampler2D uHighMipTex;
uniform highp vec2 uLowTexelSize;
uniform float uScatter;

out vec4 fragColor;

void main() {
    highp vec2 d = uLowTexelSize;

    // 8-tap Dual Kawase / Tent upsample (4 cardinal weight 2 + 4 diagonal weight 1 -> / 12)
    vec3 up = vec3(0.0);
    up += texture(uLowMipTex, vUv + vec2(-d.x * 2.0,  0.0)).rgb;
    up += texture(uLowMipTex, vUv + vec2( d.x * 2.0,  0.0)).rgb;
    up += texture(uLowMipTex, vUv + vec2( 0.0, -d.y * 2.0)).rgb;
    up += texture(uLowMipTex, vUv + vec2( 0.0,  d.y * 2.0)).rgb;
    up += texture(uLowMipTex, vUv + vec2(-d.x, -d.y)).rgb * 2.0;
    up += texture(uLowMipTex, vUv + vec2( d.x, -d.y)).rgb * 2.0;
    up += texture(uLowMipTex, vUv + vec2(-d.x,  d.y)).rgb * 2.0;
    up += texture(uLowMipTex, vUv + vec2( d.x,  d.y)).rgb * 2.0;
    up *= (1.0 / 12.0);

    vec3 high = texture(uHighMipTex, vUv).rgb;
    vec3 merged = mix(high, up, clamp(uScatter, 0.0, 0.96));
    fragColor = vec4(merged, 1.0);
}
