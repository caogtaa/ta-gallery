import * as THREE from 'three';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';
import { menu, slider, settings, stats } from '@shared/harness/lab-controls';
import { computeLightDirection } from '@shared/harness/shader-utils';
import { createPassTimer } from '@shared/harness/webgpu-timer';
import { surfacePointer } from '@shared/harness/surface-pointer';
import type { GlobalConstraints, RuntimeStats, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import { createVoxelizedParticlesWebGL2Fallback } from './fallback-webgl2';
import wgslCode from './core/voxel-particles.wgsl?raw';

const ID = 'vfx-decals/voxelized-particles';
const DT = 1 / 60;
const BUDGETS = [32768, 98304, 262144] as const;
const MAX_PARTICLES = BUDGETS[2];
const GRID_DIMS = [64, 96, 128] as const;
const WORLD_MIN: [number, number, number] = [-6.0, 0.0, -6.0];
const WORLD_EXTENT = 12.0;

const controls = [
  menu('budget', '粒子数量 / Particle Pool', ['3.2 万 · 32K', '9.8 万 · 96K', '26.2 万 · 262K'], 1),
  menu('gridRes', '体素网格 / Voxel Grid', ['自动 / Auto', '64³', '96³', '128³'], 0),
  menu('formation', '动力学形态 / Formation', [
    '火山涡旋柱 / Volcanic Plume',
    '坍缩尘暴球 / Dust Cluster',
    '双螺旋喷泉 / Twin Helix',
  ]),
  menu('view', '诊断对比视图 / Diagnostic View', [
    '完整三线性体素自阴影 / Full Trilinear',
    '对比：体素自阴影开 vs 无遮蔽 / ON vs OFF',
    '对比：三线性过滤 vs 最近邻体素 / Trilinear vs Nearest',
    '纯白模体素自阴影与 AO / Shadow & AO Clay',
    '3D 体素密度与透射切面 / Voxel Grid Slice',
  ]),
  menu('palette', '材质配色 / Palette', [
    '熔岩灰烬 / Volcanic Ash',
    '积雨云团 / Storm Cloud',
    '荧光孢子 / Cyber Spores',
  ]),
  menu('interactForce', '左键力场 / LMB Force', [
    '引力漩涡 / Vortex Attractor',
    '冲击排斥 / Repulse Blast',
  ]),
  slider('shadowDensity', '体素消光系数 / Extinction', 1.85, 0.2, 4.0, 0.05),
  slider('aoStrength', '三线性环境遮蔽 / Trilinear AO', 1.65, 0.0, 3.0, 0.05),
  slider('particleSize', '粒子半径 / Radius', 0.11, 0.04, 0.22, 0.005),
  slider('turbulence', '旋涡湍流 / Curl Turbulence', 1.25, 0.0, 2.8, 0.05),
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
    active = createVoxelizedParticlesWebGL2Fallback(controls, api.getParams());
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

function createInitialParticles(formation: number): Float32Array {
  const data = new Float32Array(MAX_PARTICLES * 8);
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const seed = Math.abs(Math.sin(i * 12.9898 + 78.233) * 43758.5453) % 1;
    const r1 = ((i * 0.6180339887) % 1);
    const r2 = ((i * 0.3819660113 + seed * 0.5) % 1);
    const r3 = ((i * 0.7548776662 + seed * 0.25) % 1);
    const angle = r1 * Math.PI * 2;
    const rad = Math.sqrt(r2);

    let px = 0;
    let py = 1;
    let pz = 0;
    let vx = 0;
    let vy = 0;
    let vz = 0;

    if (formation === 1) {
      const phi = Math.acos(1 - 2 * r2);
      const sr = 1.1 + Math.pow(r3, 0.65) * 3.0;
      const dx = Math.sin(phi) * Math.cos(angle);
      const dy = Math.cos(phi);
      const dz = Math.sin(phi) * Math.sin(angle);
      px = dx * sr;
      py = 4.35 + dy * sr;
      pz = dz * sr;
      vx = -dz * 2.2;
      vy = 0.2 * (seed - 0.5);
      vz = dx * 2.2;
    } else if (formation === 2) {
      const side = (i & 1) === 0 ? 1 : -1;
      const h = 0.3 + r3 * 6.5;
      const spread = (1.0 - r3 * 0.65) * 2.1 + rad * 0.7;
      px = Math.cos(angle * side + r3 * 3.0) * spread;
      py = h;
      pz = Math.sin(angle * side + r3 * 3.0) * spread;
      vx = -Math.sin(angle) * 1.4;
      vy = 2.4 - r3 * 3.8;
      vz = Math.cos(angle) * 1.4;
    } else {
      // Staggered volcanic plume from base to mushroom cap so startup frame is instantly sculpted
      const h = 0.2 + r3 * 7.2;
      const capSpread = h > 3.8 ? (h - 3.8) * 0.66 : 0;
      const spread = 1.25 + capSpread;
      px = Math.cos(angle + h * 0.35) * rad * spread;
      py = h;
      pz = Math.sin(angle + h * 0.35) * rad * spread;
      vx = -Math.sin(angle) * 1.6;
      vy = 2.6 - r3 * 2.2;
      vz = Math.cos(angle) * 1.6;
    }

    const base = i * 8;
    data[base + 0] = px;
    data[base + 1] = py;
    data[base + 2] = pz;
    data[base + 3] = r3; // staggered initial age [0..1]
    data[base + 4] = vx;
    data[base + 5] = vy;
    data[base + 6] = vz;
    data[base + 7] = seed;
  }
  return data;
}

function setupWebGPU(
  device: GPUDevice,
  p: ReturnType<typeof settings>['p'],
  api: ReturnType<typeof settings>['api'],
): TechniqueRuntime {
  const U = GPUTextureUsage;
  const timer = createPassTimer(device, [
    'Clear Voxels',
    'Sim + Voxelize',
    'Resolve Density',
    'Bake 3D Shadow/AO',
    'Stage + Particles',
  ]);

  // Offscreen WebGPU canvas blitted into CompareEngine WebGL2 viewport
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

  // Samplers (trilinear linearClamp vs blocky nearestClamp for side-by-side filtering comparison)
  const linearClamp = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    addressModeW: 'clamp-to-edge',
  });
  const nearestClamp = device.createSampler({
    minFilter: 'nearest',
    magFilter: 'nearest',
    mipmapFilter: 'nearest',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    addressModeW: 'clamp-to-edge',
  });

  // Uniform buffer: 2 mat4 (32 floats) + 9 vec4 (36 floats) = 68 floats = 272 bytes
  const uboData = new Float32Array(68);
  const ubo = device.createBuffer({
    size: uboData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  // Persistent GPU particle storage buffer (262,144 × 32 B = 8.0 MiB)
  const particlesBuf = device.createBuffer({
    size: MAX_PARTICLES * 32,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const uploadInitialParticles = (formation: number) => {
    const init = createInitialParticles(formation);
    device.queue.writeBuffer(particlesBuf, 0, init.buffer as ArrayBuffer);
  };
  uploadInitialParticles(0);

  const shaderMod = device.createShaderModule({ code: wgslCode });

  // Explicit BindGroupLayouts for clean validation across every compute & render pass
  const ALL_STAGES = GPUShaderStage.COMPUTE | GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const g0Layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: ALL_STAGES, buffer: { type: 'uniform' } },
      { binding: 1, visibility: ALL_STAGES, sampler: { type: 'filtering' } },
      { binding: 2, visibility: ALL_STAGES, sampler: { type: 'non-filtering' } },
    ],
  });

  const g1ClearLayout = device.createBindGroupLayout({
    entries: [
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
    ],
  });
  const g1SimLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
    ],
  });
  const g1ResolveLayout = device.createBindGroupLayout({
    entries: [
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '3d' } },
    ],
  });
  const g1BakeLayout = device.createBindGroupLayout({
    entries: [
      { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '3d', sampleType: 'float' } },
      { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '3d' } },
    ],
  });
  const g1RenderLayout = device.createBindGroupLayout({
    entries: [
      { binding: 5, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d', sampleType: 'float' } },
      { binding: 7, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d', sampleType: 'float' } },
    ],
  });

  const group0 = device.createBindGroup({
    layout: g0Layout,
    entries: [
      { binding: 0, resource: { buffer: ubo } },
      { binding: 1, resource: linearClamp },
      { binding: 2, resource: nearestClamp },
    ],
  });

  const makeCompute = (entryPoint: string, g1: GPUBindGroupLayout) =>
    device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [g0Layout, g1] }),
      compute: { module: shaderMod, entryPoint },
    });

  const pClear = makeCompute('clearVoxelGrid', g1ClearLayout);
  const pSim = makeCompute('simAndVoxelize', g1SimLayout);
  const pResolve = makeCompute('resolveDensity', g1ResolveLayout);
  const pBake = makeCompute('bakeVoxelLighting', g1BakeLayout);

  const renderLayout = device.createPipelineLayout({ bindGroupLayouts: [g0Layout, g1RenderLayout] });
  const pStage = device.createRenderPipeline({
    layout: renderLayout,
    vertex: { module: shaderMod, entryPoint: 'stageVS' },
    fragment: { module: shaderMod, entryPoint: 'stageFS', targets: [{ format: swapFormat }] },
    primitive: { topology: 'triangle-list' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
  });
  const pParticles = device.createRenderPipeline({
    layout: renderLayout,
    vertex: { module: shaderMod, entryPoint: 'particleVS' },
    fragment: { module: shaderMod, entryPoint: 'particleFS', targets: [{ format: swapFormat }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
  });
  const pSlice = device.createRenderPipeline({
    layout: renderLayout,
    vertex: { module: shaderMod, entryPoint: 'sliceVS' },
    fragment: {
      module: shaderMod,
      entryPoint: 'sliceFS',
      targets: [
        {
          format: swapFormat,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        },
      ],
    },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
  });

  // Dynamic 3D voxel grid resources (rebuilt when gridRes / qualityTier changes)
  interface VoxelGridResources {
    dim: number;
    atomicBuf: GPUBuffer;
    densityTex: GPUTexture;
    lightTex: GPUTexture;
    bgClear: GPUBindGroup;
    bgSim: GPUBindGroup;
    bgResolve: GPUBindGroup;
    bgBake: GPUBindGroup;
    bgRender: GPUBindGroup;
    bytes: number;
  }
  let voxelRes: VoxelGridResources | null = null;

  function destroyVoxelGrid() {
    if (!voxelRes) return;
    voxelRes.atomicBuf.destroy();
    voxelRes.densityTex.destroy();
    voxelRes.lightTex.destroy();
    voxelRes = null;
  }

  function rebuildVoxelGrid(dim: number) {
    destroyVoxelGrid();
    const cells = dim * dim * dim;
    const atomicBytes = cells * 2 * 4;
    const atomicBuf = device.createBuffer({
      size: atomicBytes,
      usage: GPUBufferUsage.STORAGE,
    });
    const densityTex = device.createTexture({
      dimension: '3d',
      size: [dim, dim, dim],
      format: 'rgba16float',
      usage: U.STORAGE_BINDING | U.TEXTURE_BINDING,
    });
    const lightTex = device.createTexture({
      dimension: '3d',
      size: [dim, dim, dim],
      format: 'rgba16float',
      usage: U.STORAGE_BINDING | U.TEXTURE_BINDING,
    });

    const bgClear = device.createBindGroup({
      layout: g1ClearLayout,
      entries: [{ binding: 1, resource: { buffer: atomicBuf } }],
    });
    const bgSim = device.createBindGroup({
      layout: g1SimLayout,
      entries: [
        { binding: 0, resource: { buffer: particlesBuf } },
        { binding: 1, resource: { buffer: atomicBuf } },
      ],
    });
    const bgResolve = device.createBindGroup({
      layout: g1ResolveLayout,
      entries: [
        { binding: 1, resource: { buffer: atomicBuf } },
        { binding: 2, resource: densityTex.createView() },
      ],
    });
    const bgBake = device.createBindGroup({
      layout: g1BakeLayout,
      entries: [
        { binding: 3, resource: densityTex.createView() },
        { binding: 4, resource: lightTex.createView() },
      ],
    });
    const bgRender = device.createBindGroup({
      layout: g1RenderLayout,
      entries: [
        { binding: 5, resource: { buffer: particlesBuf } },
        { binding: 6, resource: lightTex.createView() },
        { binding: 7, resource: densityTex.createView() },
      ],
    });

    const bytes = atomicBytes + cells * 8 * 2;
    voxelRes = { dim, atomicBuf, densityTex, lightTex, bgClear, bgSim, bgResolve, bgBake, bgRender, bytes };
  }

  let depthTex: GPUTexture | null = null;
  let screenW = 0;
  let screenH = 0;

  function ensureScreen(w: number, h: number) {
    if (depthTex && screenW === w && screenH === h) return;
    depthTex?.destroy();
    canvasTex.dispose();
    canvas.width = w;
    canvas.height = h;
    screenW = w;
    screenH = h;
    depthTex = device.createTexture({
      size: [w, h],
      format: 'depth24plus',
      usage: U.RENDER_ATTACHMENT,
    });
  }

  // LMB interactive 3D attractor / repulsor via shared surfacePointer (Agent.md compliant)
  const interactPos = new THREE.Vector3(0, 3.8, 0);
  let interactActive = false;
  const hitPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const hitPt = new THREE.Vector3();
  const pointer = surfacePointer(
    () => true,
    (ray) => {
      // Intersect camera-aligned vertical plane passing through the cloud core (0, *, 0)
      hitPlane.set(new THREE.Vector3(0, 0, 1), 0);
      if (!ray.ray.intersectPlane(hitPlane, hitPt)) return false;
      if (hitPt.x < -5.8 || hitPt.x > 5.8 || hitPt.y < 0.2 || hitPt.y > 10.5) return false;
      interactPos.set(hitPt.x, hitPt.y, THREE.MathUtils.clamp(hitPt.z, -3.5, 3.5));
      interactActive = true;
      return true;
    },
  );

  const vp = new THREE.Matrix4();
  const invVP = new THREE.Matrix4();
  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const lightDir = new THREE.Vector3(0.55, 0.72, 0.42).normalize();

  let simTime = 0;
  let lastFormation = 0;
  let warmRemaining = 36;
  let resolveReady!: (ok: boolean) => void;
  const readyForCapture = new Promise<boolean>((done) => {
    resolveReady = done;
  });
  let resolved = false;
  let lastStats: RuntimeStats = stats(5, 2, BUDGETS[1] * 2);

  function writeUniforms(
    cam: THREE.PerspectiveCamera,
    dim: number,
    particleCount: number,
    dtStep: number,
    tNow: number,
    animate: boolean,
  ) {
    vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    invVP.copy(cam.matrixWorld).multiply(cam.projectionMatrixInverse);
    camRight.setFromMatrixColumn(cam.matrixWorld, 0).normalize();
    camUp.setFromMatrixColumn(cam.matrixWorld, 1).normalize();

    const forceSign = Number(p.interactForce ?? 0) === 1 ? -1.0 : 1.0;
    const interactStrength = interactActive ? forceSign : 0.0;

    vp.toArray(uboData, 0);
    invVP.toArray(uboData, 16);
    uboData.set(
      [
        camRight.x, camRight.y, camRight.z, Number(p.particleSize ?? 0.11),
        camUp.x, camUp.y, camUp.z, tNow,
        cam.position.x, cam.position.y, cam.position.z, dtStep,
        lightDir.x, lightDir.y, lightDir.z, Number(p.shadowDensity ?? 1.85),
        dim, dim, dim, particleCount,
        WORLD_MIN[0], WORLD_MIN[1], WORLD_MIN[2], WORLD_EXTENT,
        interactPos.x, interactPos.y, interactPos.z, interactStrength,
        Number(p.formation ?? 0), Number(p.view ?? 0), Number(p.palette ?? 0), Number(p.aoStrength ?? 1.65),
        Number(p.turbulence ?? 1.25), animate ? 1.0 : 0.0, screenW, screenH,
      ],
      32,
    );
    device.queue.writeBuffer(ubo, 0, uboData);
  }

  return {
    id: ID,
    ...api,
    externalGpu: true,
    readyForCapture,
    setParam(k, v) {
      api.setParam(k, v);
      if (k === 'formation') {
        const nextF = Number(v);
        if (nextF !== lastFormation) {
          lastFormation = nextF;
          uploadInitialParticles(nextF);
          warmRemaining = 24;
        }
      }
      timer.reset();
    },
    update(_t: number, c: GlobalConstraints) {
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, lightDir);
      // Ensure a sculptural elevated sun angle if constraints are very low so voxel shadows stay readable
      if (lightDir.y < 0.12) {
        lightDir.y = 0.12;
        lightDir.normalize();
      }
    },
    prepareFrame() {},
    renderViewport(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, v: ViewportRect, c: GlobalConstraints) {
      pointer.bind(r.domElement, cam, v);
      const dpr = Math.min(r.getPixelRatio(), 2);
      const w = Math.max(2, Math.round(v.width * dpr));
      const h = Math.max(2, Math.round(v.height * dpr));
      ensureScreen(w, h);

      const gridChoice = Number(p.gridRes ?? 0);
      const targetDim = gridChoice > 0 ? GRID_DIMS[gridChoice - 1] : GRID_DIMS[{ low: 0, medium: 1, high: 2 }[c.qualityTier]];
      if (!voxelRes || voxelRes.dim !== targetDim) {
        rebuildVoxelGrid(targetDim);
        timer.reset();
      }
      const g = voxelRes!;
      const particleCount = BUDGETS[Number(p.budget ?? 1)] ?? BUDGETS[1];

      cam.updateMatrixWorld();

      // Quick warm-up steps on first load or formation switch so billows & self-shadows form immediately
      if (warmRemaining > 0) {
        const steps = Math.min(warmRemaining, 8);
        warmRemaining -= steps;
        for (let k = 0; k < steps; k++) {
          simTime += DT;
          writeUniforms(cam, g.dim, particleCount, DT, simTime, true);
          const wEnc = device.createCommandEncoder();
          const cPass = wEnc.beginComputePass();
          cPass.setBindGroup(0, group0);
          cPass.setPipeline(pClear);
          cPass.setBindGroup(1, g.bgClear);
          cPass.dispatchWorkgroups(Math.ceil((g.dim * g.dim * g.dim * 2) / 128));
          cPass.setPipeline(pSim);
          cPass.setBindGroup(1, g.bgSim);
          cPass.dispatchWorkgroups(Math.ceil(particleCount / 128));
          cPass.end();
          device.queue.submit([wEnc.finish()]);
        }
      }

      const animate = c.animate;
      if (animate) {
        simTime += DT;
      }
      writeUniforms(cam, g.dim, particleCount, animate ? DT : 0, simTime, animate);
      interactActive = false;

      const wg3 = g.dim >> 2;
      const encoder = device.createCommandEncoder();

      // Pass 0: Clear 3D Atomic Voxel Buffer
      {
        const pass = encoder.beginComputePass({ timestampWrites: timer.writes(0) });
        pass.setBindGroup(0, group0);
        pass.setPipeline(pClear);
        pass.setBindGroup(1, g.bgClear);
        pass.dispatchWorkgroups(Math.ceil((g.dim * g.dim * g.dim * 2) / 128));
        pass.end();
      }

      // Pass 1: Simulate Persistent GPU Particles & Brute-Force Atomic Voxelization
      {
        const pass = encoder.beginComputePass({ timestampWrites: timer.writes(1) });
        pass.setBindGroup(0, group0);
        pass.setPipeline(pSim);
        pass.setBindGroup(1, g.bgSim);
        pass.dispatchWorkgroups(Math.ceil(particleCount / 128));
        pass.end();
      }

      // Pass 2: Resolve Integer Atomic Voxels -> 3D RGBA16F Optical Density Volume
      {
        const pass = encoder.beginComputePass({ timestampWrites: timer.writes(2) });
        pass.setBindGroup(0, group0);
        pass.setPipeline(pResolve);
        pass.setBindGroup(1, g.bgResolve);
        pass.dispatchWorkgroups(wg3, wg3, wg3);
        pass.end();
      }

      // Pass 3: Bake 3D Directional Self-Shadow Transmittance + Volumetric AO + Ember Bounce
      {
        const pass = encoder.beginComputePass({ timestampWrites: timer.writes(3) });
        pass.setBindGroup(0, group0);
        pass.setPipeline(pBake);
        pass.setBindGroup(1, g.bgBake);
        pass.dispatchWorkgroups(wg3, wg3, wg3);
        pass.end();
      }

      // Pass 4: Render Basalt Arena Floor (Voxel Shadow Receiver) + Instanced Sphere-Impostor Particles
      {
        const output = ctx.getCurrentTexture();
        const pass = encoder.beginRenderPass({
          timestampWrites: timer.writes(4),
          colorAttachments: [
            {
              view: output.createView(),
              clearValue: { r: 0.03, g: 0.04, b: 0.06, a: 1 },
              loadOp: 'clear',
              storeOp: 'store',
            },
          ],
          depthStencilAttachment: {
            view: depthTex!.createView(),
            depthClearValue: 1.0,
            depthLoadOp: 'clear',
            depthStoreOp: 'store',
          },
        });
        pass.setBindGroup(0, group0);
        pass.setBindGroup(1, g.bgRender);

        pass.setPipeline(pStage);
        pass.draw(3);

        pass.setPipeline(pParticles);
        pass.draw(6, particleCount);

        if (Number(p.view ?? 0) === 4) {
          pass.setPipeline(pSlice);
          pass.draw(6);
        }
        pass.end();
      }

      timer.submit(encoder);

      // Blit WebGPU swapchain into CompareEngine viewport
      canvasTex.needsUpdate = true;
      r.render(blitQuad, orthoCam);

      if (!resolved && warmRemaining === 0) {
        resolved = true;
        resolveReady(true);
      }

      const totalBytes = g.bytes + MAX_PARTICLES * 32 + w * h * 8;
      const rows = timer.rows();
      lastStats = {
        ...stats(5, 2, particleCount * 2 + 2, 2, totalBytes / 1048576),
        note: `WebGPU ${(particleCount / 1000).toFixed(0)}K 粒子原子体素化（${g.dim}³ 网格）+ 单次硬件三线性 3D 自阴影/AO · 左键拖动施加漩涡/冲击力场`,
        diagnostic: {
          title: `WebGPU · ${(particleCount / 1000).toFixed(0)}K Particles · ${g.dim}³ Voxels`,
          hint: `${(totalBytes / 1048576).toFixed(1)} MiB · 1-tap trilinear self-shadow & 3D AO`,
          rows,
        },
        profile: {
          native: true,
          timerSupported: !!rows,
          gpuMs: timer.gpuMs,
          pixels: w * h,
          coreOnly: false,
          canIsolate: false,
          frozenInputs: false,
          textures: 2,
          textureBytes: totalBytes,
          sampledTargets: 5,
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
      destroyVoxelGrid();
      depthTex?.destroy();
      particlesBuf.destroy();
      ubo.destroy();
      ctx.unconfigure();
      blitQuad.geometry.dispose();
      blitQuad.material.dispose();
      canvasTex.dispose();
    },
  };
}
