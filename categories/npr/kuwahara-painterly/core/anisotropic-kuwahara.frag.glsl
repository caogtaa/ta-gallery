#version 300 es
/*
 * Technique: Generalized 8-Sector Anisotropic Kuwahara Oil & Watercolor Filter - Fragment Shader
 * Reference: Kyprianidis, Kang & Doellner (2009) "Image and Video Abstraction by Anisotropic Kuwahara Filtering"
 * Contract:
 *   Inputs:
 *     - vUv              (vec2): [0, 1] screen UV
 *   Uniforms:
 *     - uSceneColor      (sampler2D): Captured scene color
 *     - uTensorMap       (sampler2D): Pass 2 smoothed structure tensor (cosPhi, sinPhi, aniso, edgeMag)
 *     - uTexelSize       (vec2): 1.0 / targetResolution
 *     - uRadius          (int): Filter ellipse radius in pixels (2..7)
 *     - uSharpness       (float): Polynomial variance sharpness q (2..16)
 *     - uAnisotropyScale (float): Stroke elongation strength along edge tangent [0, 1.6]
 *     - uWatercolorEdge  (float): Pigment edge darkening strength [0, 0.9]
 *     - uPaperGrain      (float): Subtle procedural cold-press watercolor paper grain [0, 0.5]
 *   Outputs:
 *     - fragColor        (vec4): Painterly oil/watercolor filtered frame
 * Precision Notes:
 *   - 8-sector accumulators consume heavy registers; expected to warn/spill on low-end mobile GPUs!
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uTensorMap;
uniform vec2 uTexelSize;

uniform int uRadius;
uniform float uSharpness;
uniform float uAnisotropyScale;
uniform float uWatercolorEdge;
uniform float uPaperGrain;

out vec4 fragColor;

const int MAX_RADIUS = 7;
const float ZETA = 0.33;
const float ETA = 3.77; // Controls 8-sector polynomial angular overlap

float paperNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
    float b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
    float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
    float d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
    vec4 tData = texture(uTensorMap, vUv);
    float cosPhi = tData.r * 2.0 - 1.0;
    float sinPhi = tData.g * 2.0 - 1.0;
    float aniso = clamp(tData.b * uAnisotropyScale, 0.0, 1.0);
    float edgeMag = tData.a;

    int radius = clamp(uRadius, 2, MAX_RADIUS);
    float rf = float(radius);
    float alpha = 1.0;
    float a = rf * clamp((alpha + aniso) / alpha, 0.25, 2.0);
    float b = rf * clamp(alpha / (alpha + aniso), 0.25, 2.0);

    // Inverse orientation + ellipse scale matrix maps sample offset (x,y) into canonical unit disk
    mat2 rot = mat2(cosPhi, -sinPhi, sinPhi, cosPhi);
    mat2 invScale = mat2(1.0 / max(a, 0.5), 0.0, 0.0, 1.0 / max(b, 0.5));
    mat2 SR = invScale * rot;

    vec4 m[8];
    vec3 s[8];
    for (int k = 0; k < 8; ++k) {
        m[k] = vec4(0.0);
        s[k] = vec3(0.0);
    }

    int maxX = int(ceil(sqrt(a * a * cosPhi * cosPhi + b * b * sinPhi * sinPhi)));
    int maxY = int(ceil(sqrt(a * a * sinPhi * sinPhi + b * b * cosPhi * cosPhi)));
    maxX = min(maxX, MAX_RADIUS);
    maxY = min(maxY, MAX_RADIUS);

    for (int j = -MAX_RADIUS; j <= MAX_RADIUS; ++j) {
        if (j < -maxY || j > maxY) continue;
        for (int i = -MAX_RADIUS; i <= MAX_RADIUS; ++i) {
            if (i < -maxX || i > maxX) continue;
            vec2 v = SR * vec2(float(i), float(j));
            float r2 = dot(v, v);
            if (r2 > 1.0) continue;

            vec3 c = texture(uSceneColor, clamp(vUv + vec2(float(i), float(j)) * uTexelSize, 0.001, 0.999)).rgb;
            vec3 c2 = c * c;

            // Compute smooth Papari polynomial weights across 8 oriented sectors (4 cardinal + 4 diagonal)
            float sum = 0.0;
            float w[8];
            float vxx = ZETA - ETA * v.x * v.x;
            float vyy = ZETA - ETA * v.y * v.y;

            float z;
            z = max(0.0,  v.y + vxx); w[0] = z * z; sum += w[0];
            z = max(0.0, -v.x + vyy); w[2] = z * z; sum += w[2];
            z = max(0.0, -v.y + vxx); w[4] = z * z; sum += w[4];
            z = max(0.0,  v.x + vyy); w[6] = z * z; sum += w[6];

            // Rotate by 45 degrees for the 4 diagonal sectors
            vec2 vr = vec2(0.70710678 * (v.x - v.y), 0.70710678 * (v.x + v.y));
            float vrxx = ZETA - ETA * vr.x * vr.x;
            float vryy = ZETA - ETA * vr.y * vr.y;

            z = max(0.0,  vr.y + vrxx); w[1] = z * z; sum += w[1];
            z = max(0.0, -vr.x + vryy); w[3] = z * z; sum += w[3];
            z = max(0.0, -vr.y + vrxx); w[5] = z * z; sum += w[5];
            z = max(0.0,  vr.x + vryy); w[7] = z * z; sum += w[7];

            float g = exp(-3.125 * r2) / max(sum, 1e-5);
            for (int k = 0; k < 8; ++k) {
                float wk = w[k] * g;
                m[k] += vec4(c * wk, wk);
                s[k] += c2 * wk;
            }
        }
    }

    vec4 outAccum = vec4(0.0);
    for (int k = 0; k < 8; ++k) {
        if (m[k].w <= 1e-5) continue;
        vec3 mean = m[k].rgb / m[k].w;
        vec3 varVec = max(s[k] / m[k].w - mean * mean, vec3(0.0));
        float sigma2 = varVec.r + varVec.g + varVec.b;
        float w = 1.0 / (1.0 + pow(uSharpness * sqrt(max(sigma2, 0.0)), 4.0));
        outAccum += vec4(mean * w, w);
    }

    vec3 painterly = (outAccum.w > 1e-5) ? (outAccum.rgb / outAccum.w) : texture(uSceneColor, vUv).rgb;

    // Optional watercolor pigment pooling along brush edges
    float edgePool = smoothstep(0.18, 0.75, edgeMag) * uWatercolorEdge;
    painterly *= mix(1.0, 0.76, edgePool);

    // Optional subtle cold-press watercolor paper tooth
    float grain = (paperNoise(gl_FragCoord.xy * 0.28) * 0.65 + paperNoise(gl_FragCoord.xy * 0.75) * 0.35) - 0.5;
    painterly = clamp(painterly + grain * uPaperGrain * 0.22, 0.0, 1.0);

    fragColor = vec4(painterly, 1.0);
}
