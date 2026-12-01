#version 300 es
/*
 * Technique: Anisotropic Kuwahara - Pass 2: Smoothed Structure Tensor Fragment Shader
 * Contract:
 *   Inputs:
 *     - vUv         (vec2): [0, 1] screen UV
 *   Uniforms:
 *     - uSceneColor (sampler2D): Captured scene color
 *     - uTexelSize  (vec2): 1.0 / targetResolution
 *   Outputs:
 *     - fragColor   (vec4): rg = (cosPhi, sinPhi) * 0.5 + 0.5, b = anisotropy [0,1], a = edgeMag [0,1]
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform vec2 uTexelSize;

out vec4 fragColor;

vec3 computeLocalTensor(vec2 uv) {
    vec2 d = uTexelSize;
    vec3 cTL = texture(uSceneColor, uv + vec2(-d.x,  d.y)).rgb;
    vec3 cT  = texture(uSceneColor, uv + vec2( 0.0,  d.y)).rgb;
    vec3 cTR = texture(uSceneColor, uv + vec2( d.x,  d.y)).rgb;
    vec3 cL  = texture(uSceneColor, uv + vec2(-d.x,  0.0)).rgb;
    vec3 cR  = texture(uSceneColor, uv + vec2( d.x,  0.0)).rgb;
    vec3 cBL = texture(uSceneColor, uv + vec2(-d.x, -d.y)).rgb;
    vec3 cB  = texture(uSceneColor, uv + vec2( 0.0, -d.y)).rgb;
    vec3 cBR = texture(uSceneColor, uv + vec2( d.x, -d.y)).rgb;

    vec3 gx = (-cTL - 2.0 * cL - cBL + cTR + 2.0 * cR + cBR) * 0.25;
    vec3 gy = (-cBL - 2.0 * cB - cBR + cTL + 2.0 * cT + cTR) * 0.25;

    return vec3(dot(gx, gx), dot(gy, gy), dot(gx, gy)); // (E, G, F)
}

void main() {
    // 3x3 Gaussian-weighted smoothing of the raw structure tensor to stabilize brush flow angle
    vec3 tensor = vec3(0.0);
    float wSum = 0.0;
    for (int y = -1; y <= 1; ++y) {
        for (int x = -1; x <= 1; ++x) {
            float w = (x == 0 && y == 0) ? 4.0 : ((x == 0 || y == 0) ? 2.0 : 1.0);
            tensor += computeLocalTensor(vUv + vec2(float(x), float(y)) * uTexelSize * 1.5) * w;
            wSum += w;
        }
    }
    tensor /= wSum;

    float E = tensor.x;
    float G = tensor.y;
    float F = tensor.z;

    float disc = sqrt(max((E - G) * (E - G) + 4.0 * F * F, 0.0));
    float lambda1 = 0.5 * (E + G + disc);
    float lambda2 = 0.5 * (E + G - disc);

    vec2 tangent = vec2(lambda1 - E, -F);
    float phi = (dot(tangent, tangent) > 1e-8) ? atan(tangent.y, tangent.x) : 0.0;
    float aniso = clamp((lambda1 - lambda2) / max(lambda1 + lambda2, 1e-5), 0.0, 1.0);
    float edgeMag = clamp(sqrt(max(lambda1, 0.0)) * 2.2, 0.0, 1.0);

    fragColor = vec4(cos(phi) * 0.5 + 0.5, sin(phi) * 0.5 + 0.5, aniso, edgeMag);
}
