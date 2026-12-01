#version 300 es
/*
 * Technique: Dual Kawase Bloom - Stage 1: Soft-Knee Prefilter + Karis Average Firefly Guard
 * Contract:
 *   Uniforms:
 *     - uSrcTex    (sampler2D): Full-resolution Linear HDR scene color
 *     - uTexelSize (vec2): 1.0 / fullResolution
 *     - uThreshold (float): HDR luminance threshold
 *     - uSoftKnee  (float): Quadratic soft-knee width [0, 1]
 *     - uUseKaris  (float): 1.0 = enable Karis Average anti-firefly weighting
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSrcTex;
uniform vec2 uTexelSize;
uniform float uThreshold;
uniform float uSoftKnee;
uniform float uUseKaris;

out vec4 fragColor;

vec3 sanitizeHdr(vec3 c) {
    // Guard against NaN/Inf spreading across the entire mip pyramid!
    if (any(isnan(c)) || any(isinf(c))) return vec3(0.0);
    return clamp(c, vec3(0.0), vec3(65000.0));
}

vec3 extractBloom(vec3 c) {
    float br = max(c.r, max(c.g, c.b));
    float knee = uThreshold * uSoftKnee + 1e-5;
    float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
    soft = (soft * soft) / (4.0 * knee + 1e-5);
    float contrib = max(soft, br - uThreshold) / max(br, 1e-5);
    return c * contrib;
}

float karisWeight(vec3 c) {
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return 1.0 / (1.0 + luma);
}

void main() {
    vec2 d = uTexelSize;
    vec3 c0 = extractBloom(sanitizeHdr(texture(uSrcTex, vUv).rgb));
    vec3 c1 = extractBloom(sanitizeHdr(texture(uSrcTex, vUv + vec2(-d.x, -d.y)).rgb));
    vec3 c2 = extractBloom(sanitizeHdr(texture(uSrcTex, vUv + vec2( d.x, -d.y)).rgb));
    vec3 c3 = extractBloom(sanitizeHdr(texture(uSrcTex, vUv + vec2(-d.x,  d.y)).rgb));
    vec3 c4 = extractBloom(sanitizeHdr(texture(uSrcTex, vUv + vec2( d.x,  d.y)).rgb));

    if (uUseKaris > 0.5) {
        float w0 = karisWeight(c0) * 4.0;
        float w1 = karisWeight(c1);
        float w2 = karisWeight(c2);
        float w3 = karisWeight(c3);
        float w4 = karisWeight(c4);
        vec3 res = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3 + c4 * w4) / max(w0 + w1 + w2 + w3 + w4, 1e-5);
        fragColor = vec4(res, 1.0);
    } else {
        vec3 res = (c0 * 4.0 + c1 + c2 + c3 + c4) * 0.125;
        fragColor = vec4(res, 1.0);
    }
}
