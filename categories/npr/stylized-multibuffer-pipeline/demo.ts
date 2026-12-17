import { createStrokes } from './strokes';
import * as T from 'three';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';
import { createNprStage } from '@shared/scenes/npr-stage';
import { computeLightDirection } from '@shared/harness/shader-utils';
import { createPassTimer } from '@shared/harness/webgpu-timer';
import { WebGpuCoverage, countTarget } from '@shared/harness/webgpu-coverage';
import { menu, slider, settings, stats, toggle } from '@shared/harness/lab-controls';
import type { TechniqueRuntime, ViewportRect, CoverageLayer } from '@shared/types/technique';
import { geometry } from './geometry';
import shader from './core/paint.wgsl?raw';

const id = 'npr/stylized-multibuffer-pipeline';
const views = [
  '合成 / Beauty',
  '原始着色 / Color',
  '材质 ID / Material',
  '世界法线 / Normal',
  '线性深度 / Depth',
  '几何运动 / Velocity',
  '光流校正 / Residual flow',
  '笔触半径 / Radius',
  '当前笔触 / Current',
  '历史接受 / History',
  '左右对照 / Before and after',
];

export function createRuntime(adapter: GPUAdapter | null | undefined): TechniqueRuntime {
  const { api, p } = settings([
    menu('view', '调试视图 / View', views),
    toggle('route', '材质分流 / ID routing'),
    slider('cards', '树冠笔触卡片 / Cards', 1, 0, 2, 0.05),
    slider('radius', '笔触半径 / Radius', 1, 0.3, 2.4, 0.05),
    slider('paint', '厚涂 / Impasto', 1.25, 0, 3),
    slider('ink', '边缘沉色 / Ink', 0.76, 0, 1.5),
    slider('paper', '纸纹 / Paper', 0.65, 0, 2),
    toggle('history', '时域重投影 / Reproject'),
    slider('weight', '历史权重 / History', 0.85, 0, 0.97),
    toggle('flow', '局部光流校正 / Optical flow'),
  ]);
  let done = false,
    backend: ReturnType<typeof createRenderer> | undefined;
  let fallback: TechniqueRuntime | undefined;
  let ready!: (ok: boolean) => void;
  const readyForCapture = new Promise<boolean>((resolve) => (ready = resolve));
  const sun = new T.Vector3();
  const stage = createNprStage({
    defaultCharacter: 'michelle',
    createMaterial: () => new T.MeshBasicMaterial(),
  });
  async function recover(reason?: unknown) {
    if (done || fallback) return;
    if (reason) console.warn(id, reason);
    const old = backend;
    backend = undefined;
    old?.dispose();
    const mod = await import('../kuwahara-painterly/demo');
    if (done || fallback) return;
    fallback = mod.createKuwaharaPainterlyRuntime();
    ready(false);
  }
  async function start() {
    if (!adapter) return recover();
    const device = await adapter.requestDevice({
      requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [],
    });
    if (done) {
      device.destroy();
      return;
    }
    device.addEventListener('uncapturederror', (e) => {
      if (backend) void recover(e.error.message);
    });
    void device.lost.then((info) => {
      if (info.reason !== 'destroyed') void recover(info.message);
    });
    try {
      backend = createRenderer(device, stage);
    } catch (error) {
      device.destroy();
      throw error;
    }
  }
  void start().catch(recover);
  return {
    id,
    ...api,
    readyForCapture,
    get externalGpu() {
      return !!backend;
    },
    get auxiliary() {
      return fallback?.auxiliary;
    },
    getControls: () => fallback?.getControls() ?? api.getControls(),
    getParams: () => fallback?.getParams() ?? api.getParams(),
    setParam(k, v) {
      if (fallback) return fallback.setParam(k, v);
      api.setParam(k, v);
      if (k !== 'view') backend?.reset();
    },
    configureNative(core, mode, layer) {
      if (!backend) return false;
      backend.coverage.configure(core, mode, layer);
      backend.reset();
      return true;
    },
    update(t, c) {
      if (fallback) return fallback.update(t, c);
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, sun);
      stage.update(t, c, sun);
    },
    prepareFrame(r, c) {
      fallback?.prepareFrame(r, c);
    },
    renderViewport(r, cam, v, c) {
      if (fallback) return fallback.renderViewport(r, cam, v, c);
      if (!backend) return;
      backend.draw(r, cam, v, sun, p, c.qualityTier === 'low' ? 0.65 : c.qualityTier === 'medium' ? 0.86 : 1);
      if (stage.getCharacter()) ready(true);
    },
    getStats() {
      if (fallback)
        return {
          ...fallback.getStats(),
          diagnostic: { title: 'WebGL2 · Kuwahara', hint: '兼容预览 · 无时域历史 / Spatial only' },
        };
      return backend?.report() ?? stats();
    },
    dispose() {
      done = true;
      ready(false);
      backend?.dispose();
      fallback?.dispose();
      stage.dispose();
    },
  };
}

function createRenderer(device: GPUDevice, stage: ReturnType<typeof createNprStage>) {
  const canvas = document.createElement('canvas'),
    ctx = canvas.getContext('webgpu')!,
    format = navigator.gpu.getPreferredCanvasFormat();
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
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  camera.position.z = 1;
  const module = device.createShaderModule({ code: shader });
  const frame = device.createBuffer({ size: 272, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const data = new Float32Array(68);
  const timer = createPassTimer(device, ['Cull', 'G-buffer', 'Brush', 'Reproject', 'Canvas']);
  const coverage = new WebGpuCoverage(device);
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    ],
  });
  const cards = createStrokes(device, stage, module, frame);
  const scene = geometry(device, stage, layout, frame);
  const geometryLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  function makeRaster(layer?: CoverageLayer) {
    return device.createRenderPipeline({
      layout: geometryLayout,
      vertex: {
        module,
        entryPoint: 'vertex',
        buffers: [
          {
            arrayStride: 80,
            attributes: Array.from({ length: 5 }, (_, shaderLocation) => ({
              shaderLocation,
              offset: 16 * shaderLocation,
              format: 'float32x4' as const,
            })),
          },
        ],
      },
      fragment: {
        module,
        entryPoint: layer ? 'coverage' : 'gbuffer',
        targets: layer
          ? [countTarget()]
          : [{ format: 'rgba8unorm' }, { format: 'rgba16float' }, { format: 'rgba16float' }],
      },
      depthStencil:
        layer === 'geometry'
          ? undefined
          : { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
    });
  }
  const raster = makeRaster(),
    debug: Partial<Record<CoverageLayer, GPURenderPipeline>> = {};
  const cs = (entryPoint: string) =>
    device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint } });
  const paint = cs('paint'),
    resolve = cs('resolve');
  const compose = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'fullscreen' },
    fragment: { module, entryPoint: 'composite', targets: [{ format }] },
  });
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const vp = new T.Matrix4();
  let width = 0,
    height = 0,
    ping = 0,
    cold = true,
    triangles = 0,
    dc = 0;
  const textures: GPUTexture[] = [];
  function allocate(w: number, h: number) {
    textures.forEach((t) => t.destroy());
    textures.length = 0;
    canvas.width = width = w;
    canvas.height = height = h;
    texture.dispose();
    cold = true;
    const U = GPUTextureUsage;
    function rt(label: string, format: GPUTextureFormat, storage = false) {
      const t = device.createTexture({
        label,
        size: [w, h],
        format,
        usage:
          format === 'depth24plus'
            ? U.RENDER_ATTACHMENT
            : U.TEXTURE_BINDING | (storage ? U.STORAGE_BINDING : U.RENDER_ATTACHMENT),
      });
      textures.push(t);
      return t.createView();
    }
    const color = [0, 1].map(() => rt('Color + ID', 'rgba8unorm'));
    const normal = [0, 1].map(() => rt('Normal + Z', 'rgba16float'));
    const history = [0, 1].map(() => rt('History', 'rgba16float', true));
    const brush = rt('Current', 'rgba16float', true),
      flow = rt('Motion + Z + Pigment', 'rgba16float'),
      depth = rt('Depth', 'depth24plus');
    return [0, 1].map((i) => {
      const res: Record<number, GPUBindingResource> = {
        0: { buffer: frame },
        3: sampler,
        4: color[i],
        5: normal[i],
        6: flow,
        7: brush,
        8: brush,
        9: color[1 - i],
        10: normal[1 - i],
        11: history[1 - i],
        12: history[i],
        13: history[i],
      };
      function bind(pipe: GPUComputePipeline | GPURenderPipeline, slots: number[]) {
        return device.createBindGroup({
          layout: pipe.getBindGroupLayout(0),
          entries: slots.map((binding) => ({ binding, resource: res[binding] })),
        });
      }
      return {
        mrt: [color[i], normal[i], flow],
        depth,
        paint: bind(paint, [0, 4, 6, 7]),
        resolve: bind(resolve, [0, 3, 4, 5, 6, 8, 9, 10, 11, 12]),
        compose: bind(compose, [0, 4, 5, 6, 8, 9, 13]),
      };
    });
  }
  let strokes = false;
  let legend = '';
  let targets: ReturnType<typeof allocate>;
  return {
    coverage,
    reset() {
      cold = true;
      timer.reset();
    },
    draw(
      r: T.WebGLRenderer,
      cam: T.PerspectiveCamera,
      v: ViewportRect,
      sun: T.Vector3,
      p: ReturnType<typeof settings>['p'],
      quality: number,
    ) {
      const ratio = Math.min(r.getPixelRatio() * quality, 1600 / v.width, 1000 / v.height);
      const w = Math.max(1, Math.round(v.width * ratio)),
        h = Math.max(1, Math.round(v.height * ratio));
      if (width !== w || height !== h) targets = allocate(w, h);
      if (scene.update()) cold = true;
      const target = targets[ping];
      ping = 1 - ping;
      vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      data.copyWithin(16, 0, 16);
      vp.toArray(data);
      if (cold) data.copyWithin(16, 0, 16);
      vp.invert().toArray(data, 48);
      sun.toArray(data, 32);
      data[35] = Number(cold);
      const pose = stage.getLastPose();
      data.set(
        [
          +p.radius,
          +p.route,
          +p.paint,
          +p.paper,
          p.history ? +p.weight : 0,
          +p.flow,
          +p.view,
          +p.ink,
          pose?.x ?? 0,
          pose?.z ?? 0,
          +coverage.core,
          Math.max(0.72, h / 600),
        ],
        36,
      );
      strokes = +p.cards > 0 && !coverage.core;
      data.set([+p.cards, cam.projectionMatrix.elements[0], cam.projectionMatrix.elements[5], 0], 64);
      legend = [
        '',
        '当前着色 · 未经笔触滤波 / Before filtering',
        '橙 建筑 · 绿 植被 · 蓝 身体 · 粉 头部 / ID',
        '世界法线 XYZ / World normal',
        '近黑远白 · 20 m / Eye depth',
        '灰 静止 · 红 X · 绿 Y / UV motion',
        p.flow ? '局部光流残差 · 灰为零 / LK residual' : '光流校正关闭 / Flow off',
        p.route ? '树冠最宽，头部最窄 / Radius by ID' : '统一笔触半径 / Uniform radius',
        '未混合历史 / Current pigment',
        p.history && +p.weight > 0 ? '绿 复用 · 红 拒绝 · 黑 天空 / History' : '未使用历史 / History off',
        '左 原始着色 · 右 时域笔触 / Before · After',
      ][+p.view];
      cold = false;
      device.queue.writeBuffer(frame, 0, data);
      const items = scene.draws(coverage.core);
      triangles = items.reduce((n, m) => n + m.triangles, 1);
      dc = items.length + 1;
      const encoder = device.createCommandEncoder();
      if (strokes) cards.prepare(encoder, timer.writes(0));
      const pass = encoder.beginRenderPass({
        timestampWrites: timer.writes(1),
        colorAttachments: target.mrt.map((view) => ({
          view,
          loadOp: 'clear',
          clearValue: [0, 0, 0, 0],
          storeOp: 'store',
        })),
        depthStencilAttachment: {
          view: target.depth,
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'discard',
        },
      });
      pass.setPipeline(raster);
      items.forEach((m) => m.draw(pass));
      if (strokes) cards.draw(pass);
      pass.end();
      function dispatch(pipe: GPUComputePipeline, bg: GPUBindGroup, index: number) {
        const job = encoder.beginComputePass({ timestampWrites: timer.writes(index + 1) });
        job.setPipeline(pipe);
        job.setBindGroup(0, bg);
        job.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
        job.end();
      }
      dispatch(paint, target.paint, 1);
      dispatch(resolve, target.resolve, 2);
      const output = ctx.getCurrentTexture();
      const finalPass = encoder.beginRenderPass({
        timestampWrites: timer.writes(4),
        colorAttachments: [{ view: output.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      finalPass.setPipeline(compose);
      finalPass.setBindGroup(0, target.compose);
      finalPass.draw(3);
      finalPass.end();
      timer.submit(encoder);
      cards.sample();
      coverage.replay(output, v, (pass, layer) => {
        pass.setPipeline((debug[layer] ??= makeRaster(layer)));
        items.forEach((m) => m.draw(pass));
        if (strokes) cards.draw(pass, layer);
      });
      texture.needsUpdate = true;
      r.render(quad, camera);
    },
    report: () => ({
      ...stats(
        4 + Number(strokes),
        dc + Number(strokes),
        triangles + (strokes ? 2 * cards.count : 0),
        10,
        (width * height * 112) / 1048576,
      ),
      diagnostic: {
        title: 'WebGPU · ' + width + ' × ' + height,
        rows: timer.rows(),
        hint:
          legend ||
          (strokes ? '树冠卡片 / Cards ≈ ' + cards.count.toLocaleString() : 'MRT · Kuwahara · Flow · Canvas'),
      },
      profile: {
        native: true,
        gpuMs: timer.gpuMs,
        timerSupported: !!timer.rows(),
        textures: 8 + scene.textures,
        sampledTargets: 8,
        textureBytes: width * height * 56 + scene.memory(),
        pixels: coverage.pixels,
        fill: coverage.sample,
        canIsolate: true,
        coreOnly: coverage.core,
        frozenInputs: false,
      },
    }),
    dispose() {
      ctx.unconfigure();
      device.destroy();
      quad.geometry.dispose();
      quad.material.dispose();
      texture.dispose();
    },
  };
}
