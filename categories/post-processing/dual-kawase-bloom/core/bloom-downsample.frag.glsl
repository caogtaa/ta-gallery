#version 300 es
/*
 * Technique: Dual Kawase Bloom - Stage 2: 5-Tap Dual Kawase Downsample
 */
precision mediump float;

in highp vec2 vUv;

uniform sampler2D uSrcTex;
uniform highp vec2 uTexelSize;

out vec4 fragColor;

void main() {
    highp vec2 d = uTexelSize;
    vec3 sum = texture(uSrcTex, vUv).rgb * 4.0;
    sum += texture(uSrcTex, vUv + vec2(-d.x, -d.y)).rgb;
    sum += texture(uSrcTex, vUv + vec2( d.x, -d.y)).rgb;
    sum += texture(uSrcTex, vUv + vec2(-d.x,  d.y)).rgb;
    sum += texture(uSrcTex, vUv + vec2( d.x,  d.y)).rgb;
    fragColor = vec4(sum * 0.125, 1.0);
}
