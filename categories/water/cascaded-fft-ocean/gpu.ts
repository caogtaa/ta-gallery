import type { ViewportRect } from '@shared/types/technique';
import { WebGpuCoverage, countTarget } from '@shared/harness/webgpu-coverage';
import { buildLaunch } from './boat';
import { createTimer } from './timing';
import frame from './core/frame.wgsl?raw';
import spectrum from './core/spectrum.wgsl?raw';
import variance from './core/variance.wgsl?raw';
import transform from './core/transform.wgsl?raw';
import ripple from './core/ripple.wgsl?raw';
import ocean from './core/ocean.wgsl?raw';

export function createSimulation(device: GPUDevice, canvas: HTMLCanvasElement) {
  const context = canvas.getContext('webgpu')!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format });
  const coverage = new WebGpuCoverage(device);
  const timer = createTimer(device);
  const U = GPUBufferUsage,
    T = GPUTextureUsage;
  const cells = 256 * 256 * 3;
  const buffer = (size: number, usage = U.STORAGE as number) => device.createBuffer({ size, usage });
  const uniform = buffer(72 * 4, U.UNIFORM | U.COPY_DST);
  const initial = buffer(cells * 16),
    rows = buffer(cells * 32),
    foam = buffer(cells * 4),
    energy = buffer(12);
  const field = (layers = 1) =>
    device
      .createTexture({
        size: [256, 256, layers],
        format: 'rgba16float',
        usage: T.STORAGE_BINDING | T.TEXTURE_BINDING,
      })
      .createView();
  const disp = field(3),
    slope = field(3),
    waves = [field(), field()];
  const sampler = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  });
  const shader = (code: string) => device.createShaderModule({ code: frame + '\n' + code });
  type Resources = (GPUBindingResource | null)[];
  function bind(p: GPUComputePipeline | GPURenderPipeline, resources: Resources) {
    return device.createBindGroup({
      layout: p.getBindGroupLayout(0),
      entries: [{ buffer: uniform }, ...resources].flatMap((resource, binding) =>
        resource ? [{ binding, resource }] : [],
      ),
    });
  }
  function kernel(module: GPUShaderModule, entryPoint: string, resources: Resources, groups: number[]) {
    const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint } });
    const group = bind(pipeline, resources);
    return (encoder: GPUCommandEncoder, timestampWrites?: GPUComputePassTimestampWrites) => {
      const pass = encoder.beginComputePass({ label: entryPoint, timestampWrites });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(groups[0], groups[1], groups[2]);
      pass.end();
    };
  }
  const fft = shader(transform),
    wave = shader(ripple);
  const seed = kernel(shader(spectrum), 'seed', [{ buffer: initial }], [32, 32, 3]);
  const integrate = kernel(shader(variance), 'integrate', [{ buffer: initial }, { buffer: energy }], [3]);
  const horizontal = kernel(fft, 'horizontal', [{ buffer: initial }, { buffer: rows }], [256, 3]);
  const vertical = kernel(fft, 'vertical', [null, { buffer: rows }, disp, slope, { buffer: foam }], [256, 3]);
  const pick = device.createTexture({size:[1,1],format:'rgba16float',usage:T.RENDER_ATTACHMENT|T.TEXTURE_BINDING});
  const pickDepth = device.createTexture({size:[1,1],format:'depth24plus',usage:T.RENDER_ATTACHMENT});
  const propagate = waves.map((w, i) => kernel(wave, 'propagate', [w, waves[1 - i], pick.createView()], [32, 32]));
  const module = shader(ocean);
  function renderPipeline(vertex: string, fragment: string, mesh = false, heat?: typeof coverage.layer) {
    return device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: vertex,
        buffers: mesh
          ? [
              {
                arrayStride: 24,
                attributes: [
                  { shaderLocation: 0, format: 'float32x3', offset: 0 },
                  { shaderLocation: 1, format: 'float32x3', offset: 12 },
                ],
              },
            ]
          : [],
      },
      fragment: {
        module,
        entryPoint: fragment,
        constants: fragment === 'ocean' ? { skipHullDiscard: Number(heat === 'geometry' || heat === 'depth') } : undefined,
        targets: [heat ? countTarget() : { format: fragment === 'pickUV' ? 'rgba16float' : format }],
      },
      depthStencil: heat === 'geometry'
        ? undefined
        : { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
    });
  }
  const reflection = renderPipeline('reflection', 'paint', true);
  const hullGroups = (pipeline: GPURenderPipeline) =>
    waves.map((w) => bind(pipeline, [disp, null, sampler, w]));
  const picking = renderPipeline('pickGrid','pickUV');
  const pickGroups = hullGroups(picking);
  const reflected = hullGroups(reflection);
  function layers(heat?: typeof coverage.layer) {
    const sky = renderPipeline('fullscreen', 'sky', false, heat);
    const surface = renderPipeline('grid', 'ocean', false, heat);
    const data = renderPipeline('fullscreen', 'inspectField', false, heat);
    const boat = renderPipeline('boat', 'paint', true, heat);
    return {
      sky,
      surface,
      data,
      boat,
      background: bind(sky, []),
      ship: hullGroups(boat),
      maps: waves.map((w) => bind(data, [disp, slope, null, w, { buffer: initial }])),
      surfaceGroups: waves.map((w) =>
        bind(surface, [disp, slope, sampler, w, null, mirror.createView(), { buffer: energy }]),
      ),
    };
  }
  const launch = buildLaunch();
  const vertices = buffer(launch.byteLength, U.VERTEX | U.COPY_DST);
  device.queue.writeBuffer(vertices, 0, launch);
  let grid: GPUBuffer,
    lastGrid = 0;
  function resizeGrid(nx: number, ny: number) {
    if (lastGrid === nx) return;
    lastGrid = nx;
    grid?.destroy();
    const indices = new Uint32Array(nx * ny * 6);
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const a = y * (nx + 1) + x,
          b = a + nx + 1;
        indices.set([a, b, a + 1, b, b + 1, a + 1], 6 * (y * nx + x));
      }
    grid = buffer(indices.byteLength, U.INDEX | U.COPY_DST);
    device.queue.writeBuffer(grid, 0, indices);
  }
  let depth: GPUTexture, mirror: GPUTexture, mirrorDepth: GPUTexture;
  let normal: ReturnType<typeof layers>;
  const debug: Partial<Record<typeof coverage.layer, typeof normal>> = {};
  function resize(w: number, h: number) {
    if (depth && w === canvas.width && h === canvas.height) return false;
    canvas.width = w;
    canvas.height = h;
    depth?.destroy();
    mirror?.destroy();
    mirrorDepth?.destroy();
    const half: [number, number] = [Math.ceil(w / 2), Math.ceil(h / 2)];
    depth = device.createTexture({ size: [w, h], format: 'depth24plus', usage: T.RENDER_ATTACHMENT });
    mirrorDepth = device.createTexture({ size: half, format: 'depth24plus', usage: T.RENDER_ATTACHMENT });
    mirror = device.createTexture({ size: half, format, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
    if (!normal) normal = layers();
    else {
      for (const layer of [normal, ...Object.values(debug)]) {
        if (layer)
          layer.surfaceGroups = waves.map((w) =>
            bind(layer.surface, [disp, slope, sampler, w, null, mirror.createView(), { buffer: energy }]),
          );
      }
    }
    return true;
  }
  let ping = 0,
    previous = '',
    previousShape = '',
    previousView = -1;
  function draw(values: Float32Array<ArrayBuffer>, viewport: ViewportRect) {
    values[68] = Number(coverage.core);
    const [nx, ny, w, h] = values.subarray(48, 52);
    const changed = resize(w, h);
    resizeGrid(nx, ny);
    const view = values[46],
      solo = view >= 2 && view <= 4;
    const map = view === 1 || (view >= 5 && view <= 9) || view === 11 || view >= 13;
    const key = values.subarray(40, 43).join();
    // Include a cold spectrum sample on entry, preserving foam and the simulation clock.
    const reset = key !== previous || (view === 12 && previousView !== 12);
    previousView = view;
    previous = key;
    const shape = values.subarray(40, 46).join();
    values[55] = Number(shape !== previousShape);
    previousShape = shape;
    device.queue.writeBuffer(uniform, 0, values);
    const encoder = device.createCommandEncoder();
    const stamp = timer.writes;
    if (reset) {
      seed(encoder, stamp(0));
      integrate(encoder, stamp(1));
    }
    const pickingNow = values[39] > 0 && values[54] === 2;
    if (pickingNow) {
      // Use the previous displayed displacement before this frame overwrites it.
      const pass = encoder.beginRenderPass({
        label:'Pick ocean',
        colorAttachments:[{view:pick.createView(),clearValue:[0,0,0,0],loadOp:'clear',storeOp:'store'}],
        depthStencilAttachment:{view:pickDepth.createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'discard'},
      });
      pass.setPipeline(picking);
      pass.setBindGroup(0,pickGroups[ping]);
      pass.setIndexBuffer(grid,'uint32');
      pass.drawIndexed(nx*ny*6);
      pass.end();
    }
    horizontal(encoder, stamp(2));
    vertical(encoder, stamp(3));
    const step = values[39] > 0;
    if (step) {
      propagate[ping](encoder, stamp(4));
      ping = 1 - ping;
    }
    function begin(color: GPUTexture, z: GPUTexture, stage: number) {
      return encoder.beginRenderPass({
        timestampWrites: stamp(stage),
        colorAttachments: [
          { view: color.createView(), clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' },
        ],
        depthStencilAttachment: {
          view: z.createView(),
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'discard',
        },
      });
    }
    function vessel(pass: GPURenderPassEncoder, pipeline: GPURenderPipeline, groups: GPUBindGroup[]) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, groups[ping]);
      pass.setVertexBuffer(0, vertices);
      pass.draw(launch.length / 6);
    }
    const drawBoat = !coverage.core && !map && !solo && view !== 10;
    if (drawBoat) {
      const pass = begin(mirror, mirrorDepth, 5);
      vessel(pass, reflection, reflected);
      pass.end();
    }
    function screen(pass: GPURenderPassEncoder, layer: typeof normal) {
      if (map || !coverage.core) {
        pass.setPipeline(map ? layer.data : layer.sky);
        pass.setBindGroup(0, map ? layer.maps[ping] : layer.background);
        pass.draw(3);
      }
      if (!map) {
        pass.setPipeline(layer.surface);
        pass.setBindGroup(0, layer.surfaceGroups[ping]);
        pass.setIndexBuffer(grid, 'uint32');
        pass.drawIndexed(nx * ny * 6);
        if (drawBoat) vessel(pass, layer.boat, layer.ship);
      }
    }
    const output = context.getCurrentTexture();
    const pass = begin(output, depth, 6);
    screen(pass, normal);
    pass.end();
    timer.submit(encoder);
    coverage.replay(output, viewport, (p, layer) => screen(p, (debug[layer] ??= layers(layer))));
    return {
      changed,
      profile: {
        native: true,
        gpuMs: timer.gpuMs,
        timerSupported: device.features.has('timestamp-query'),
        textures: 3 + Number(step) + Number(drawBoat),
        sampledTargets: Number(drawBoat),
        coreOnly: coverage.core,
        canIsolate: true,
        frozenInputs: false,
        pixels: coverage.pixels,
        fill: coverage.sample,
      },
      activeRtCount: (drawBoat ? 4 : 2) + 2 * Number(pickingNow),
      passes: 3 + Number(pickingNow) + Number(step) + Number(drawBoat) + 2 * Number(reset),
      drawCalls: map ? 1 : 1 + Number(pickingNow) + Number(!coverage.core) + 2 * Number(drawBoat),
      triangles: map ? 1 : Number(!coverage.core) + nx * ny * 2 * (1 + Number(pickingNow)) + (drawBoat ? launch.length / 9 : 0),
      estimatedRtBandwidthMb:
        (w * h * (drawBoat ? 14 : 12) + cells * 16 + (step ? 256 * 256 * 8 : 0)) / 1048576,
    };
  }
  return {
    draw,
    configure(core: boolean, mode: typeof coverage.mode, layer: typeof coverage.layer) {
      timer.reset();
      coverage.configure(core, mode, layer);
    },
    rows: timer.rows,
    dispose: () => {
      context.unconfigure();
      device.destroy();
    },
  };
}
