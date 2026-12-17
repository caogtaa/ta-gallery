#version 300 es
/*
 * Technique: Froxel Volumetric Fog - Stage 1: Froxel Light & Density Injection (Tiled 2D Atlas)
 * Contract:
 *   Inputs:
 *     - gl_FragCoord.xy  (vec2): Pixel coordinate in packed 2D Froxel Atlas (cols*W x rows*H)
 *   Uniforms:
 *     - uShadowMap       (highp sampler2D): Directional light DEPTH_COMPONENT24 shadow map
 *     - uInvViewProj     (mat4): Inverse camera view-projection matrix
 *     - uLightViewProj   (mat4): Orthographic directional light view-projection matrix
 *     - uCameraPos       (vec3): Camera world position
 *     - uCameraForward   (vec3): Normalized camera forward direction (-Z in view space)
 *     - uLightDir        (vec3): Normalized vector pointing toward directional sun
 *     - uGridDim         (ivec3): Froxel dimensions (W, H, D)
 *     - uAtlasGrid       (ivec2): Tile layout (cols, rows) where cols * rows >= D
 *     - uFogNear         (float): Near depth of slice 0 (meters)
 *     - uFogFar          (float): Far depth of slice D (meters)
 *     - uHdrScale        (float): 1.0 for RGBA16F; >1.0 when packing into RGBA8 fallback
 *     - uShadowWorldPerTexel (float): World units covered by one shadow-map texel
 *     - uShadowUvPerTexel    (float): 1.0 / shadowMapResolution
 *     - uVisibilityMode  (int):   0 = center, 1 = planar 4x4 PCF, 2 = 8 stratified pairs
 *   Outputs:
 *     - fragColor        (vec4): rgb = analytically integrated slice scattering, a = slice transmittance
 */
precision highp float;

uniform highp sampler2D uShadowMap;
uniform mat4 uInvViewProj;
uniform mat4 uLightViewProj;
uniform vec3 uCameraPos;
uniform vec3 uCameraForward;
uniform vec3 uLightDir;

uniform ivec3 uGridDim;
uniform ivec2 uAtlasGrid;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFogDensity;
uniform float uFogBaseHeight;
uniform float uHeightFalloff;
uniform float uAnisotropyG;
uniform float uSunIntensity;
uniform float uAmbientScatter;
uniform float uNoiseStrength;
uniform float uTime;
uniform float uHdrScale;
uniform float uShadowWorldPerTexel;
uniform float uShadowUvPerTexel;
uniform int uVisibilityMode;

uniform vec3 uFogColor;
uniform vec3 uSunScatterColor;

out vec4 fragColor;

const float PI = 3.14159265359;

float proceduralMistNoise(vec3 p) {
    float n1 = sin(p.x * 1.15 + sin(p.z * 0.92 + uTime * 0.35)) * cos(p.y * 1.35 + p.z * 0.65);
    float n2 = sin(p.x * 2.4 - p.z * 2.1 + uTime * 0.5) * cos(p.y * 2.2 - p.x * 1.3);
    return clamp(0.68 + 0.28 * n1 + 0.14 * n2, 0.25, 1.35);
}

float henyeyGreenstein(float cosTheta, float g) {
    float g2 = g * g;
    float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
    return (1.0 - g2) / (4.0 * PI * pow(denom, 1.5));
}

/*
 * Sun visibility for one froxel.
 *
 * `footprintTexels` is the froxel's own footprint expressed in shadow-map texels. A single
 * tap stores a hard 0/1 step, which the Apply pass then upsamples into a 1-froxel-wide
 * staircase along every shadow edge (the dominant source of the "voxel pixelation").
 * Averaging the shadow map over the froxel footprint stores a smooth 0..1 value instead.
 */
float sampleLightVisibility(vec3 worldPos, float footprintTexels) {
    vec4 lc = uLightViewProj * vec4(worldPos, 1.0);
    vec3 sc = (lc.xyz / lc.w) * 0.5 + 0.5;
    if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) {
        return 1.0;
    }
    if (uVisibilityMode == 1) {
        // 4x4 taps spread over the footprint (+-0.5 * footprint) — the box filter the
        // froxel grid implicitly asks for. Runs at froxel resolution only, so 16 taps here
        // cost far less than a single extra tap per screen pixel.
        float stepUv = (footprintTexels / 3.0) * uShadowUvPerTexel;
        float sum = 0.0;
        for (int j = 0; j < 4; ++j) {
            for (int i = 0; i < 4; ++i) {
                vec2 o = (vec2(float(i), float(j)) - 1.5) * stepUv;
                float d = texture(uShadowMap, sc.xy + o).r;
                sum += (sc.z - 0.0025 <= d) ? 1.0 : 0.0;
            }
        }
        return sum / 16.0;
    }
    float mapDepth = textureLod(uShadowMap, sc.xy, 0.0).r;
    return (sc.z - 0.0025 <= mapDepth) ? 1.0 : 0.0;
}

void main() {
    vec2 atlasPixel = floor(gl_FragCoord.xy);
    vec2 gridXY = vec2(uGridDim.xy);
    vec2 tileIdx = floor(atlasPixel / gridXY);
    int sliceZ = int(tileIdx.y) * uAtlasGrid.x + int(tileIdx.x);

    if (sliceZ >= uGridDim.z) {
        fragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    vec2 cellXY = atlasPixel - tileIdx * gridXY;
    vec2 screenUv = (cellXY + 0.5) / gridXY;

    // Exponential depth slicing: dense near camera, smoothly stretched in distance
    float invD = 1.0 / float(uGridDim.z);
    float ratio = uFogFar / max(uFogNear, 0.01);
    float z0 = uFogNear * pow(ratio, float(sliceZ) * invD);
    float z1 = uFogNear * pow(ratio, float(sliceZ + 1) * invD);

    vec4 farWorld = uInvViewProj * vec4(screenUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 rayDir = normalize(farWorld.xyz / farWorld.w - uCameraPos);
    float cosView = max(dot(rayDir, normalize(uCameraForward)), 0.15);

    float dist0 = z0 / cosView;
    float dist1 = z1 / cosView;
    float ds = max(dist1 - dist0, 0.001);
    vec3 samplePos = uCameraPos + rayDir * (0.5 * (dist0 + dist1));

    // Froxel footprint: angular size of one cell at this screen position, converted to
    // shadow-map texels at the sample distance.
    vec2 cellUvX = screenUv + vec2(1.0, 0.0) / gridXY;
    vec2 cellUvY = screenUv + vec2(0.0, 1.0) / gridXY;
    vec4 farX = uInvViewProj * vec4(cellUvX * 2.0 - 1.0, 1.0, 1.0);
    vec4 farY = uInvViewProj * vec4(cellUvY * 2.0 - 1.0, 1.0, 1.0);
    vec3 dirX = normalize(farX.xyz / farX.w - uCameraPos);
    vec3 dirY = normalize(farY.xyz / farY.w - uCameraPos);
    float angular = max(length(dirX - rayDir), length(dirY - rayDir));
    float footprintTexels = clamp(0.5 * (dist0 + dist1) * angular / max(uShadowWorldPerTexel, 1e-5), 1.0, 24.0);

    float hArg = clamp(-uHeightFalloff * (samplePos.y - uFogBaseHeight), -20.0, 4.0);
    float baseDensity = uFogDensity * exp(hArg);
    float density = baseDensity * mix(1.0, proceduralMistNoise(samplePos * 0.14), uNoiseStrength);

    vec3 L = normalize(uLightDir);
    float phase = henyeyGreenstein(dot(rayDir, L), clamp(uAnisotropyG, 0.0, 0.88)) * 4.0 * PI;
    float vis = 0.0;
    if (uVisibilityMode == 2) {
        // Pair opposite transverse offsets within each of eight depth strata.
        // The two taps also use distinct quarter points along the ray.
        vec3 dx = dirX * (z0 + z1) * 0.5 / dot(dirX, uCameraForward) - (samplePos - uCameraPos);
        vec3 dy = dirY * (z0 + z1) * 0.5 / dot(dirY, uCameraForward) - (samplePos - uCameraPos);
        for (int i = 0; i < 8; ++i) {
            vec3 mid = uCameraPos + rayDir * (dist0 + ds * (float(i) + 0.5) / 8.0);
            float angle = float(i) * 2.399963;
            vec3 delta = rayDir * (ds / 32.0) + 0.32 * (dx * cos(angle) + dy * sin(angle));
            vis += sampleLightVisibility(mid - delta, footprintTexels);
            vis += sampleLightVisibility(mid + delta, footprintTexels);
        }
        vis *= 0.0625;
    } else {
        vis = sampleLightVisibility(samplePos, footprintTexels);
    }

    vec3 stepScattering = (uFogColor * uAmbientScatter + uSunScatterColor * (phase * uSunIntensity * vis)) * density;
    float extinction = max(density * 1.15, 1e-5);
    float stepTrans = exp(-extinction * ds);
    vec3 sliceIntegral = (stepScattering - stepScattering * stepTrans) / extinction;

    fragColor = vec4(sliceIntegral / uHdrScale, stepTrans);
}
