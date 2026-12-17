import * as T from 'three';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';
import { type ValleyLayout, VALLEY_COLORS as colors } from '@shared/scenes/fog-valley';
import { slider, toggle, menu, settings, stats } from '@shared/harness/lab-controls';
import { createPassTimer } from '@shared/harness/webgpu-timer';
import { WebGpuCoverage, countTarget } from '@shared/harness/webgpu-coverage';
import { computeLightDirection } from '@shared/harness/shader-utils';
import type { TechniqueRuntime, RuntimeStats } from '@shared/types/technique';
import { createFroxelVolumetricFogRuntime } from '../froxel-volumetric-fog/demo';
import { valleyGeometry, layout } from './core/valley';
import code from './core/fog.wgsl?raw';

const id = 'fog/temporal-froxel';
const sizes = [
  [80, 45, 48],
  [120, 68, 64],
  [160, 90, 96],
  [240, 135, 128],
] as const;
const controls = [
  menu('grid', '体素网格 / Grid', ['自动 / Auto', ...sizes.map((d) => d.join('×'))]),
  toggle('temporal', '时域重投影 / Temporal'),
  slider('weight', '历史权重 / History', 0.89, 0, 0.97, 0.01),
  slider('samples', '层内采样 / Samples', 4, 1, 8, 1),
  menu('view', '调试 / View', [
    '合成 / Final',
    '散射 / Scattering',
    '透射率 / Transmittance',
    '历史切片 / History slice',
  ]),
  slider('slice', '切片位置 / Slice', 0.72),
  slider('fogDensity', '体积雾密度 / Density', 0.011, 0.008, 0.1, 0.003),
  slider('baseHeight', '雾层海拔 / Base', -0.8, -4, 6, 0.25),
  slider('heightFalloff', '高度衰减 / Falloff', 0.24, 0.05, 0.6, 0.02),
  slider('anisotropyG', '前向散射 / HG', 0.62, 0, 0.86, 0.02),
  slider('sunIntensity', '光柱散射强度 / Sun', 1.1, 0.5, 5.5, 0.15),
  slider('fogFar', '体素远端 / Far', 72, 35, 110, 1),
];
function halton(i: number, base: number) {
  let x = 0,
    s = 1;
  while (i) {
    s /= base;
    x += s * (i % base);
    i = Math.floor(i / base);
  }
  return x;
}

export function createRuntime(adapter?: GPUAdapter | null, valley: ValleyLayout = 'grove'): TechniqueRuntime {
  const { api, p } = settings(controls);
  let active: TechniqueRuntime | undefined,
    disposed = false;
  let device: GPUDevice | undefined;
  function fallback() {
    if (disposed || (!device && active)) return;
    active?.dispose();
    device?.destroy();
    device = undefined;
    active = createFroxelVolumetricFogRuntime(valley);
    for (const key of Object.keys(active.getParams())) if (key in p) active.setParam(key, p[key]);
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
        console.error(e.error.message);
        fallback();
      }
    });
    void gpu.lost.then(() => {
      if (device === gpu) fallback();
    });
    active = setup(gpu, p, api, valley);
    return await active.readyForCapture;
  }
  const ready = start().catch((e) => {
    console.warn(id, e);
    fallback();
    return false;
  });
  return {
    id,
    readyForCapture: ready.then(Boolean),
    get externalGpu() {
      return !!active?.externalGpu;
    },
    get inputScenes() {
      return active?.inputScenes;
    },
    configureNative: (...args) => active?.configureNative?.(...args) ?? false,
    getControls: () => active?.getControls() ?? controls,
    getParams: () => active?.getParams() ?? api.getParams(),
    setParam(k, v) {
      (active ?? api).setParam(k, v);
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
      const s = active?.getStats() ?? stats(0, 0, 0);
      return active?.externalGpu
        ? s
        : {
            ...s,
            diagnostic: {
              title: active ? 'WebGL2 · 分层采样 / Fallback' : 'WebGPU…',
              hint: '时域重投影需要 WebGPU / Temporal requires WebGPU',
            },
          };
    },
    dispose() {
      disposed = true;
      active?.dispose();
      device?.destroy();
    },
  };
}

function setup(
  device: GPUDevice,
  p: ReturnType<typeof settings>['p'],
  api: ReturnType<typeof settings>['api'],
  valley: ValleyLayout,
): TechniqueRuntime {
  const geo = valleyGeometry(device, valley);
  const timer = createPassTimer(device, ['Shadow', 'Scene', 'Inject + history', 'Integrate', 'Apply']);
  const coverage = new WebGpuCoverage(device);
  const canvas = document.createElement('canvas'),
    ctx = canvas.getContext('webgpu')!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format });
  const texture = new T.CanvasTexture(canvas);
  texture.generateMipmaps = false;
  texture.minFilter = T.LinearFilter;
  const quad = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      ...CopyShader,
      uniforms: { tDiffuse: { value: texture }, opacity: { value: 1 } },
      depthTest: false,
      depthWrite: false,
    }),
  );
  const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  ortho.position.z = 1;
  const module = device.createShaderModule({ code });
  const frame = new Float32Array(112);
  const uniform = device.createBuffer({
    size: frame.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const compare = device.createSampler({ compare: 'less-equal', minFilter: 'linear', magFilter: 'linear' });
  const linear = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const repeat = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  });
  const compute = (entryPoint: string) =>
    device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint } });
  const inject = compute('inject'),
    integrate = compute('integrate');
  const opaque = (shadow: boolean) =>
    device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: shadow ? 'shadowVS' : 'sceneVS', buffers: [layout] },
      fragment: shadow ? undefined : { module, entryPoint: 'sceneFS', targets: [{ format: 'rgba16float' }] },
      primitive: { cullMode: 'back' },
      depthStencil: {
        format: 'depth24plus',
        depthWriteEnabled: true,
        depthCompare: 'less-equal',
        depthBias: shadow ? 2 : 0,
        depthBiasSlopeScale: shadow ? 1.5 : 0,
      },
    });
  const lightPipe = opaque(true),
    scenePipe = opaque(false);
  const full = (heat: boolean, depth: boolean) =>
    device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'fullVS' },
      fragment: { module, entryPoint: 'apply', targets: [heat ? countTarget() : { format }] },
      depthStencil: depth
        ? { format: 'depth24plus', depthCompare: 'always', depthWriteEnabled: false }
        : undefined,
    });
  const apply = full(false, false),
    heat = full(true, false),
    tested = full(true, true);
  const light = new T.OrthographicCamera(-26, 26, 26, -26, 2, 115);
  const center = new T.Vector3(0, 3, -10),
    sun = new T.Vector3(),
    forward = new T.Vector3();
  const vp = new T.Matrix4(),
    prev = new T.Matrix4(),
    tmp = new T.Matrix4();
  const oldEye = new T.Vector3(),
    oldDir = new T.Vector3();
  const U = GPUTextureUsage;
  function target(w: number, h: number, format: GPUTextureFormat = 'depth24plus') {
    return device.createTexture({ size: [w, h], format, usage: U.RENDER_ATTACHMENT | U.TEXTURE_BINDING });
  }
  let shadow: GPUTexture, color: GPUTexture, depth: GPUTexture;
  let volumes: GPUTexture[] = [];
  let groups: ReturnType<typeof bind>[] = [];
  function bind(index: number) {
    const entries: Record<number, GPUBindingResource> = {
      0: { buffer: uniform },
      1: shadow.createView(),
      2: compare,
      3: linear,
      4: volumes[1 - index].createView(),
      5: volumes[index].createView(),
      6: volumes[index].createView(),
      7: volumes[2].createView(),
      8: volumes[2].createView(),
      9: color.createView(),
      10: depth.createView(),
      11: { buffer: geo.models },
      12: geo.stone.createView(),
      13: repeat,
    };
    function group(pipe: GPURenderPipeline | GPUComputePipeline, ...slots: number[]) {
      return device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: slots.map((binding) => ({ binding, resource: entries[binding] })),
      });
    }
    const composite = (pipe: GPURenderPipeline) => group(pipe, 0, 3, 6, 8, 9, 10);
    return {
      shadow: group(lightPipe, 0, 11),
      scene: group(scenePipe, 0, 1, 2, 11, 12, 13),
      inject: group(inject, 0, 1, 2, 3, 4, 5),
      integrate: group(integrate, 0, 6, 7),
      apply: composite(apply),
      heat: composite(heat),
      tested: composite(tested),
    };
  }
  let elapsed = 0,
    sequence = 0,
    historyKey = '',
    inputsKey = '',
    ping = 0,
    grid = -1;
  let last: RuntimeStats = stats(0, 0, 0);
  let resolve!: (ok: boolean) => void;
  const ready = new Promise<boolean>((done) => {
    resolve = done;
  });
  let propsReady = false;
  void geo.valley.propsReady.then(() => {
    propsReady = true;
  });
  return {
    id,
    ...api,
    externalGpu: true,
    readyForCapture: ready,
    setParam(k, v) {
      api.setParam(k, v);
      timer.reset();
    },
    configureNative(core, m, l) {
      coverage.configure(core, m, l);
      inputsKey = '';
      timer.reset();
      return true;
    },
    update(t) {
      elapsed = t;
    },
    prepareFrame() {},
    renderViewport(r, cam, v, c) {
      const w = Math.max(1, Math.round(v.width * r.getPixelRatio())),
        h = Math.max(1, Math.round(v.height * r.getPixelRatio()));
      const res = c.shadowMapSize;
      let dirty = geo.update(elapsed, c.animate);
      if (!color || canvas.width !== w || canvas.height !== h) {
        texture.dispose();
        canvas.width = w;
        canvas.height = h;
        color?.destroy();
        depth?.destroy();
        color = target(w, h, 'rgba16float');
        depth = target(w, h);
        dirty = true;
      }
      if (shadow?.width !== res) {
        shadow?.destroy();
        shadow = target(res, res);
        dirty = true;
      }
      const level = +p.grid ? +p.grid - 1 : { low: 0, medium: 1, high: 2 }[c.qualityTier];
      const [x, y, z] = sizes[level];
      if (grid !== level) {
        grid = level;
        volumes.forEach((t) => t.destroy());
        volumes = Array.from({ length: 3 }, () =>
          device.createTexture({
            dimension: '3d',
            format: 'rgba16float',
            size: [x, y, z],
            usage: U.STORAGE_BINDING | U.TEXTURE_BINDING,
          }),
        );
        dirty = true;
      }
      if (dirty) {
        groups = [bind(0), bind(1)];
        inputsKey = '';
        historyKey = '';
        timer.reset();
      }
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, sun);
      light.position.copy(center).addScaledVector(sun, 52);
      light.lookAt(center);
      light.updateMatrixWorld();
      vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      cam.getWorldDirection(forward);
      const key = [
        c.lightAzimuthDeg,
        c.lightElevationDeg,
        c.animate,
        c.hideFog,
        p.temporal,
        p.fogFar,
        p.fogDensity,
        p.baseHeight,
        p.heightFalloff,
        p.sunIntensity,
        p.samples,
      ].join('/');
      const cut = key !== historyKey || oldEye.distanceTo(cam.position) > 3 || oldDir.dot(forward) < 0.9;
      if (cut) {
        sequence = 0;
        historyKey = key;
      }
      const idx = (sequence % 64) + 1;
      vp.toArray(frame, 0);
      tmp.copy(vp).invert().toArray(frame, 16);
      prev.toArray(frame, 32);
      tmp.multiplyMatrices(light.projectionMatrix, light.matrixWorldInverse).toArray(frame, 48);
      cam.position.toArray(frame, 64);
      frame[67] = c.animate ? elapsed : 1.2;
      forward.toArray(frame, 68);
      frame[71] = +p.fogFar;
      sun.toArray(frame, 72);
      frame[75] = +p.sunIntensity;
      frame.set([x, y, z, 0, c.hideFog ? 0 : +p.fogDensity, +p.baseHeight, +p.heightFalloff, +p.anisotropyG], 76);
      frame.set(
        p.temporal
          ? [
              halton(idx, 2) - 0.5,
              halton(idx, 3) - 0.5,
              halton(idx, 5),
              Math.min(+p.weight, sequence / (sequence + 1)),
            ]
          : [0, 0, 0.5, 0],
        84,
      );
      [
        colors.fogColor,
        colors.sunScatterColor,
        colors.skyZenith,
        colors.skyHorizon,
        colors.sunLightColor,
      ].forEach((col, i) => col.toArray(frame, 88 + i * 4));
      frame.set([+p.samples, +p.view, +p.slice, 0], 108);
      device.queue.writeBuffer(uniform, 0, frame);
      oldEye.copy(cam.position);
      oldDir.copy(forward);
      prev.copy(vp);
      const encoder = device.createCommandEncoder();
      const g = groups[ping];
      ping = 1 - ping;
      const input = [...vp.elements, c.lightAzimuthDeg, c.lightElevationDeg, c.animate].join('/');
      const frozen = coverage.core && input === inputsKey;
      inputsKey = input;
      let calls = 0,
        triangles = 0;
      if (!frozen) {
        for (const isShadow of [true, false]) {
          const pass = encoder.beginRenderPass({
            timestampWrites: timer.writes(isShadow ? 0 : 1),
            colorAttachments: isShadow
              ? []
              : [{ view: color.createView(), loadOp: 'clear', storeOp: 'store' }],
            depthStencilAttachment: {
              view: (isShadow ? shadow : depth).createView(),
              depthClearValue: 1,
              depthLoadOp: 'clear',
              depthStoreOp: 'store',
            },
          });
          pass.setPipeline(isShadow ? lightPipe : scenePipe);
          pass.setBindGroup(0, isShadow ? g.shadow : g.scene);
          for (const item of geo.items)
            if (!isShadow || item.castsShadow) {
              item.draw(pass);
              calls++;
              triangles += item.triangles;
            }
          pass.end();
        }
      }
      for (const first of [true, false]) {
        const pass = encoder.beginComputePass({ timestampWrites: timer.writes(first ? 2 : 3) });
        pass.setPipeline(first ? inject : integrate);
        pass.setBindGroup(0, first ? g.inject : g.integrate);
        pass.dispatchWorkgroups(Math.ceil(x / 8), Math.ceil(y / 8), first ? z : 1);
        pass.end();
      }
      const output = ctx.getCurrentTexture();
      const pass = encoder.beginRenderPass({
        timestampWrites: timer.writes(4),
        colorAttachments: [{ view: output.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(apply);
      pass.setBindGroup(0, g.apply);
      pass.draw(3);
      pass.end();
      timer.submit(encoder);
      coverage.replay(output, v, (pass, phase) => {
        const geometric = phase === 'geometry';
        pass.setPipeline(geometric ? heat : tested);
        pass.setBindGroup(0, geometric ? g.heat : g.tested);
        pass.draw(3);
      });
      texture.needsUpdate = true;
      r.render(quad, ortho);
      sequence++;
      if (propsReady && sequence >= 12) resolve(true);
      const bytes = x * y * z * 24;
      const rows = timer.rows();
      last = {
        ...stats(
          frozen ? 3 : 5,
          calls + 1,
          triangles + 1,
          6,
          ((frozen ? 0 : res * res * 4 + w * h * 12) + w * h * 16 + x * y * z * 32) / 1048576,
        ),
        shadowMapRes: res,
        diagnostic: {
          title: 'WebGPU · ' + [x, y, z].join('×'),
          hint:
            (bytes / 1048576).toFixed(1) +
            ' MiB · ' +
            (p.temporal ? 'History ' + Math.min(sequence, 64) : 'Spatial'),
          rows: frozen ? rows?.slice(2) : rows,
        },
        profile: {
          native: true,
          timerSupported: !!rows,
          gpuMs: timer.gpuMs,
          pixels: coverage.pixels,
          fill: coverage.sample,
          coreOnly: coverage.core,
          canIsolate: true,
          frozenInputs: frozen,
          textures: frozen ? 6 : 7,
          textureBytes: bytes + res * res * 4 + w * h * 12 + (frozen ? 0 : geo.stone.width * geo.stone.height * 4),
          sampledTargets: 6,
        },
      };
    },
    getStats: () => last,
    dispose() {
      resolve(false);
      geo.valley.dispose();
      ctx.unconfigure();
      quad.geometry.dispose();
      quad.material.dispose();
      texture.dispose();
    },
  };
}
