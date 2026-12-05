#version 300 es
/*
 * Technique: Froxel Volumetric Fog - Stage 3: Fullscreen O(1) Trilinear Froxel Apply
 * Contract:
 *   Inputs:
 *     - vUv               (vec2): [0, 1] screen UV
 *   Uniforms:
 *     - uSceneColor       (sampler2D): Linear scene color render target
 *     - uSceneDepth       (highp sampler2D): Scene DEPTH_COMPONENT24 depth buffer ([0, 1])
 *     - uFroxelAccumAtlas (sampler2D): Stage 2 accumulated Froxel volume (LinearFilter)
 *     - uGridDim          (ivec3): Froxel dimensions (W, H, D)
 *     - uAtlasGrid        (ivec2): Tile layout (cols, rows)
 *     - uCameraNear       (float): Camera perspective near plane
 *     - uCameraFar        (float): Camera perspective far plane
 *     - uFogNear          (float): Froxel slice 0 linear depth
 *     - uFogFar           (float): Froxel slice D linear depth
 *     - uHdrScale         (float): 1.0 for RGBA16F; >1.0 for RGBA8 fallback
 *     - uUpsampleMode     (int):   0 = bilinear (1 tap/slice), 1 = bicubic B-spline (4 taps/slice)
 *   Outputs:
 *     - fragColor         (vec4): Tone-mapped sRGB composite (O(1) per screen pixel!)
 * Precision Notes:
 *   - Linear eye depth & log slice mapping stay highp; final scattering mix runs safely in mediump.
 */
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform highp sampler2D uSceneDepth;
uniform sampler2D uFroxelAccumAtlas;

uniform ivec3 uGridDim;
uniform ivec2 uAtlasGrid;
uniform float uCameraNear;
uniform float uCameraFar;
uniform float uFogNear;
uniform float uFogFar;
uniform float uHdrScale;
uniform int uUpsampleMode;

out vec4 fragColor;

float linearizePerspectiveDepth(float rawDepth, float nearP, float farP) {
    float ndcZ = rawDepth * 2.0 - 1.0;
    return (2.0 * nearP * farP) / max(farP + nearP - ndcZ * (farP - nearP), 0.0001);
}

// Cubic B-spline weights for the fractional texel offset v (the classic 4-tap bicubic trick).
vec4 cubicWeights(float v) {
    vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
    vec4 s = n * n * n;
    float x = s.x;
    float y = s.y - 4.0 * s.x;
    float z = s.z - 4.0 * s.y + 6.0 * s.x;
    float w = 6.0 - x - y - z;
    return vec4(x, y, z, w) * (1.0 / 6.0);
}

vec4 sampleFroxelSliceBilinear(vec2 screenUv, int sliceIdx) {
    if (sliceIdx < 0) {
        return vec4(0.0, 0.0, 0.0, 1.0);
    }
    int k = min(sliceIdx, uGridDim.z - 1);
    int tx = k % uAtlasGrid.x;
    int ty = k / uAtlasGrid.x;

    // Half-texel clamp prevents hardware LinearFilter from bleeding across adjacent tiles
    vec2 halfTexel = 0.5 / vec2(uGridDim.xy);
    vec2 safeUv = clamp(screenUv, halfTexel, 1.0 - halfTexel);
    vec2 atlasUv = (vec2(float(tx), float(ty)) + safeUv) / vec2(uAtlasGrid);
    return texture(uFroxelAccumAtlas, atlasUv);
}

/*
 * Bicubic (B-spline) upsample of one froxel slice, built from 4 bilinear taps.
 *
 * Plain bilinear upsampling of a 64x36 grid onto a 1080p screen exposes the cell
 * structure as visible blocks / diamond-shaped interpolation seams. A B-spline kernel
 * is C2-continuous, so the cell boundaries disappear and the fog reads as a smooth
 * volume. Because the volume is a 2D tiled atlas, every tap is clamped to its own tile
 * so the +-1.5 texel kernel can never pull in a neighbouring view.
 */
vec4 sampleFroxelSliceBicubic(vec2 screenUv, int sliceIdx) {
    if (sliceIdx < 0) {
        return vec4(0.0, 0.0, 0.0, 1.0);
    }
    int k = min(sliceIdx, uGridDim.z - 1);
    vec2 tile = vec2(float(k % uAtlasGrid.x), float(k / uAtlasGrid.x));
    vec2 gridXY = vec2(uGridDim.xy);
    vec2 halfTexel = 0.5 / gridXY;

    vec2 tc = screenUv * gridXY - 0.5;
    vec2 f = fract(tc);
    tc -= f;
    vec4 xc = cubicWeights(f.x);
    vec4 yc = cubicWeights(f.y);
    vec4 c = tc.xxyy + vec2(-0.5, 1.5).xyxy;
    vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
    vec4 tap = c + vec4(xc.yw, yc.yw) / s;

    vec2 uv0 = clamp(tap.xz / gridXY, halfTexel, 1.0 - halfTexel);
    vec2 uv1 = clamp(tap.yz / gridXY, halfTexel, 1.0 - halfTexel);
    vec2 uv2 = clamp(tap.xw / gridXY, halfTexel, 1.0 - halfTexel);
    vec2 uv3 = clamp(tap.yw / gridXY, halfTexel, 1.0 - halfTexel);
    vec2 invAtlas = 1.0 / vec2(uAtlasGrid);

    vec4 s0 = texture(uFroxelAccumAtlas, (tile + uv0) * invAtlas);
    vec4 s1 = texture(uFroxelAccumAtlas, (tile + uv1) * invAtlas);
    vec4 s2 = texture(uFroxelAccumAtlas, (tile + uv2) * invAtlas);
    vec4 s3 = texture(uFroxelAccumAtlas, (tile + uv3) * invAtlas);

    float sx = s.x / (s.x + s.y);
    float sy = s.z / (s.z + s.w);
    return mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
}

void main() {
    vec3 sceneLinear = texture(uSceneColor, vUv).rgb;
    float rawDepth = texture(uSceneDepth, vUv).r;

    bool isSky = rawDepth >= 0.9999;
    float viewZ = isSky ? uFogFar : linearizePerspectiveDepth(rawDepth, uCameraNear, uCameraFar);

    float clampedZ = clamp(viewZ, uFogNear, uFogFar);
    float sliceNorm = log(clampedZ / max(uFogNear, 0.01)) / log(uFogFar / max(uFogNear, 0.01));
    // accum[k] stores the Beer-Lambert integral up to the FAR boundary z(k+1) of slice k,
    // so slice index -1 corresponds to zNear (zero fog) and index D-1 corresponds to zFar.
    float sliceF = sliceNorm * float(uGridDim.z) - 1.0;

    int slice0 = int(floor(sliceF));
    int slice1 = slice0 + 1;
    float fracZ = clamp(fract(sliceF), 0.0, 1.0);

    vec4 v0 = (uUpsampleMode == 1) ? sampleFroxelSliceBicubic(vUv, slice0) : sampleFroxelSliceBilinear(vUv, slice0);
    vec4 v1 = (uUpsampleMode == 1) ? sampleFroxelSliceBicubic(vUv, slice1) : sampleFroxelSliceBilinear(vUv, slice1);
    vec4 vol = mix(v0, v1, fracZ);

    vec3 inScatter = vol.rgb * uHdrScale;
    float transmittance = vol.a;

    vec3 finalLinear = sceneLinear * transmittance + inScatter;
    vec3 mapped = finalLinear / (finalLinear + vec3(1.0));
    vec3 srgb = pow(max(mapped * 1.32, vec3(0.0)), vec3(1.0 / 2.2));
    fragColor = vec4(srgb, 1.0);
}
