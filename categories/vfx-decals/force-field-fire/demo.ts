import * as THREE from 'three';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';
import { slider, toggle, menu, settings, stats } from '@shared/harness/lab-controls';
import { createPassTimer } from '@shared/harness/webgpu-timer';
import { surfacePointer } from '@shared/harness/surface-pointer';
import type { GlobalConstraints, RuntimeStats, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  WORLD_MIN,
  WORLD_SIZE,
  bakeKolmogorovFlow3D,
  bakeRockMap2D,
  bakeValueNoise3D,
  buildStageMeshBuffers,
} from './procedural';
import { createForceFieldFireWebGL2Fallback } from './fallback-webgl2';
import gasCode from './core/gas.wgsl?raw';
import renderCode from './core/render.wgsl?raw';

const ID = 'vfx-decals/force-field-fire';
const DT = 1 / 60;
const SPARK_COUNT = 1000;

interface QualityPreset {
  res: [number, number, number];
  jacobi: number; // odd so ping-pong always lands in prs[0]
  marchScale: number;
  steps: number;
}

const PRESETS: readonly QualityPreset[] = [
  { res: [128, 64, 64], jacobi: 17, marchScale: 0.5, steps: 56 },
  { res: [192, 96, 96], jacobi: 25, marchScale: 0.65, steps: 80 },
  { res: [256, 128, 128], jacobi: 33, marchScale: 0.75, steps: 96 },
];

const controls = [
  menu('grid', '体素网格 / Grid', ['自动 / Auto', '128×64×64', '192×96×96', '256×128×128']),
  menu('view', '调试视图 / View', [
    '完整合成 / Final',
    '3D 火焰光照场 / Fire Light',
    '烟雾与蓝光轮廓 / Smoke & Key',
    '速度与涡量切面 / Velocity Slice',
  ]),
  toggle('beamOn', '火焰喷流 / Flame Beam', true),
  menu('interactMode', '左键交互 / LMB Mode', [
    '拖动护盾 / Move Shield',
    '瞄准喷流 / Aim Flame Jet',
  ]),
  slider('wind', '顺风推力 / Wind', 8.0, 0.0, 30.0, 0.5),
  slider('push', '单向防回弹 / Push', 5.0, 0.0, 30.0, 0.5),
  slider('turbulence', '柯氏湍流 / Turbulence', 55.0, 0.0, 150.0, 1.0),
  slider('confine', '涡量增强 / Confinement', 24.0, 0.0, 80.0, 1.0),
  slider('subgrid', '次网格撕裂 / Subgrid', 8.0, 0.0, 20.0, 0.5),
  slider('viscosity', '温变黏度 / Viscosity', 0.03, 0.0, 0.2, 0.005),
  slider('thickness', '烟雾浓度 / Thickness', 0.75, 0.2, 4.0, 0.05),
  slider('sootYield', '冷却产烟 / Soot Yield', 1.3, 0.2, 4.0, 0.05),
];

export function createRuntime(adapter?: GPUAdapter | null): TechniqueRuntime {
  const { api, p } = settings(controls);
  let active: TechniqueRuntime | undefined;
  let disposed = false;
  let device: GPUDevice | undefined;

  function fallback() {
    if (disposed || (!device && active)) return;
    active?.dispose();
    device?.destroy();
    device = undefined;
    active = createForceFieldFireWebGL2Fallback(controls, api.getParams());
    for (const key of Object.keys(active.getParams())) {
      if (key in p) active.setParam(key, p[key]);
    }
  }

  async function start() {
    if (!adapter) {
      fallback();
      return false;
    }
    const gpu = await adapter.requestDevice({
      requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [],
    });
    if (disposed) {
      gpu.destroy();
      return false;
    }
    device = gpu;
    gpu.addEventListener('uncapturederror', (e) => {
      if (device === gpu) {
        console.error(`[${ID}] WebGPU error:`, e.error.message);
        fallback();
      }
    });
    void gpu.lost.then(() => {
      if (device === gpu) fallback();
    });
    active = setupWebGPU(gpu, p, api);
    return await (active.readyForCapture ?? Promise.resolve(true));
  }

  const ready = start().catch((e) => {
    console.warn(`[${ID}] WebGPU init failed, falling back to WebGL2:`, e);
    fallback();
    return false;
  });

  return {
    id: ID,
    readyForCapture: ready.then(Boolean),
    get externalGpu() {
      return !!active?.externalGpu;
    },
    getControls: () => active?.getControls() ?? controls,
    getParams: () => active?.getParams() ?? api.getParams(),
    setParam(k, v) {
      api.setParam(k, v);
      active?.setParam(k, v);
    },
    update(...args) {
      active?.update(...args);
    },
    prepareFrame(...args) {
      active?.prepareFrame(...args);
    },
    renderViewport(...args) {
      active?.renderViewport(...args);
    },
    getStats() {
      return active?.getStats() ?? stats(0, 0, 0);
    },
    dispose() {
      disposed = true;
      active?.dispose();
      device?.destroy();
      device = undefined;
    },
  };
}

function setupWebGPU(
  device: GPUDevice,
  p: ReturnType<typeof settings>['p'],
  api: ReturnType<typeof settings>['api'],
): TechniqueRuntime {
  const U = GPUTextureUsage;
  const timer = createPassTimer(device, [
    'Gas Advect',
    'Vel + Pressure',
    '3D Light Volumes',
    'Stage + Sparks',
    'Raymarch + TAA',
    'Bloom',
    'Composite ACES',
  ]);

  // Offscreen WebGPU canvas blitted to CompareEngine's WebGL2 viewport via CopyShader
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('webgpu')!;
  const swapFormat = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format: swapFormat, alphaMode: 'opaque' });

  const canvasTex = new THREE.CanvasTexture(canvas);
  canvasTex.generateMipmaps = false;
  canvasTex.minFilter = THREE.LinearFilter;
  canvasTex.magFilter = THREE.LinearFilter;
  const blitQuad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      ...CopyShader,
      uniforms: { tDiffuse: { value: canvasTex }, opacity: { value: 1 } },
      depthTest: false,
      depthWrite: false,
    }),
  );
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  // Bake static procedural assets once on CPU (< 45 ms) and upload to GPU
  const flowSize = 48;
  const flowData = bakeKolmogorovFlow3D(flowSize, 64);
  const flowTex = device.createTexture({
    dimension: '3d',
    size: [flowSize, flowSize, flowSize],
    format: 'rgba8unorm',
    usage: U.TEXTURE_BINDING | U.COPY_DST,
  });
  device.queue.writeTexture(
    { texture: flowTex },
    flowData.buffer as ArrayBuffer,
    { bytesPerRow: flowSize * 4, rowsPerImage: flowSize },
    [flowSize, flowSize, flowSize],
  );

  const noiseSize = 32;
  const noiseData = bakeValueNoise3D(noiseSize);
  const noiseTex = device.createTexture({
    dimension: '3d',
    size: [noiseSize, noiseSize, noiseSize],
    format: 'rgba8unorm',
    usage: U.TEXTURE_BINDING | U.COPY_DST,
  });
  device.queue.writeTexture(
    { texture: noiseTex },
    noiseData.buffer as ArrayBuffer,
    { bytesPerRow: noiseSize * 4, rowsPerImage: noiseSize },
    [noiseSize, noiseSize, noiseSize],
  );

  const rock = bakeRockMap2D(512);
  const rockTex = device.createTexture({
    size: [rock.size, rock.size],
    mipLevelCount: rock.mips.length,
    format: 'rgba8unorm',
    usage: U.TEXTURE_BINDING | U.COPY_DST,
  });
  for (let m = 0; m < rock.mips.length; m++) {
    const dim = rock.size >> m;
    device.queue.writeTexture(
      { texture: rockTex, mipLevel: m },
      rock.mips[m].buffer as ArrayBuffer,
      { bytesPerRow: dim * 4, rowsPerImage: dim },
      [dim, dim],
    );
  }

  const stageBuffers = buildStageMeshBuffers();
  const stageVbo = device.createBuffer({
    size: stageBuffers.vertices.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(stageVbo, 0, stageBuffers.vertices.buffer as ArrayBuffer);

  // 1,000 GPU sparks initialized with staggered lifetimes
  const initSparks = new Float32Array(SPARK_COUNT * 8);
  for (let i = 0; i < SPARK_COUNT; i++) {
    initSparks[i * 8 + 1] = -10;
    initSparks[i * 8 + 3] = (i / SPARK_COUNT) * 1.5; // staggered initial respawn
  }
  const sparksBuf = device.createBuffer({
    size: initSparks.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(sparksBuf, 0, initSparks);

  // Samplers & uniform buffers
  const linearClamp = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    addressModeW: 'clamp-to-edge',
  });
  const linearRepeat = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
    addressModeW: 'repeat',
  });

  const simData = new Float32Array(60); // 15 vec4 = 240 bytes
  const simUbo = device.createBuffer({
    size: simData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const renData = new Float32Array(76); // 2 mat4 + 11 vec4 = 304 bytes
  const renUbo = device.createBuffer({
    size: renData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const gasMod = device.createShaderModule({ code: gasCode });
  const renMod = device.createShaderModule({ code: renderCode });

  // Explicit BindGroupLayouts so every shader stage shares group(0) cleanly with zero auto-layout ambiguity
  const gasG0Layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
      { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'float' } },
      { binding: 4, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'float' } },
    ],
  });

  const makeGasG1Layout = (entries: GPUBindGroupLayoutEntry[]) => device.createBindGroupLayout({ entries });
  const gasG1_1r1w16 = makeGasG1Layout([
    { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'float' } },
    { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '3d' } },
  ]);
  const gasG1_2r1w16 = makeGasG1Layout([
    { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'float' } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'float' } },
    { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '3d' } },
  ]);
  const gasG1_3r1w16 = makeGasG1Layout([
    { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'float' } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'float' } },
    { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'float' } },
    { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '3d' } },
  ]);
  const gasG1_2r1w32 = makeGasG1Layout([
    { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'unfilterable-float' } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'unfilterable-float' } },
    { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba32float', viewDimension: '3d' } },
  ]);
  const gasG1_1r1w32 = makeGasG1Layout([
    { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'unfilterable-float' } },
    { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba32float', viewDimension: '3d' } },
  ]);
  const gasG1_2r1w16_unfilt = makeGasG1Layout([
    { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'unfilterable-float' } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'unfilterable-float' } },
    { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '3d' } },
  ]);

  const gasPipe = (entryPoint: string, g1: GPUBindGroupLayout) =>
    device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [gasG0Layout, g1] }),
      compute: { module: gasMod, entryPoint },
    });

  const pAdvGasFwd = gasPipe('advectGasForward', gasG1_2r1w16);
  const pAdvGasCor = gasPipe('advectGasCorrect', gasG1_3r1w16);
  const pGasSrc = gasPipe('gasSources', gasG1_2r1w16);
  const pAdvVel = gasPipe('advectVel', gasG1_1r1w16);
  const pVelSrc = gasPipe('velSources', gasG1_2r1w16);
  const pCalcCurl = gasPipe('calcCurl', gasG1_1r1w16);
  const pConfine = gasPipe('confineForces', gasG1_3r1w16);
  const pCalcDiv = gasPipe('calcDivergence', gasG1_2r1w32);
  const pJacobi = gasPipe('jacobiStep', gasG1_1r1w32);
  const pProject = gasPipe('projectVel', gasG1_2r1w16_unfilt);
  const pKeyShadow = gasPipe('keyShadow', gasG1_1r1w16);
  const pLightDiff = gasPipe('lightDiffuse', gasG1_2r1w16);
  const pLightFar = gasPipe('lightFarSpread', gasG1_2r1w16);

  const gasGroup0 = device.createBindGroup({
    layout: gasG0Layout,
    entries: [
      { binding: 0, resource: { buffer: simUbo } },
      { binding: 1, resource: linearClamp },
      { binding: 2, resource: linearRepeat },
      { binding: 3, resource: noiseTex.createView() },
      { binding: 4, resource: flowTex.createView() },
    ],
  });

  // Render & Post BindGroupLayouts
  const ALL_STAGES = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE;
  const renG0Layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: ALL_STAGES, buffer: { type: 'uniform' } },
      { binding: 1, visibility: ALL_STAGES, sampler: { type: 'filtering' } },
      { binding: 2, visibility: ALL_STAGES, sampler: { type: 'filtering' } },
      { binding: 3, visibility: ALL_STAGES, texture: { viewDimension: '3d', sampleType: 'float' } },
      { binding: 4, visibility: ALL_STAGES, texture: { viewDimension: '3d', sampleType: 'float' } },
      { binding: 5, visibility: ALL_STAGES, texture: { viewDimension: '3d', sampleType: 'float' } },
      { binding: 6, visibility: ALL_STAGES, texture: { viewDimension: '3d', sampleType: 'float' } },
      { binding: 7, visibility: ALL_STAGES, texture: { viewDimension: '3d', sampleType: 'float' } },
    ],
  });

  const renG1SparksSim = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }],
  });
  const renG1Stage = device.createBindGroupLayout({
    entries: [{ binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d', sampleType: 'float' } }],
  });
  const renG1SparksDraw = device.createBindGroupLayout({
    entries: [{ binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }],
  });
  const renG1Raymarch = device.createBindGroupLayout({
    entries: [
      { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
      { binding: 13, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '2d', sampleType: 'depth' } },
    ],
  });
  const renG1TemporalResolve = device.createBindGroupLayout({
    entries: [
      { binding: 4, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '2d', sampleType: 'float' } },
      { binding: 5, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '2d', sampleType: 'float' } },
      { binding: 6, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
    ],
  });
  const renG1TemporalCopy = device.createBindGroupLayout({
    entries: [
      { binding: 4, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '2d', sampleType: 'float' } },
      { binding: 6, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
    ],
  });
  const renG1BloomPre = device.createBindGroupLayout({
    entries: [
      { binding: 7, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '2d', sampleType: 'float' } },
      { binding: 8, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '2d', sampleType: 'float' } },
      { binding: 9, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
    ],
  });
  const renG1BloomBlur = device.createBindGroupLayout({
    entries: [
      { binding: 7, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '2d', sampleType: 'float' } },
      { binding: 9, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
    ],
  });
  const renG1Composite = device.createBindGroupLayout({
    entries: [
      { binding: 10, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d', sampleType: 'float' } },
      { binding: 11, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d', sampleType: 'float' } },
      { binding: 12, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d', sampleType: 'float' } },
    ],
  });

  const pUpdateSparks = device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [renG0Layout, renG1SparksSim] }),
    compute: { module: renMod, entryPoint: 'updateSparks' },
  });
  const pStage = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [renG0Layout, renG1Stage] }),
    vertex: {
      module: renMod,
      entryPoint: 'stageVS',
      buffers: [
        {
          arrayStride: 32,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32x3' },
            { shaderLocation: 2, offset: 24, format: 'float32x2' },
          ],
        },
      ],
    },
    fragment: { module: renMod, entryPoint: 'stageFS', targets: [{ format: 'rgba16float' }] },
    primitive: { topology: 'triangle-list', cullMode: 'back' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
  });
  const pSparksDraw = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [renG0Layout, renG1SparksDraw] }),
    vertex: { module: renMod, entryPoint: 'sparkVS' },
    fragment: {
      module: renMod,
      entryPoint: 'sparkFS',
      targets: [
        {
          format: 'rgba16float',
          blend: {
            color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
          },
        },
      ],
    },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
  });
  const pRaymarch = device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [renG0Layout, renG1Raymarch] }),
    compute: { module: renMod, entryPoint: 'raymarchVol' },
  });
  const pTemporalResolve = device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [renG0Layout, renG1TemporalResolve] }),
    compute: { module: renMod, entryPoint: 'temporalResolve' },
  });
  const pTemporalCopy = device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [renG0Layout, renG1TemporalCopy] }),
    compute: { module: renMod, entryPoint: 'temporalCopy' },
  });
  const pBloomPre = device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [renG0Layout, renG1BloomPre] }),
    compute: { module: renMod, entryPoint: 'bloomPrefilter' },
  });
  const pBloomBlurH = device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [renG0Layout, renG1BloomBlur] }),
    compute: { module: renMod, entryPoint: 'bloomBlurH' },
  });
  const pBloomBlurV = device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [renG0Layout, renG1BloomBlur] }),
    compute: { module: renMod, entryPoint: 'bloomBlurV' },
  });
  const pComposite = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [renG0Layout, renG1Composite] }),
    vertex: { module: renMod, entryPoint: 'fullVS' },
    fragment: { module: renMod, entryPoint: 'compositeFS', targets: [{ format: swapFormat }] },
    primitive: { topology: 'triangle-list' },
  });

  const bgSparksSim = device.createBindGroup({
    layout: renG1SparksSim,
    entries: [{ binding: 0, resource: { buffer: sparksBuf } }],
  });
  const bgStage = device.createBindGroup({
    layout: renG1Stage,
    entries: [{ binding: 1, resource: rockTex.createView() }],
  });
  const bgSparksDraw = device.createBindGroup({
    layout: renG1SparksDraw,
    entries: [{ binding: 2, resource: { buffer: sparksBuf } }],
  });

  // Dynamic 3D grid state (rebuilt only when quality tier / grid menu changes)
  interface GridResources {
    presetIdx: number;
    gasDim: [number, number, number];
    velDim: [number, number, number];
    lightDim: [number, number, number];
    farDim: [number, number, number];
    textures: GPUTexture[];
    renGroup0: GPUBindGroup;
    bgAdvGasFwd: GPUBindGroup;
    bgAdvGasCor: GPUBindGroup;
    bgGasSrc: GPUBindGroup;
    bgAdvVel: GPUBindGroup;
    bgVelSrc: GPUBindGroup;
    bgCalcCurl: GPUBindGroup;
    bgConfine: GPUBindGroup;
    bgCalcDiv: GPUBindGroup;
    bgJacobi10: GPUBindGroup;
    bgJacobi01: GPUBindGroup;
    bgProject: GPUBindGroup;
    bgKeyShadow: GPUBindGroup;
    bgLight01: GPUBindGroup;
    bgLight10: GPUBindGroup;
    bgFar01: GPUBindGroup;
    bgFar10: GPUBindGroup;
    bytes: number;
  }

  let gridRes: GridResources | null = null;

  function destroyGrid() {
    if (!gridRes) return;
    for (const t of gridRes.textures) t.destroy();
    gridRes = null;
  }

  function make3D(dim: [number, number, number], format: GPUTextureFormat) {
    return device.createTexture({
      dimension: '3d',
      size: dim,
      format,
      usage: U.STORAGE_BINDING | U.TEXTURE_BINDING,
    });
  }

  function rebuildGrid(presetIdx: number) {
    destroyGrid();
    const preset = PRESETS[presetIdx];
    const gasDim: [number, number, number] = [...preset.res];
    const velDim: [number, number, number] = [gasDim[0] >> 1, gasDim[1] >> 1, gasDim[2] >> 1];
    const lightDim: [number, number, number] = [gasDim[0] >> 2, gasDim[1] >> 2, gasDim[2] >> 2];
    const farDim: [number, number, number] = [gasDim[0] >> 3, gasDim[1] >> 3, gasDim[2] >> 3];

    const gas0 = make3D(gasDim, 'rgba16float');
    const gas1 = make3D(gasDim, 'rgba16float');
    const gasTmp = make3D(gasDim, 'rgba16float');
    const vel0 = make3D(velDim, 'rgba16float');
    const vel1 = make3D(velDim, 'rgba16float');
    const curl = make3D(velDim, 'rgba16float');
    const prs0 = make3D(velDim, 'rgba32float');
    const prs1 = make3D(velDim, 'rgba32float');
    const keyT = make3D(velDim, 'rgba16float');
    const light0 = make3D(lightDim, 'rgba16float');
    const light1 = make3D(lightDim, 'rgba16float');
    const far0 = make3D(farDim, 'rgba16float');
    const far1 = make3D(farDim, 'rgba16float');

    const v = (t: GPUTexture) => t.createView();
    const g1 = (layout: GPUBindGroupLayout, entries: GPUBindGroupEntry[]) => device.createBindGroup({ layout, entries });

    const renGroup0 = device.createBindGroup({
      layout: renG0Layout,
      entries: [
        { binding: 0, resource: { buffer: renUbo } },
        { binding: 1, resource: linearClamp },
        { binding: 2, resource: linearRepeat },
        { binding: 3, resource: v(gas0) },
        { binding: 4, resource: v(vel0) },
        { binding: 5, resource: v(light0) },
        { binding: 6, resource: v(far0) },
        { binding: 7, resource: v(keyT) },
      ],
    });

    const bytes =
      gasDim[0] * gasDim[1] * gasDim[2] * 8 * 3 +
      velDim[0] * velDim[1] * velDim[2] * (8 * 4 + 16 * 2) +
      lightDim[0] * lightDim[1] * lightDim[2] * 8 * 2 +
      farDim[0] * farDim[1] * farDim[2] * 8 * 2;

    gridRes = {
      presetIdx,
      gasDim,
      velDim,
      lightDim,
      farDim,
      textures: [gas0, gas1, gasTmp, vel0, vel1, curl, prs0, prs1, keyT, light0, light1, far0, far1],
      renGroup0,
      bgAdvGasFwd: g1(gasG1_2r1w16, [{ binding: 0, resource: v(vel0) }, { binding: 1, resource: v(gas0) }, { binding: 3, resource: v(gasTmp) }]),
      bgAdvGasCor: g1(gasG1_3r1w16, [{ binding: 0, resource: v(vel0) }, { binding: 1, resource: v(gas0) }, { binding: 2, resource: v(gasTmp) }, { binding: 3, resource: v(gas1) }]),
      bgGasSrc: g1(gasG1_2r1w16, [{ binding: 0, resource: v(vel0) }, { binding: 1, resource: v(gas1) }, { binding: 3, resource: v(gas0) }]),
      bgAdvVel: g1(gasG1_1r1w16, [{ binding: 0, resource: v(vel0) }, { binding: 3, resource: v(vel1) }]),
      bgVelSrc: g1(gasG1_2r1w16, [{ binding: 0, resource: v(gas0) }, { binding: 1, resource: v(vel1) }, { binding: 3, resource: v(vel0) }]),
      bgCalcCurl: g1(gasG1_1r1w16, [{ binding: 0, resource: v(vel0) }, { binding: 3, resource: v(curl) }]),
      bgConfine: g1(gasG1_3r1w16, [{ binding: 0, resource: v(curl) }, { binding: 1, resource: v(gas0) }, { binding: 2, resource: v(vel0) }, { binding: 3, resource: v(vel1) }]),
      bgCalcDiv: g1(gasG1_2r1w32, [{ binding: 0, resource: v(vel1) }, { binding: 1, resource: v(prs0) }, { binding: 4, resource: v(prs1) }]),
      bgJacobi10: g1(gasG1_1r1w32, [{ binding: 0, resource: v(prs1) }, { binding: 4, resource: v(prs0) }]),
      bgJacobi01: g1(gasG1_1r1w32, [{ binding: 0, resource: v(prs0) }, { binding: 4, resource: v(prs1) }]),
      bgProject: g1(gasG1_2r1w16_unfilt, [{ binding: 0, resource: v(vel1) }, { binding: 1, resource: v(prs0) }, { binding: 3, resource: v(vel0) }]),
      bgKeyShadow: g1(gasG1_1r1w16, [{ binding: 0, resource: v(gas0) }, { binding: 3, resource: v(keyT) }]),
      bgLight01: g1(gasG1_2r1w16, [{ binding: 0, resource: v(gas0) }, { binding: 1, resource: v(light0) }, { binding: 3, resource: v(light1) }]),
      bgLight10: g1(gasG1_2r1w16, [{ binding: 0, resource: v(gas0) }, { binding: 1, resource: v(light1) }, { binding: 3, resource: v(light0) }]),
      bgFar01: g1(gasG1_2r1w16, [{ binding: 0, resource: v(light0) }, { binding: 1, resource: v(far0) }, { binding: 3, resource: v(far1) }]),
      bgFar10: g1(gasG1_2r1w16, [{ binding: 0, resource: v(light0) }, { binding: 1, resource: v(far1) }, { binding: 3, resource: v(far0) }]),
      bytes,
    };
  }

  // Dynamic 2D screen-sized targets (rebuilt on resize or marchScale change)
  interface ScreenResources {
    w: number;
    h: number;
    marchW: number;
    marchH: number;
    bloomW: number;
    bloomH: number;
    sceneColor: GPUTexture;
    sceneDepth: GPUTexture;
    volRaw: GPUTexture;
    volOut: GPUTexture;
    volHist: GPUTexture;
    bloomA: GPUTexture;
    bloomB: GPUTexture;
    bgRaymarch: GPUBindGroup;
    bgTemporalResolve: GPUBindGroup;
    bgTemporalCopy: GPUBindGroup;
    bgBloomPre: GPUBindGroup;
    bgBloomAB: GPUBindGroup;
    bgBloomBA: GPUBindGroup;
    bgComposite: GPUBindGroup;
    bytes: number;
  }

  let screenRes: ScreenResources | null = null;

  function destroyScreen() {
    if (!screenRes) return;
    screenRes.sceneColor.destroy();
    screenRes.sceneDepth.destroy();
    screenRes.volRaw.destroy();
    screenRes.volOut.destroy();
    screenRes.volHist.destroy();
    screenRes.bloomA.destroy();
    screenRes.bloomB.destroy();
    screenRes = null;
  }

  function rebuildScreen(w: number, h: number, marchScale: number) {
    destroyScreen();
    canvasTex.dispose();
    canvas.width = w;
    canvas.height = h;

    const marchW = Math.max(16, Math.ceil((w * marchScale) / 8) * 8);
    const marchH = Math.max(16, Math.ceil((h * marchScale) / 8) * 8);
    const bloomW = Math.max(16, Math.ceil(w / 4 / 8) * 8);
    const bloomH = Math.max(16, Math.ceil(h / 4 / 8) * 8);

    const make2D = (tw: number, th: number, format: GPUTextureFormat, usage: GPUTextureUsageFlags) =>
      device.createTexture({ size: [tw, th], format, usage });

    const sceneColor = make2D(w, h, 'rgba16float', U.RENDER_ATTACHMENT | U.TEXTURE_BINDING);
    const sceneDepth = make2D(w, h, 'depth24plus', U.RENDER_ATTACHMENT | U.TEXTURE_BINDING);
    const volRaw = make2D(marchW, marchH, 'rgba16float', U.STORAGE_BINDING | U.TEXTURE_BINDING);
    const volOut = make2D(marchW, marchH, 'rgba16float', U.STORAGE_BINDING | U.TEXTURE_BINDING);
    const volHist = make2D(marchW, marchH, 'rgba16float', U.STORAGE_BINDING | U.TEXTURE_BINDING);
    const bloomA = make2D(bloomW, bloomH, 'rgba16float', U.STORAGE_BINDING | U.TEXTURE_BINDING);
    const bloomB = make2D(bloomW, bloomH, 'rgba16float', U.STORAGE_BINDING | U.TEXTURE_BINDING);

    const v = (t: GPUTexture) => t.createView();
    const bgRaymarch = device.createBindGroup({
      layout: renG1Raymarch,
      entries: [
        { binding: 3, resource: v(volRaw) },
        { binding: 13, resource: v(sceneDepth) },
      ],
    });
    const bgTemporalResolve = device.createBindGroup({
      layout: renG1TemporalResolve,
      entries: [
        { binding: 4, resource: v(volRaw) },
        { binding: 5, resource: v(volHist) },
        { binding: 6, resource: v(volOut) },
      ],
    });
    const bgTemporalCopy = device.createBindGroup({
      layout: renG1TemporalCopy,
      entries: [
        { binding: 4, resource: v(volOut) },
        { binding: 6, resource: v(volHist) },
      ],
    });
    const bgBloomPre = device.createBindGroup({
      layout: renG1BloomPre,
      entries: [
        { binding: 7, resource: v(sceneColor) },
        { binding: 8, resource: v(volOut) },
        { binding: 9, resource: v(bloomA) },
      ],
    });
    const bgBloomAB = device.createBindGroup({
      layout: renG1BloomBlur,
      entries: [
        { binding: 7, resource: v(bloomA) },
        { binding: 9, resource: v(bloomB) },
      ],
    });
    const bgBloomBA = device.createBindGroup({
      layout: renG1BloomBlur,
      entries: [
        { binding: 7, resource: v(bloomB) },
        { binding: 9, resource: v(bloomA) },
      ],
    });
    const bgComposite = device.createBindGroup({
      layout: renG1Composite,
      entries: [
        { binding: 10, resource: v(sceneColor) },
        { binding: 11, resource: v(volOut) },
        { binding: 12, resource: v(bloomA) },
      ],
    });

    const bytes = w * h * 12 + marchW * marchH * 8 * 3 + bloomW * bloomH * 8 * 2;
    screenRes = {
      w,
      h,
      marchW,
      marchH,
      bloomW,
      bloomH,
      sceneColor,
      sceneDepth,
      volRaw,
      volOut,
      volHist,
      bloomA,
      bloomB,
      bgRaymarch,
      bgTemporalResolve,
      bgTemporalCopy,
      bgBloomPre,
      bgBloomAB,
      bgBloomBA,
      bgComposite,
      bytes,
    };
  }

  // Interactive shield / aim target state (LMB via shared surfacePointer — Agent.md compliant)
  const shieldPos = new THREE.Vector3(-2.2, 2.0, 0.0);
  const shieldRadius = 2.1;
  const nozzle = new THREE.Vector3(9.4, 1.5, 0.0);
  const target = new THREE.Vector3(-2.5, 2.0, 0.0);
  const keyPos = new THREE.Vector3(-12.5, 1.8, 1.5);
  let manualAim = false;
  const aimPoint = new THREE.Vector3(-2.5, 2.0, 0.0);

  const hitPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const hitPt = new THREE.Vector3();
  const pointer = surfacePointer(
    () => true,
    (ray) => {
      hitPlane.set(new THREE.Vector3(0, 0, 1), -shieldPos.z);
      if (!ray.ray.intersectPlane(hitPlane, hitPt)) return false;
      if (hitPt.x < -10.5 || hitPt.x > 8.5 || hitPt.y < 0.2 || hitPt.y > 9.5) return false;
      if (Number(p.interactMode ?? 0) === 1) {
        manualAim = true;
        aimPoint.set(
          THREE.MathUtils.clamp(hitPt.x, -8.0, 5.5),
          THREE.MathUtils.clamp(hitPt.y, 0.6, 6.5),
          THREE.MathUtils.clamp(hitPt.z, -3.5, 3.5),
        );
      } else {
        manualAim = false;
        shieldPos.set(
          THREE.MathUtils.clamp(hitPt.x, -7.2, 3.2),
          THREE.MathUtils.clamp(hitPt.y, 1.5, 4.2),
          THREE.MathUtils.clamp(hitPt.z, -2.5, 2.5),
        );
      }
      return true;
    },
  );

  // Simulation stepping & readiness tracking
  let simFrame = 0;
  let renderFrame = 0;
  let warmRemaining = 96; // pre-fill turbulent shield impact & smoke wake on startup without stalling UI
  let simAccum = 0;
  let lastWallTime = -1;
  let lastViewMode = -1;
  let temporalFrames = 0;

  const vp = new THREE.Matrix4();
  const invVP = new THREE.Matrix4();
  const oldEye = new THREE.Vector3();
  const oldDir = new THREE.Vector3();
  const forward = new THREE.Vector3();

  let resolveReady!: (ok: boolean) => void;
  const readyForCapture = new Promise<boolean>((done) => {
    resolveReady = done;
  });
  let resolved = false;
  let lastStats: RuntimeStats = stats(7, 2, Math.round(stageBuffers.totalVerts / 3) + SPARK_COUNT * 2);

  function writeSimUniforms(simTime: number, g: GridResources) {
    const beamOn = p.beamOn === false ? 0 : 1;
    if (manualAim) {
      target.copy(aimPoint);
    } else {
      target.set(
        shieldPos.x + 1.0,
        shieldPos.y + Math.sin(simTime * 0.7) * 0.5,
        shieldPos.z + Math.sin(simTime * 0.43) * 0.7,
      );
    }
    simData.set(
      [
        WORLD_MIN[0], WORLD_MIN[1], WORLD_MIN[2], DT,
        WORLD_SIZE[0], WORLD_SIZE[1], WORLD_SIZE[2], simTime,
        nozzle.x, nozzle.y, nozzle.z, beamOn,
        target.x, target.y, target.z, 34.0,
        shieldPos.x, shieldPos.y, shieldPos.z, shieldRadius,
        0.3, 0.8, 42.0, 1.5,
        2.2, 0.85, Number(p.sootYield ?? 1.3), 1.1,
        0.45, 0.35, 2.8, 0.7,
        Number(p.wind ?? 8.0), Number(p.push ?? 5.0), Number(p.confine ?? 24.0), Number(p.subgrid ?? 8.0),
        Number(p.turbulence ?? 55.0), Number(p.viscosity ?? 0.03), 0.0, 0.0,
        keyPos.x, keyPos.y, keyPos.z, 0.0,
        g.gasDim[0], g.gasDim[1], g.gasDim[2], WORLD_SIZE[0] / g.gasDim[0],
        g.velDim[0], g.velDim[1], g.velDim[2], WORLD_SIZE[0] / g.velDim[0],
        g.lightDim[0], g.lightDim[1], g.lightDim[2], WORLD_SIZE[0] / g.lightDim[0],
        g.farDim[0], g.farDim[1], g.farDim[2], WORLD_SIZE[0] / g.farDim[0],
      ],
      0,
    );
    device.queue.writeBuffer(simUbo, 0, simData);
  }

  function encodeSimStep(encoder: GPUCommandEncoder, g: GridResources, useTimer: boolean) {
    const preset = PRESETS[g.presetIdx];
    const gWg: [number, number, number] = [g.gasDim[0] >> 2, g.gasDim[1] >> 2, g.gasDim[2] >> 2];
    const vWg: [number, number, number] = [g.velDim[0] >> 2, g.velDim[1] >> 2, g.velDim[2] >> 2];
    const lWg: [number, number, number] = [g.lightDim[0] >> 2, g.lightDim[1] >> 2, g.lightDim[2] >> 2];
    const fWg: [number, number, number] = [g.farDim[0] >> 2, g.farDim[1] >> 2, g.farDim[2] >> 2];

    // Stage 0: Full-res Gas Advection (MacCormack) + Combustion + Cooling Soot + Floor Dust
    {
      const pass = encoder.beginComputePass({ timestampWrites: useTimer ? timer.writes(0) : undefined });
      pass.setBindGroup(0, gasGroup0);
      pass.setPipeline(pAdvGasFwd);
      pass.setBindGroup(1, g.bgAdvGasFwd);
      pass.dispatchWorkgroups(...gWg);
      pass.setPipeline(pAdvGasCor);
      pass.setBindGroup(1, g.bgAdvGasCor);
      pass.dispatchWorkgroups(...gWg);
      pass.setPipeline(pGasSrc);
      pass.setBindGroup(1, g.bgGasSrc);
      pass.dispatchWorkgroups(...gWg);
      pass.end();
    }

    // Stage 1: Half-res Velocity Advection + Forces + Kolmogorov Curl/Confine + 3D Pressure Poisson + Projection
    {
      const pass = encoder.beginComputePass({ timestampWrites: useTimer ? timer.writes(1) : undefined });
      pass.setBindGroup(0, gasGroup0);
      pass.setPipeline(pAdvVel);
      pass.setBindGroup(1, g.bgAdvVel);
      pass.dispatchWorkgroups(...vWg);
      pass.setPipeline(pVelSrc);
      pass.setBindGroup(1, g.bgVelSrc);
      pass.dispatchWorkgroups(...vWg);
      pass.setPipeline(pCalcCurl);
      pass.setBindGroup(1, g.bgCalcCurl);
      pass.dispatchWorkgroups(...vWg);
      pass.setPipeline(pConfine);
      pass.setBindGroup(1, g.bgConfine);
      pass.dispatchWorkgroups(...vWg);
      pass.setPipeline(pCalcDiv);
      pass.setBindGroup(1, g.bgCalcDiv);
      pass.dispatchWorkgroups(...vWg);

      pass.setPipeline(pJacobi);
      for (let i = 0; i < preset.jacobi; i++) {
        pass.setBindGroup(1, i % 2 === 0 ? g.bgJacobi10 : g.bgJacobi01);
        pass.dispatchWorkgroups(...vWg);
      }

      pass.setPipeline(pProject);
      pass.setBindGroup(1, g.bgProject);
      pass.dispatchWorkgroups(...vWg);
      pass.end();
    }

    // Stage 2: 3D Light Volumes (Blue Key Shadow + Near Quarter-res + Far Eighth-res Fire Diffusion) + Sparks
    {
      const pass = encoder.beginComputePass({ timestampWrites: useTimer ? timer.writes(2) : undefined });
      pass.setBindGroup(0, gasGroup0);
      pass.setPipeline(pKeyShadow);
      pass.setBindGroup(1, g.bgKeyShadow);
      pass.dispatchWorkgroups(...vWg);

      pass.setPipeline(pLightDiff);
      for (let i = 0; i < 12; i++) {
        pass.setBindGroup(1, i % 2 === 0 ? g.bgLight01 : g.bgLight10);
        pass.dispatchWorkgroups(...lWg);
      }

      pass.setPipeline(pLightFar);
      for (let i = 0; i < 12; i++) {
        pass.setBindGroup(1, i % 2 === 0 ? g.bgFar01 : g.bgFar10);
        pass.dispatchWorkgroups(...fWg);
      }

      pass.setPipeline(pUpdateSparks);
      pass.setBindGroup(0, g.renGroup0);
      pass.setBindGroup(1, bgSparksSim);
      pass.dispatchWorkgroups(Math.ceil(SPARK_COUNT / 64));
      pass.end();
    }
  }

  let elapsed = 0;

  return {
    id: ID,
    ...api,
    externalGpu: true,
    readyForCapture,
    setParam(k, v) {
      api.setParam(k, v);
      if (k === 'interactMode' && Number(v) === 0) {
        manualAim = false;
      }
      timer.reset();
    },
    update(t) {
      elapsed = t;
    },
    prepareFrame() {},
    renderViewport(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, v: ViewportRect, c: GlobalConstraints) {
      pointer.bind(r.domElement, cam, v);

      const dpr = Math.min(r.getPixelRatio(), 2);
      const w = Math.max(1, Math.round(v.width * dpr));
      const h = Math.max(1, Math.round(v.height * dpr));

      const presetIdx = +p.grid ? +p.grid - 1 : { low: 0, medium: 1, high: 2 }[c.qualityTier];
      const preset = PRESETS[presetIdx];

      if (!gridRes || gridRes.presetIdx !== presetIdx) {
        rebuildGrid(presetIdx);
        warmRemaining = 90;
        temporalFrames = 0;
        timer.reset();
      }
      const g = gridRes!;

      if (!screenRes || screenRes.w !== w || screenRes.h !== h || Math.abs(screenRes.marchW - Math.max(16, Math.ceil((w * preset.marchScale) / 8) * 8)) > 8) {
        rebuildScreen(w, h, preset.marchScale);
        temporalFrames = 0;
        timer.reset();
      }
      const s = screenRes!;

      // Determine how many fixed 60 Hz sim steps to execute this frame
      let stepsToRun = 0;
      if (warmRemaining > 0) {
        stepsToRun = Math.min(warmRemaining, 12);
        warmRemaining -= stepsToRun;
      } else if (c.animate) {
        const dtWall = lastWallTime >= 0 ? Math.min(Math.max(elapsed - lastWallTime, 0), 0.06) : DT;
        simAccum = Math.min(simAccum + dtWall, DT * 2.5);
        while (simAccum >= DT * 0.85 && stepsToRun < 2) {
          simAccum = Math.max(0, simAccum - DT);
          stepsToRun++;
        }
      }
      lastWallTime = elapsed;

      // Update camera matrices & check temporal discontinuity
      cam.updateMatrixWorld();
      vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      invVP.copy(cam.matrixWorld).multiply(cam.projectionMatrixInverse);
      cam.getWorldDirection(forward);

      const viewMode = Number(p.view ?? 0);
      const camMoved = oldEye.distanceTo(cam.position) > 0.08 || oldDir.dot(forward) < 0.997;
      if (viewMode !== lastViewMode) {
        temporalFrames = 0;
        lastViewMode = viewMode;
      }
      const temporalWeight = temporalFrames === 0 ? 0.0 : camMoved ? 0.18 : 0.55;
      oldEye.copy(cam.position);
      oldDir.copy(forward);

      const beamOn = p.beamOn === false ? 0 : 1;
      const writeRenderUbo = (simTime: number) => {
        vp.toArray(renData, 0);
        invVP.toArray(renData, 16);
        renData.set(
          [
            cam.position.x, cam.position.y, cam.position.z, renderFrame % 64,
            WORLD_MIN[0], WORLD_MIN[1], WORLD_MIN[2], DT,
            WORLD_SIZE[0], WORLD_SIZE[1], WORLD_SIZE[2], simTime,
            shieldPos.x, shieldPos.y, shieldPos.z, shieldRadius,
            keyPos.x, keyPos.y, keyPos.z, beamOn,
            Number(p.thickness ?? 0.75), 0.7, 0.35, 0.3,
            5.0, 6.5, 2.2, 1.6,
            7.0, 720.0, 3.2, viewMode,
            s.marchW, s.marchH, preset.steps, temporalWeight,
            s.bloomW, s.bloomH, 0.0, 0.0,
            s.w, s.h, shieldPos.x + 2.2, shieldPos.z,
          ],
          32,
        );
        device.queue.writeBuffer(renUbo, 0, renData);
      };

      // Run any extra warm-up steps in separate quick submissions so uniforms advance smoothly
      if (stepsToRun > 1) {
        for (let k = 0; k < stepsToRun - 1; k++) {
          const simTime = simFrame * DT;
          writeSimUniforms(simTime, g);
          writeRenderUbo(simTime);
          const warmEnc = device.createCommandEncoder();
          encodeSimStep(warmEnc, g, false);
          device.queue.submit([warmEnc.finish()]);
          simFrame++;
        }
      }

      const simTime = simFrame * DT;
      writeRenderUbo(simTime);

      const encoder = device.createCommandEncoder();
      if (stepsToRun >= 1) {
        writeSimUniforms(simTime, g);
        encodeSimStep(encoder, g, true);
        simFrame++;
      }

      // Stage 3: Stage (rock floor, rear cliff, silhouette figures) + 1,000 stretched GPU sparks
      {
        const pass = encoder.beginRenderPass({
          timestampWrites: timer.writes(3),
          colorAttachments: [
            {
              view: s.sceneColor.createView(),
              clearValue: { r: 0, g: 0, b: 0, a: 1 },
              loadOp: 'clear',
              storeOp: 'store',
            },
          ],
          depthStencilAttachment: {
            view: s.sceneDepth.createView(),
            depthClearValue: 1.0,
            depthLoadOp: 'clear',
            depthStoreOp: 'store',
          },
        });
        pass.setPipeline(pStage);
        pass.setBindGroup(0, g.renGroup0);
        pass.setBindGroup(1, bgStage);
        pass.setVertexBuffer(0, stageVbo);
        pass.draw(stageBuffers.totalVerts);

        if (viewMode === 0) {
          pass.setPipeline(pSparksDraw);
          pass.setBindGroup(0, g.renGroup0);
          pass.setBindGroup(1, bgSparksDraw);
          pass.draw(6, SPARK_COUNT);
        }
        pass.end();
      }

      // Stage 4: Half/0.75-res HDR Volumetric Raymarch + 3x3 Neighborhood-Clamped Temporal Filter
      {
        const mWgX = Math.ceil(s.marchW / 8);
        const mWgY = Math.ceil(s.marchH / 8);
        const pass = encoder.beginComputePass({ timestampWrites: timer.writes(4) });
        pass.setBindGroup(0, g.renGroup0);
        pass.setPipeline(pRaymarch);
        pass.setBindGroup(1, s.bgRaymarch);
        pass.dispatchWorkgroups(mWgX, mWgY);
        pass.setPipeline(pTemporalResolve);
        pass.setBindGroup(1, s.bgTemporalResolve);
        pass.dispatchWorkgroups(mWgX, mWgY);
        pass.setPipeline(pTemporalCopy);
        pass.setBindGroup(1, s.bgTemporalCopy);
        pass.dispatchWorkgroups(mWgX, mWgY);
        pass.end();
      }

      // Stage 5: Quarter-res Bloom Prefilter + Dual-Pass Separable Gaussian Blur
      {
        const bWgX = Math.ceil(s.bloomW / 8);
        const bWgY = Math.ceil(s.bloomH / 8);
        const pass = encoder.beginComputePass({ timestampWrites: timer.writes(5) });
        pass.setBindGroup(0, g.renGroup0);
        pass.setPipeline(pBloomPre);
        pass.setBindGroup(1, s.bgBloomPre);
        pass.dispatchWorkgroups(bWgX, bWgY);

        for (let b = 0; b < 2; b++) {
          pass.setPipeline(pBloomBlurH);
          pass.setBindGroup(1, s.bgBloomAB);
          pass.dispatchWorkgroups(bWgX, bWgY);
          pass.setPipeline(pBloomBlurV);
          pass.setBindGroup(1, s.bgBloomBA);
          pass.dispatchWorkgroups(bWgX, bWgY);
        }
        pass.end();
      }

      // Stage 6: Final Composite + Vignette + ACES Filmic -> Swapchain
      {
        const output = ctx.getCurrentTexture();
        const pass = encoder.beginRenderPass({
          timestampWrites: timer.writes(6),
          colorAttachments: [{ view: output.createView(), loadOp: 'clear', storeOp: 'store' }],
        });
        pass.setPipeline(pComposite);
        pass.setBindGroup(0, g.renGroup0);
        pass.setBindGroup(1, s.bgComposite);
        pass.draw(3);
        pass.end();
      }

      timer.submit(encoder);

      // Blit WebGPU canvas into CompareEngine's WebGL2 scissor/viewport
      canvasTex.needsUpdate = true;
      r.render(blitQuad, orthoCam);

      renderFrame++;
      temporalFrames++;
      if (!resolved && warmRemaining === 0 && simFrame >= 90 && temporalFrames >= 6) {
        resolved = true;
        resolveReady(true);
      }

      const totalBytes = g.bytes + s.bytes + flowData.byteLength + noiseData.byteLength + rock.size * rock.size * 5.3;
      const rows = timer.rows();
      const cells = g.gasDim[0] * g.gasDim[1] * g.gasDim[2];
      lastStats = {
        ...stats(
          7,
          viewMode === 0 ? 3 : 2,
          Math.round(stageBuffers.totalVerts / 3) + (viewMode === 0 ? SPARK_COUNT * 2 : 0) + 1,
          13,
          totalBytes / 1048576,
        ),
        note: 'WebGPU 3D 双网格欧拉流体求解（零传统灯光，纯 3D 扩散火光体）· 左键拖动移动护盾或瞄准喷流',
        diagnostic: {
          title: `WebGPU · ${g.gasDim.join('×')} (${(cells / 1e6).toFixed(2)}M cells)`,
          hint: `${(totalBytes / 1048576).toFixed(1)} MiB · Jacobi ${preset.jacobi} · ${preset.steps} steps`,
          rows,
        },
        profile: {
          native: true,
          timerSupported: !!rows,
          gpuMs: timer.gpuMs,
          pixels: s.w * s.h,
          coreOnly: false,
          canIsolate: false,
          frozenInputs: false,
          textures: 13,
          textureBytes: totalBytes,
          sampledTargets: 7,
        },
      };
    },
    getStats: () => lastStats,
    dispose() {
      if (!resolved) {
        resolved = true;
        resolveReady(false);
      }
      pointer.dispose();
      destroyGrid();
      destroyScreen();
      flowTex.destroy();
      noiseTex.destroy();
      rockTex.destroy();
      stageVbo.destroy();
      sparksBuf.destroy();
      simUbo.destroy();
      renUbo.destroy();
      ctx.unconfigure();
      blitQuad.geometry.dispose();
      blitQuad.material.dispose();
      canvasTex.dispose();
    },
  };
}
