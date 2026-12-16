import * as T from 'three';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';
import { settings, stats, menu, slider, toggle } from '@shared/harness/lab-controls';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import { createPassTimer } from '@shared/harness/webgpu-timer';
import { WebGpuCoverage, countTarget } from '@shared/harness/webgpu-coverage';
import type { TechniqueRuntime, CoverageLayer } from '@shared/types/technique';
import code from './core/blocks.wgsl?raw';
import vertexShader from './core/fallback.vert.glsl?raw';
import fragmentShader from './core/fallback.frag.glsl?raw';
function native(device: GPUDevice, box: T.BoxGeometry) {
  const coverage = new WebGpuCoverage(device),
    timer = createPassTimer(device, ['Compute', 'Draw']);
  const canvas = document.createElement('canvas'),
    ctx = canvas.getContext('webgpu')!,
    format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format });
  const buffer = (size: number, usage: number) =>
    device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
  const U = GPUBufferUsage,
    uniform = buffer(112, U.UNIFORM),
    state = buffer(256 * 256 * 32, U.STORAGE);
  const mesh = box.toNonIndexed();
  const attrs = ['position', 'normal'].map((k) => {
    const a = mesh.attributes[k].array,
      b = buffer(a.byteLength, U.VERTEX);
    device.queue.writeBuffer(b, 0, a.buffer as ArrayBuffer);
    return b;
  });
  mesh.dispose();
  const edges = new Uint16Array(72);
  for (let i = 0; i < 36; i += 3) edges.set([i, i + 1, i + 1, i + 2, i + 2, i], i * 2);
  const lines = buffer(edges.byteLength, U.INDEX);
  device.queue.writeBuffer(lines, 0, edges);

  const module = device.createShaderModule({ code });
  const compute = device.createComputePipeline({
    layout: 'auto',
    compute: { module, entryPoint: 'stepBlocks' },
  });
  function bind(pipe: GPUComputePipeline | GPURenderPipeline, slot: number) {
    return device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniform } },
        { binding: slot, resource: { buffer: state } },
      ],
    });
  }
  const cg = bind(compute, 1);
  function drawPipeline(wire: boolean, phase?: CoverageLayer) {
    const pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'vs',
        buffers: [0, 1].map((shaderLocation) => ({
          arrayStride: 12,
          attributes: [{ shaderLocation, format: 'float32x3', offset: 0 }],
        })),
      },
      fragment: { module, entryPoint: 'fs', targets: [phase ? countTarget() : { format }] },
      primitive: wire ? { topology: 'line-list' } : { cullMode: 'back' },
      depthStencil:
        phase === 'geometry'
          ? undefined
          : { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
    });
    return { pipeline, group: bind(pipeline, 2) };
  }
  type Draw = ReturnType<typeof drawPipeline>;
  const pipelines: Record<string, Draw> = {};
  const getDraw = (wire: boolean, layer?: CoverageLayer) =>
    (pipelines[Number(wire) + (layer ?? 'main')] ??= drawPipeline(wire, layer));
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
  const frame = new Float32Array(28),
    matrix = new T.Matrix4();
  let depth: GPUTexture | undefined;
  let lastN = 0;
  const render: TechniqueRuntime['renderViewport'] = (r, cam, rect) => {
    const w = Math.max(1, Math.round(rect.width * r.getPixelRatio())),
      h = Math.max(1, Math.round(rect.height * r.getPixelRatio()));
    if (!depth || canvas.width !== w || canvas.height !== h) {
      depth?.destroy();
      canvas.width = w;
      canvas.height = h;
      texture.dispose();
      depth = device.createTexture({
        format: 'depth24plus',
        size: [w, h],
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    }
    const n = frame[18];
    frame[23] = lastN === n ? 0 : 1;
    lastN = n;
    matrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).toArray(frame);
    device.queue.writeBuffer(uniform, 0, frame);
    const encoder = device.createCommandEncoder(),
      pass = encoder.beginComputePass({ timestampWrites: timer.writes(0) });
    pass.setPipeline(compute);
    pass.setBindGroup(0, cg);
    pass.dispatchWorkgroups(Math.ceil((n * n) / 64));
    pass.end();
    const output = ctx.getCurrentTexture();
    const render = encoder.beginRenderPass({
      timestampWrites: timer.writes(1),
      colorAttachments: [
        { view: output.createView(), loadOp: 'clear', clearValue: [0.035, 0.054, 0.12, 1], storeOp: 'store' },
      ],
      depthStencilAttachment: {
        view: depth.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    });
    const wire = frame[27] === 1;
    function draw(p: GPURenderPassEncoder, d: Draw) {
      p.setPipeline(d.pipeline);
      p.setBindGroup(0, d.group);
      attrs.forEach((a, i) => p.setVertexBuffer(i, a));
      if (wire) {
        p.setIndexBuffer(lines, 'uint16');
        p.drawIndexed(edges.length, n * n);
      } else p.draw(36, n * n);
    }
    draw(render, getDraw(wire));
    render.end();
    timer.submit(encoder);
    coverage.replay(output, rect, (p, k) => draw(p, getDraw(wire, k)));
    texture.needsUpdate = true;
    r.render(quad, ortho);
  };
  return {
    render,
    frame,
    coverage,
    timer,
    reset() {
      lastN = 0;
    },
    get bytes() {
      return canvas.width * canvas.height * 4;
    },
    dispose() {
      quad.geometry.dispose();
      quad.material.dispose();
      texture.dispose();
      ctx.unconfigure();
      device.destroy();
    },
  };
}
export function createRuntime(adapter?: GPUAdapter | null): TechniqueRuntime {
  const { p, api } = settings([
    menu(
      'mode',
      '运动 / Motion',
      ['解析波 / Wave', '排斥回弹 / Repel', '拆分重组 / Scatter', '重力 / Drop'],
      1,
    ),
    slider('force', '力度 / Force', 0.94, 0, 1.6),
    slider('x', '中心 X / Center', 0, -6, 6),
    slider('z', '中心 Z / Center', 0, -4, 4),
    toggle('sweep', '移动中心 / Sweep'),
    toggle('gl', 'WebGL2 对照 / Analytic', false),
  ]);
  const motion = new T.Vector4(),
    attract = new T.Vector4(),
    light = new T.Vector3();
  const box = new T.BoxGeometry(),
    geo = new T.InstancedBufferGeometry();
  geo.setIndex(box.index);
  geo.setAttribute('position', box.attributes.position);
  geo.setAttribute('normal', box.attributes.normal);
  const m = createRawGLSL3Material({
    vertexShader,
    fragmentShader,
    uniforms: { motion: { value: motion }, attract: { value: attract }, light: { value: light } },
  });
  const scene = new T.Scene(),
    mesh = new T.Mesh(geo, m);
  mesh.frustumCulled = false;
  scene.add(mesh);
  let gpu: ReturnType<typeof native> | undefined,
    dead = false,
    prev = 0,
    drop = 0;
  async function init() {
    if (!adapter || dead) return;
    const device = await adapter.requestDevice({
      requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [],
    });
    if (dead) {
      device.destroy();
      return;
    }
    function recover() {
      const old = gpu;
      gpu = undefined;
      old?.dispose();
    }
    device.addEventListener('uncapturederror', recover);
    void device.lost.then(recover);
    try {
      gpu = native(device, box);
    } catch {
      device.destroy();
    }
  }
  const ready = init().catch(() => {});
  return {
    id: 'vfx-decals/compute-blocks',
    ...api,
    get externalGpu() {
      return !!gpu && !p.gl;
    },
    readyForCapture: ready.then(() => true),
    configureNative(_core, mode, layer) {
      if (!gpu) return false;
      gpu.timer.reset();
      gpu.coverage.configure(false, mode, layer);
      return true;
    },
    setParam(k, v) {
      api.setParam(k, v);
      if (k === 'gl') gpu?.reset();
      if (k === 'mode') drop = 0;
    },
    update(t, c) {
      const dt = Math.min(0.05, Math.max(0, t - prev));
      prev = t;
      drop += dt;
      motion.set(t, dt, { low: 64, medium: 128, high: 256 }[c.qualityTier], +p.mode);
      attract.set(+p.x + (p.sweep ? 2.8 * Math.sin(t) : 0), +p.z, +p.force, drop);
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, light);
      geo.instanceCount = motion.z ** 2;
      m.wireframe = c.showWireframe;
      if (gpu) {
        motion.toArray(gpu.frame, 16);
        attract.toArray(gpu.frame, 20);
        light.toArray(gpu.frame, 24);
        gpu.frame[27] = Number(c.showWireframe);
      }
    },
    prepareFrame() {},
    renderViewport(...args) {
      if (gpu && !p.gl) gpu.render(...args);
      else args[0].render(scene, args[1]);
    },
    getStats() {
      const triangles = m.wireframe ? 0 : geo.instanceCount * 12;
      if (!gpu || p.gl)
        return {
          ...stats(1, 1, triangles),
          diagnostic: {
            title: 'WebGL2 · ' + geo.instanceCount,
            hint: '解析实例动画，未保存速度 / Analytic fallback',
          },
        };
      const { coverage, timer } = gpu;
      const events = [
        {
          pass: 1,
          target: 'Storage',
          size: geo.instanceCount * 32 + ' B',
          object: 'Dispatch',
          shader: 'stepBlocks',
          instances: Math.ceil(geo.instanceCount / 64),
          triangles: 0,
          test: '—',
          write: 0,
          blend: '—',
          textures: '—',
        },
        {
          pass: 2,
          target: 'Canvas',
          size: coverage.pixels + ' px',
          object: 'Blocks',
          shader: 'vs / fs',
          instances: geo.instanceCount,
          triangles,
          test: '≤',
          write: 1,
          blend: 'off',
          textures: '—',
        },
      ];
      return {
        ...stats(2, 1, triangles, 2, gpu.bytes / 1048576),
        diagnostic: {
          title: 'WebGPU · ' + geo.instanceCount,
          hint: 'GPU 常驻位置与速度 / Resident state',
          rows: timer.rows(),
        },
        profile: {
          events,
          textureBytes: 0,
          native: true,
          gpuMs: timer.gpuMs,
          timerSupported: !!timer.rows(),
          textures: 0,
          sampledTargets: 0,
          coreOnly: false,
          canIsolate: false,
          frozenInputs: false,
          pixels: coverage.pixels,
          fill: coverage.sample,
        },
      };
    },
    dispose() {
      dead = true;
      gpu?.dispose();
      box.dispose();
      geo.dispose();
      m.dispose();
    },
  };
}
