/*
 * Technique: Froxel Volumetric Fog - Complete 2-Dispatch Native Compute Reference (WGSL / WebGPU & Vulkan/Unity Compute)
 * Pipeline:
 *   - Dispatch 1 `injectFroxels`          : @workgroup_size(8, 8, 1), dispatch(ceil(W/8), ceil(H/8), D)
 *   - Dispatch 2 `accumulateFroxelColumn` : @workgroup_size(8, 8, 1), dispatch(ceil(W/8), ceil(H/8), 1) -> O(W*H*D)
 *   - Pass 3 (Fullscreen Apply)           : Single hardware trilinear `textureSampleLevel(froxelAccum3D, linearClamp, vec3(uv, w), 0.0)`
 */

struct FroxelUniforms {
    invViewProj     : mat4x4<f32>,
    lightViewProj   : mat4x4<f32>,
    cameraPos       : vec4<f32>, // xyz = pos, w = fogNear
    cameraForward   : vec4<f32>, // xyz = forward, w = fogFar
    lightDir        : vec4<f32>, // xyz = dir toward sun, w = anisotropyG
    fogParams       : vec4<f32>, // x = density, y = baseHeight, z = heightFalloff, w = sunIntensity
    extraParams     : vec4<f32>, // x = ambientScatter, y = noiseStrength, z = time, w = extinctionScale (1.15)
    fogColor        : vec4<f32>, // rgb = linear ambient fog color
    sunScatterColor : vec4<f32>, // rgb = linear directional sun scatter color
    gridDim         : vec4<u32>, // xyz = (W, H, D)
};

const PI : f32 = 3.14159265359;

@group(0) @binding(0) var<uniform> u : FroxelUniforms;
@group(0) @binding(1) var shadowDepthTex  : texture_depth_2d;
@group(0) @binding(2) var shadowCmpSamp   : sampler_comparison;
@group(0) @binding(3) var froxelInjectOut : texture_storage_3d<rgba16float, write>;

// Bound in Dispatch 2 (SRV read of Inject + UAV write of Accum):
@group(1) @binding(0) var froxelInjectTex : texture_3d<f32>;
@group(1) @binding(1) var froxelAccumOut  : texture_storage_3d<rgba16float, write>;

fn henyeyGreenstein(cosTheta : f32, g : f32) -> f32 {
    let g2 = g * g;
    let denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
    return (1.0 - g2) / (4.0 * PI * pow(denom, 1.5));
}

fn proceduralMistNoise(p : vec3<f32>, t : f32) -> f32 {
    let n1 = sin(p.x * 1.15 + sin(p.z * 0.92 + t * 0.35)) * cos(p.y * 1.35 + p.z * 0.65);
    let n2 = sin(p.x * 2.4 - p.z * 2.1 + t * 0.5) * cos(p.y * 2.2 - p.x * 1.3);
    return clamp(0.68 + 0.28 * n1 + 0.14 * n2, 0.25, 1.35);
}

// Dispatch 1: ceil(W/8), ceil(H/8), D
@compute @workgroup_size(8, 8, 1)
fn injectFroxels(@builtin(global_invocation_id) gid : vec3<u32>) {
    if (gid.x >= u.gridDim.x || gid.y >= u.gridDim.y || gid.z >= u.gridDim.z) {
        return;
    }

    let screenUv = (vec2<f32>(gid.xy) + 0.5) / vec2<f32>(u.gridDim.xy);
    let ndcXY = vec2<f32>(screenUv.x * 2.0 - 1.0, (1.0 - screenUv.y) * 2.0 - 1.0); // WebGPU Y-down UV
    let farH = u.invViewProj * vec4<f32>(ndcXY, 1.0, 1.0);
    let rayDir = normalize(farH.xyz / farH.w - u.cameraPos.xyz);
    let cosView = max(dot(rayDir, normalize(u.cameraForward.xyz)), 0.15);

    let fogNear = max(u.cameraPos.w, 0.01);
    let fogFar = u.cameraForward.w;
    let invD = 1.0 / f32(u.gridDim.z);
    let ratio = fogFar / fogNear;
    let z0 = fogNear * pow(ratio, f32(gid.z) * invD);
    let z1 = fogNear * pow(ratio, f32(gid.z + 1u) * invD);

    let ds = max((z1 - z0) / cosView, 1e-3);
    let samplePos = u.cameraPos.xyz + rayDir * (0.5 * (z0 + z1) / cosView);

    let hArg = clamp(-u.fogParams.z * (samplePos.y - u.fogParams.y), -20.0, 4.0);
    let noiseMod = mix(1.0, proceduralMistNoise(samplePos * 0.14, u.extraParams.z), u.extraParams.y);
    let density = u.fogParams.x * exp(hArg) * noiseMod;

    // Shadow visibility (WebGPU clip z in [0, 1])
    let lc = u.lightViewProj * vec4<f32>(samplePos, 1.0);
    let sc = vec3<f32>(lc.x / lc.w * 0.5 + 0.5, 0.5 - lc.y / lc.w * 0.5, lc.z / lc.w);
    let inBounds = all(sc.xy >= vec2<f32>(0.0)) && all(sc.xy <= vec2<f32>(1.0)) && sc.z >= 0.0 && sc.z <= 1.0;
    let vis = select(1.0, textureSampleCompareLevel(shadowDepthTex, shadowCmpSamp, sc.xy, sc.z - 0.0025), inBounds);

    let phase = henyeyGreenstein(dot(rayDir, normalize(u.lightDir.xyz)), clamp(u.lightDir.w, 0.0, 0.88)) * (4.0 * PI);
    let stepScatter = (u.fogColor.rgb * u.extraParams.x + u.sunScatterColor.rgb * (phase * u.fogParams.w * vis)) * density;

    let ext = max(density * u.extraParams.w, 1e-5);
    let stepTrans = exp(-ext * ds);
    let sliceIntegral = (stepScatter - stepScatter * stepTrans) / ext;

    textureStore(froxelInjectOut, vec3<i32>(gid), vec4<f32>(min(sliceIntegral, vec3<f32>(65000.0)), stepTrans));
}

// Dispatch 2: ceil(W/8), ceil(H/8), 1 — O(D) per thread column, zero redundant prefix scans!
@compute @workgroup_size(8, 8, 1)
fn accumulateFroxelColumn(@builtin(global_invocation_id) gid : vec3<u32>) {
    if (gid.x >= u.gridDim.x || gid.y >= u.gridDim.y) {
        return;
    }

    var accumLight : vec3<f32> = vec3<f32>(0.0);
    var accumTrans : f32 = 1.0;

    for (var z : u32 = 0u; z < u.gridDim.z; z = z + 1u) {
        let sliceData = textureLoad(froxelInjectTex, vec3<i32>(i32(gid.x), i32(gid.y), i32(z)), 0);
        accumLight = accumLight + accumTrans * sliceData.rgb;
        accumTrans = accumTrans * sliceData.a;
        textureStore(froxelAccumOut, vec3<i32>(i32(gid.x), i32(gid.y), i32(z)), vec4<f32>(min(accumLight, vec3<f32>(65000.0)), accumTrans));
    }
}
