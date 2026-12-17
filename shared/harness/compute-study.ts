import * as T from 'three';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';
import type {
  RuntimeStats,
  CoverageLayer,
  DrawEvent,
  TechniqueRuntime,
  TechniqueControlDef,
  ViewportRect,
  GlobalConstraints,
} from '../types/technique';
import { settings, stats } from './lab-controls';
import { createPassTimer } from './webgpu-timer';
import { WebGpuCoverage, countTarget } from './webgpu-coverage';
import { computeLightDirection } from './shader-utils';
import common from './study.wgsl?raw';

type Params = ReturnType<typeof settings>['p'];
interface Dispatch {
  fn: string;
  slots: number[];
  x: number;
  y?: number;
  indirect?: number;
}
interface Draw {
  fn: string;
  slots: number[];
  vertices: number;
  count?: number;
  indirect?: number;
  add?: boolean;
  alpha?: boolean;
  back?: boolean;
  aux?: boolean;
  indexBuffer?: number;
}
interface Plan {
  resetTimer?: boolean;
  onComplete?: () => void;
  storage?: { slot: number; bytes: number };
  params: number[];
  compute: Dispatch[];
  draw: Draw[];
  title: string;
  hint: string;
  clear?: number[];
  background?: [number, number, number, number];
}
interface Config {
  readyForCapture?: Promise<boolean>;
  id: string;
  code: string;
  controls: TechniqueControlDef[];
  labels: string[];
  buffers: Record<number, number | Float32Array | Uint32Array>;
  unsupported?: string[];
  // A compute output can be read through a different binding in the vertex stage.
  aliases?: Record<number, number>;
  read?: number;
  isolate?: boolean;
  // Finish opaque draws before sampling their depth in the additive pass.
  depthSlot?: number;
  // Run the compute plan after the current frame has produced its opaque depth.
  afterOpaque?: boolean;
  arrayMap?: { slot: number; size: number; layers: number; pixels: Uint8Array };
  plan: (
    p: Params,
    t: number,
    dt: number,
    w: number,
    h: number,
    c: GlobalConstraints,
    counts: Uint32Array,
    core: boolean,
  ) => Plan;
  bind?: (el: HTMLCanvasElement, cam: T.PerspectiveCamera, v: ViewportRect, p: Params) => void;
  release?: () => void;
  fallback: (p: Params) => TechniqueRuntime;
}
export function computeStudy(cfg: Config, adapter?: GPUAdapter | null): TechniqueRuntime {
  const { api, p } = settings(cfg.controls);
  let gone = false;
  let native: ReturnType<typeof setup> | undefined;
  let fallback: TechniqueRuntime | undefined;
  let t = 0,
    prev = 0,
    core = false,
    mode: 'off' | 'heat' | 'sample' = 'off',
    layer: CoverageLayer = 'depth';
  function recover() {
    if (gone) return;
    native?.dispose();
    native = undefined;
    fallback ??= cfg.fallback(p);
  }
  async function start() {
    if (!adapter) {
      recover();
      return;
    }
    const device = await adapter.requestDevice({
      requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [],
    });
    if (gone) {
      device.destroy();
      return;
    }
    device.addEventListener('uncapturederror', (ev) => {
      console.error(cfg.id, ev.error.message);
      recover();
    });
    void device.lost.then(() => recover());
    try {
      native = setup(device, cfg);
    } catch (e) {
      device.destroy();
      throw e;
    }
  }
  const ready = start().catch((e) => {
    console.warn(cfg.id, e);
    recover();
  });
  return {
    id: cfg.id,
    ...api,
    getControls: () =>
      !fallback ? api.getControls() : api.getControls().filter((item) => !cfg.unsupported?.includes(item.key)),
    readyForCapture: cfg.readyForCapture ?? ready.then(() => true),
    get externalGpu() {
      return !!native;
    },
    get auxiliary() {
      return fallback?.auxiliary;
    },
    configureNative(value, m, l) {
      core = value && !!cfg.isolate;
      mode = m;
      layer = l;
      native?.configure(core, mode, layer);
      return !!native;
    },
    setParam(k, v) {
      api.setParam(k, v);
      native?.timer.reset();
    },
    update(time, c) {
      prev = t;
      t = time;
      fallback?.update(time, c);
    },
    prepareFrame(r, c) {
      fallback?.prepareFrame(r, c);
    },
    renderViewport(r, cam, v, c) {
      cfg.bind?.(r.domElement, cam, v, p);
      if (native) native.render(r, cam, v, c, p, t, Math.min(0.05, Math.max(0, t - prev)), core);
      else fallback?.renderViewport(r, cam, v, c);
    },
    getStats() {
      if (native) return native.report();
      const s: RuntimeStats = fallback?.getStats() ?? stats();
      return {
        ...s,
        diagnostic: {
          title: fallback ? 'WebGL2 · ' + (s.diagnostic?.title ?? 'Fallback') : 'WebGPU…',
          hint: s.diagnostic?.hint ?? '兼容模式 / Compatibility mode',
        },
      };
    },
    dispose() {
      gone = true;
      native?.dispose();
      fallback?.dispose();
      cfg.release?.();
    },
  };
}
function setup(device: GPUDevice, cfg: Config) {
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
  const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  ortho.position.z = 1;
  const timer = createPassTimer(device, cfg.labels),
    coverage = new WebGpuCoverage(device);
  const source = common + '\n' + cfg.code;
  const module = device.createShaderModule({ code: source });
  let unclipped: GPUShaderModule | undefined;
  const frame = new Float32Array(64),
    vp = new T.Matrix4(),
    sun = new T.Vector3(),
    U = GPUBufferUsage;
  const buffers: Record<number, GPUBuffer> = {
    0: device.createBuffer({ size: frame.byteLength, usage: U.UNIFORM | U.COPY_DST }),
  };
  for (const [i, data] of Object.entries(cfg.buffers)) {
    const b = (buffers[+i] = device.createBuffer({
      size: typeof data === 'number' ? data : data.byteLength,
      usage: U.INDEX | U.STORAGE | U.COPY_DST | U.INDIRECT | U.COPY_SRC,
    }));
    if (typeof data !== 'number')
      device.queue.writeBuffer(b, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
  }
  for (const [to, from] of Object.entries(cfg.aliases ?? {})) buffers[+to] = buffers[from];
  const sample = device.createBuffer({ size: 16, usage: U.MAP_READ | U.COPY_DST });
  let counts = new Uint32Array(4),
    next = 0,
    depth: GPUTexture | undefined;
  const map = cfg.arrayMap;
  const atlas =
    map &&
    device.createTexture({
      size: [map.size, map.size, map.layers],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
  if (atlas && map)
    device.queue.writeTexture(
      { texture: atlas },
      map.pixels as Uint8Array<ArrayBuffer>,
      { bytesPerRow: map.size * 4, rowsPerImage: map.size },
      [map.size, map.size, map.layers],
    );
  const sampler =
    map &&
    device.createSampler({
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      magFilter: 'linear',
      minFilter: 'linear',
    });
  function bind(pipe: GPUComputePipeline | GPURenderPipeline, slots: number[]) {
    return device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: slots.map((binding) => ({
        binding,
        resource:
          binding === cfg.depthSlot
            ? depth!.createView()
            : binding === map?.slot
              ? atlas!.createView()
              : map && binding === map.slot + 1
                ? sampler!
                : { buffer: buffers[binding] },
      })),
    });
  }
  const cs = new Map<string, { pipe: GPUComputePipeline; bg: GPUBindGroup; slots: number[] }>(),
    rs = new Map<string, { pipe: GPURenderPipeline; bg: GPUBindGroup; slots: number[] }>();
  function draw(pass: GPURenderPassEncoder, d: Draw, phase?: CoverageLayer) {
    const key = d.fn + (phase ?? '') + !!d.add + !!d.alpha;
    let entry = rs.get(key);
    if (!entry) {
      const sum: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one' };
      const over: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
      const blend = d.alpha ? over : d.add ? sum : undefined;
      // Match the WebGL replay: geometric and depth-tested views ignore fragment rejection.
      const shader =
        phase && phase !== 'visible' && source.includes('discard')
          ? (unclipped ??= device.createShaderModule({ code: source.replace(/\bdiscard\s*;/g, '{}') }))
          : module;
      const pipe = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: shader, entryPoint: d.fn + 'VS' },
        fragment: {
          module: shader,
          entryPoint: d.fn + 'FS',
          targets: [phase ? countTarget() : { format, blend: blend && { color: blend, alpha: blend } }],
        },
        primitive: { cullMode: d.back ? 'back' : 'none' },
        depthStencil:
          phase === 'geometry'
            ? undefined
            : { format: 'depth24plus', depthWriteEnabled: !d.add && !d.alpha, depthCompare: 'less-equal' },
      });
      entry = { pipe, bg: bind(pipe, d.slots), slots: d.slots };
      rs.set(key, entry);
    }
    pass.setPipeline(entry.pipe);
    pass.setBindGroup(0, entry.bg);
    if (d.indexBuffer) {
      pass.setIndexBuffer(buffers[d.indexBuffer], 'uint32');
      pass.drawIndexed(d.vertices, d.count ?? 1);
    } else if (d.indirect) pass.drawIndirect(buffers[d.indirect], 0);
    else pass.draw(d.vertices, d.count ?? 1);
  }
  let events: DrawEvent[] = [],
    title = '',
    hint = '',
    num = 0,
    tris = 0,
    passCount = 0;
  function render(
    r: T.WebGLRenderer,
    cam: T.PerspectiveCamera,
    v: ViewportRect,
    c: GlobalConstraints,
    p: Params,
    t: number,
    dt: number,
    core: boolean,
  ) {
    const w = Math.max(1, Math.round(v.width * r.getPixelRatio())),
      h = Math.max(1, Math.round(v.height * r.getPixelRatio()));
    if (!depth || canvas.width !== w || canvas.height !== h) {
      depth?.destroy();
      canvas.width = w;
      canvas.height = h;
      texture.dispose();
      depth = device.createTexture({
        format: 'depth24plus',
        size: [w, h],
        usage: GPUTextureUsage.RENDER_ATTACHMENT | (cfg.depthSlot ? GPUTextureUsage.TEXTURE_BINDING : 0),
      });
      for (const entry of [...rs.values(), ...cs.values()]) {
        if (cfg.depthSlot && entry.slots.includes(cfg.depthSlot)) entry.bg = bind(entry.pipe, entry.slots);
      }
    }
    const plan = cfg.plan(p, t, dt, w, h, c, counts, core);
    if (plan.resetTimer) timer.reset();
    // Grow a variable-sized tile list on demand, retaining it across smaller viewports.
    const storage = plan.storage;
    if (storage && storage.bytes > buffers[storage.slot].size) {
      const old = buffers[storage.slot];
      const replacement = device.createBuffer({ size: storage.bytes, usage: U.STORAGE });
      for (const slot of Object.keys(buffers)) {
        if (buffers[+slot] === old) buffers[+slot] = replacement;
      }
      for (const entry of [...rs.values(), ...cs.values()]) {
        entry.bg = bind(entry.pipe, entry.slots);
      }
      old.destroy();
    }
    title = plan.title;
    hint = plan.hint;
    vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).toArray(frame);
    vp.invert().toArray(frame, 16);
    cam.position.toArray(frame, 32);
    frame[35] = t;
    frame.set([w, h, dt, +c.showWireframe], 36);
    computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, sun).toArray(frame, 40);
    frame[43] = +core;
    frame.set(plan.params, 44);
    device.queue.writeBuffer(buffers[0], 0, frame);
    const encoder = device.createCommandEncoder();
    for (const i of plan.clear ?? []) encoder.clearBuffer(buffers[i]);
    events = [];
    passCount = 0;
    const dispatch = () => {
      for (const job of plan.compute) {
        let entry = cs.get(job.fn);
        if (!entry) {
          const pipe = device.createComputePipeline({
            layout: 'auto',
            compute: { module, entryPoint: job.fn },
          });
          entry = { pipe, bg: bind(pipe, job.slots), slots: job.slots };
          cs.set(job.fn, entry);
        }
        const pass = encoder.beginComputePass({ timestampWrites: timer.writes(cfg.labels.indexOf(job.fn)) });
        pass.setPipeline(entry.pipe);
        pass.setBindGroup(0, entry.bg);
        if (job.indirect) pass.dispatchWorkgroupsIndirect(buffers[job.indirect], 0);
        else pass.dispatchWorkgroups(job.x, job.y ?? 1);
        pass.end();
        events.push({
          pass: ++passCount,
          target: 'Storage',
          size: '—',
          shader: job.fn,
          object: job.indirect ? 'DispatchIndirect' : 'Dispatch',
          instances: job.x * (job.y ?? 1),
          triangles: 0,
          test: '—',
          write: 0,
          blend: '—',
          textures: cfg.depthSlot && job.slots.includes(cfg.depthSlot) ? 'Scene depth' : '—',
        });
      }
    };
    if (!cfg.afterOpaque) dispatch();
    passCount++;
    const output = ctx.getCurrentTexture();
    let pass = encoder.beginRenderPass({
      timestampWrites: timer.writes(cfg.labels.length - (cfg.depthSlot ? 2 : 1)),
      colorAttachments: [
        {
          view: output.createView(),
          loadOp: 'clear',
          clearValue: plan.background ?? [0.024, 0.042, 0.086, 1],
          storeOp: 'store',
        },
      ],
      depthStencilAttachment: {
        view: depth.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: cfg.depthSlot ? 'store' : 'discard',
      },
    });
    const draws = plan.draw.filter((d) => !core || !d.aux);
    num = draws.length;
    tris = 0;
    let sampled = false;
    for (const d of draws) {
      if (cfg.depthSlot && !sampled && d.slots.includes(cfg.depthSlot)) {
        pass.end();
        if (cfg.afterOpaque) dispatch();
        sampled = true;
        passCount++;
        pass = encoder.beginRenderPass({
          timestampWrites: timer.writes(cfg.labels.length - 1),
          colorAttachments: [{ view: output.createView(), loadOp: 'load', storeOp: 'store' }],
          depthStencilAttachment: { view: depth.createView(), depthReadOnly: true },
        });
      }
      draw(pass, d);
      const n = d.count ?? 1;
      tris += (d.vertices * n) / 3;
      events.push({
        pass: passCount,
        target: 'Canvas',
        size: w + '×' + h,
        shader: d.fn,
        object: d.indirect ? 'Indirect ≈' : 'Draw',
        instances: n,
        triangles: (d.vertices * n) / 3,
        test: '≤',
        write: Number(!d.add && !d.alpha),
        blend: d.alpha ? 'premultiplied' : d.add ? 'add' : 'off',
        textures: sampled ? 'Scene depth' : map ? 'Garden atlas' : '—',
      });
    }
    pass.end();
    const read = cfg.read && performance.now() >= next && sample.mapState === 'unmapped';
    if (read) encoder.copyBufferToBuffer(buffers[cfg.read!], 0, sample, 0, 16);
    timer.submit(encoder);
    if (plan.onComplete) void device.queue.onSubmittedWorkDone().then(plan.onComplete).catch(() => {});
    if (read) {
      next = performance.now() + 300;
      void sample
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          counts = new Uint32Array(sample.getMappedRange().slice(0));
          sample.unmap();
        })
        .catch(() => {});
    }
    coverage.replay(output, v, (p, k) => draws.forEach((d) => draw(p, d, k)));
    texture.needsUpdate = true;
    r.render(quad, ortho);
  }
  return {
    render,
    timer,
    configure(core: boolean, mode: 'off' | 'sample' | 'heat', layer: CoverageLayer) {
      timer.reset();
      coverage.configure(core, mode, layer);
    },
    report: () => ({
      ...stats(passCount, num, tris, 2, (canvas.width * canvas.height * (cfg.depthSlot ? 4 : 1)) / 262144),
      diagnostic: { title: 'WebGPU · ' + title, hint, rows: timer.rows() },
      profile: {
        native: true,
        events,
        textureBytes:
          (cfg.depthSlot ? canvas.width * canvas.height * 4 : 0) +
          (map && !coverage.core ? map.pixels.byteLength : 0),
        textures: (cfg.depthSlot ? 1 : 0) + (map && !coverage.core ? 1 : 0),
        sampledTargets: cfg.depthSlot ? 1 : 0,
        timerSupported: !!timer.rows(),
        gpuMs: timer.gpuMs,
        pixels: coverage.pixels,
        fill: coverage.sample,
        canIsolate: !!cfg.isolate,
        coreOnly: coverage.core,
        frozenInputs: false,
      },
    }),
    dispose() {
      ctx.unconfigure();
      texture.dispose();
      quad.geometry.dispose();
      quad.material.dispose();
      device.destroy();
    },
  };
}
