#version 300 es
/*
 * Technique: Froxel Volumetric Fog - Stage 2: Front-to-Back Slice Prefix Accumulation
 * Contract:
 *   Inputs:
 *     - uFroxelInjectAtlas (sampler2D): Stage 1 per-slice (sliceScattering.rgb, stepTransmittance.a)
 *   Outputs:
 *     - fragColor          (vec4): Accumulated (totalInScattering.rgb, totalTransmittance.a) up to sliceZ
 * Note:
 *   - In native Compute (see froxel-compute.wgsl), one thread per (x,y) column scans z = 0..D-1 in O(D).
 */
precision highp float;

uniform sampler2D uFroxelInjectAtlas;
uniform ivec3 uGridDim;
uniform ivec2 uAtlasGrid;
uniform float uHdrScale;

out vec4 fragColor;

const int MAX_SLICES = 48;

void main() {
    vec2 atlasPixel = floor(gl_FragCoord.xy);
    vec2 gridXY = vec2(uGridDim.xy);
    vec2 tileIdx = floor(atlasPixel / gridXY);
    int targetSlice = int(tileIdx.y) * uAtlasGrid.x + int(tileIdx.x);

    if (targetSlice >= uGridDim.z) {
        fragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    vec2 cellXY = atlasPixel - tileIdx * gridXY;
    vec2 atlasSize = vec2(uAtlasGrid * uGridDim.xy);

    vec3 accumLight = vec3(0.0);
    float accumTrans = 1.0;

    for (int k = 0; k < MAX_SLICES; ++k) {
        if (k > targetSlice) break;
        int tx = k % uAtlasGrid.x;
        int ty = k / uAtlasGrid.x;
        vec2 samplePx = vec2(float(tx), float(ty)) * gridXY + cellXY + 0.5;
        vec4 sliceData = textureLod(uFroxelInjectAtlas, samplePx / atlasSize, 0.0);

        accumLight += accumTrans * (sliceData.rgb * uHdrScale);
        accumTrans *= sliceData.a;
    }

    fragColor = vec4(accumLight / uHdrScale, accumTrans);
}
