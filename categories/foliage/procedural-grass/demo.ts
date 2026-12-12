import * as THREE from 'three';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';
import { sampleMeadowHeight, sampleMeadowPathMask } from '@shared/scenes/foliage-meadow';
import { computeLightDirection } from '@shared/harness/shader-utils';
import type { TechniqueRuntime } from '@shared/types/technique';
import { createInstancedBladeGrassRuntime } from '../instanced-blade-grass/demo';
import source from './core/meadow.wgsl?raw';
import blade from './blade.json';

function createField(device: GPUDevice) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('webgpu')!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format });
  const module = device.createShaderModule({ code: source });
  const U = GPUBufferUsage;
  function upload(data: Float32Array | Uint32Array, usage: number) {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | U.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data.buffer as ArrayBuffer);
    return buffer;
  }
  const terrain = new Float32Array(257 * 257 * 2);
  const cells = new Uint32Array(256 * 256 * 6);
  for (let z = 0; z <= 256; z++)
    for (let x = 0; x <= 256; x++) {
      const i = z * 257 + x;
      terrain[i * 2] = sampleMeadowHeight(x / 4 - 32, z / 4 - 32);
      terrain[i * 2 + 1] = sampleMeadowPathMask(x / 4 - 32, z / 4 - 32);
      if (x < 256 && z < 256) cells.set([i, i + 257, i + 1, i + 1, i + 257, i + 258], (z * 256 + x) * 6);
    }
  const ground = upload(cells, U.INDEX);
  const points = upload(new Float32Array(blade.points), U.VERTEX);
  const indices = upload(new Uint32Array(blade.indices), U.INDEX);
  const frame = new Float32Array(72);
  const frustum = new THREE.Frustum();
  const uniform = upload(frame, U.UNIFORM);
  const land = upload(terrain, U.STORAGE);
  const list = device.createBuffer({ size: 512 * 512 * 32, usage: U.STORAGE });
  const args = upload(
    new Uint32Array([blade.indices.length, 0, 0, 0, 0]),
    U.STORAGE | U.INDIRECT | U.COPY_SRC,
  );
  const counter = device.createBuffer({ size: 4, usage: U.MAP_READ | U.COPY_DST });
  let count = 0,
    frames = 0;
  const buffers = [uniform, land, list, args, list];
  function bind(p: GPUComputePipeline | GPURenderPipeline, slots: number[]) {
    return device.createBindGroup({
      layout: p.getBindGroupLayout(0),
      entries: slots.map((binding) => ({ binding, resource: { buffer: buffers[binding] } })),
    });
  }
  const place = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'place' } });
  const computeGroup = bind(place, [0, 1, 2, 3]);
  function pipeline(entryPoint: string, slots: number[], lines = false) {
    const p = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module,
        entryPoint,
        buffers:
          entryPoint === 'blade'
            ? [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] }]
            : [],
      },
      fragment: { module, entryPoint: entryPoint === 'sky' ? 'atmosphere' : 'shade', targets: [{ format }] },
      primitive: { topology: lines ? 'line-list' : 'triangle-list' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
    });
    return { p, group: bind(p, slots) };
  }
  const sky = pipeline('sky', [0]);
  const floor = pipeline('floorVS', [0, 1]);
  const grass = pipeline('blade', [0, 4]);
  const wire = pipeline('blade', [0, 4], true);
  const edges = blade.indices.flatMap((a, i, t) => [a, t[i % 3 === 2 ? i - 2 : i + 1]]);
  const lines = upload(new Uint32Array(edges), U.INDEX);
  // WGSL already outputs display colors. Keep the canvas upload on the RGBA8
  // path and copy its values unchanged into the gallery's WebGL framebuffer.
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  const quad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      ...CopyShader,
      uniforms: { tDiffuse: { value: texture }, opacity: { value: 1 } },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  ortho.position.z = 1;
  let depth: GPUTexture | undefined;
  const sun = new THREE.Vector3();
  const vp = new THREE.Matrix4();
  const render: TechniqueRuntime['renderViewport'] = (renderer, camera, rect, c) => {
    const ratio = renderer.getPixelRatio();
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));
    if (!depth || canvas.width !== width || canvas.height !== height) {
      depth?.destroy();
      canvas.width = width;
      canvas.height = height;
      texture.dispose();
      depth = device.createTexture({
        size: [width, height],
        format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    }
    const tiles = c.qualityTier === 'low' ? 16 : c.qualityTier === 'high' ? 32 : 24;
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(vp).planes.forEach((plane, i) => {
      plane.normal.toArray(frame, 48 + i * 4);
      frame[51 + i * 4] = plane.constant;
    });
    vp.toArray(frame, 0);
    vp.invert().toArray(frame, 16);
    camera.position.toArray(frame, 32);
    computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, sun).toArray(frame, 36);
    frame[43] = 48 / (tiles * 16);
    frame.set(blade.surface, 44);
    device.queue.writeBuffer(uniform, 0, frame);
    device.queue.writeBuffer(
      args,
      0,
      new Uint32Array([c.showWireframe ? edges.length : blade.indices.length, 0]),
    );
    const encoder = device.createCommandEncoder();
    const compute = encoder.beginComputePass();
    compute.setPipeline(place);
    compute.setBindGroup(0, computeGroup);
    compute.dispatchWorkgroups(tiles, tiles);
    compute.end();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }],
      depthStencilAttachment: {
        view: depth.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    });
    function use(layer: typeof sky) {
      pass.setPipeline(layer.p);
      pass.setBindGroup(0, layer.group);
    }
    use(sky);
    pass.draw(3);
    use(floor);
    pass.setIndexBuffer(ground, 'uint32');
    pass.drawIndexed(cells.length);
    use(c.showWireframe ? wire : grass);
    pass.setVertexBuffer(0, points);
    pass.setIndexBuffer(c.showWireframe ? lines : indices, 'uint32');
    pass.drawIndexedIndirect(args, 0);
    pass.end();
    // Sample statistics asynchronously. Rendering never waits for the count.
    const sample = frames++ % 20 === 0 && counter.mapState === 'unmapped';
    if (sample) encoder.copyBufferToBuffer(args, 4, counter, 0, 4);
    device.queue.submit([encoder.finish()]);
    if (sample)
      void counter
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          count = new Uint32Array(counter.getMappedRange())[0];
          counter.unmap();
        })
        .catch(() => {
          /* device disposed during readback */
        });
    texture.needsUpdate = true;
    renderer.setRenderTarget(null);
    renderer.setViewport(rect.x, rect.y, rect.width, rect.height);
    renderer.setScissor(rect.scissorX, rect.scissorY, rect.scissorWidth, rect.scissorHeight);
    renderer.setScissorTest(true);
    renderer.render(quad, ortho);
  };
  return {
    frame,
    render,
    get count() {
      return count;
    },
    get bandwidth() {
      return (canvas.width * canvas.height * 12) / 1048576;
    },
    dispose() {
      texture.dispose();
      quad.material.dispose();
      quad.geometry.dispose();
      ctx.unconfigure();
      device.destroy();
    },
  };
}

export function createProceduralGrassRuntime(adapter?: GPUAdapter | null): TechniqueRuntime {
  let fallback: TechniqueRuntime | undefined;
  let field: ReturnType<typeof createField> | undefined;
  let disposed = false;
  const params: Record<string, number | boolean | string> = { wind: 1, clump: 0.85, bend: 0.85, lod: false };
  function recover(error: unknown) {
    if (disposed || fallback) return;
    console.warn('WebGPU meadow unavailable', error);
    fallback = createInstancedBladeGrassRuntime();
    field?.dispose();
    field = undefined;
  }
  async function init() {
    if (!adapter) {
      recover('No WebGPU adapter');
      return;
    }
    if (disposed) return;
    const device = await adapter.requestDevice();
    if (disposed) {
      device.destroy();
      return;
    }
    device.addEventListener('uncapturederror', (e) => recover(e.error.message));
    void device.lost.then(recover);
    try {
      field = createField(device);
    } catch (error) {
      device.destroy();
      throw error;
    }
  }
  void init().catch(recover);
  let time = 0;
  return {
    id: 'foliage/procedural-grass',
    getControls: () => [
      { key: 'wind', label: '阵风强度', type: 'number', min: 0, max: 2, step: 0.05, defaultValue: 1 },
      { key: 'bend', label: '自然弯曲', type: 'number', min: 0, max: 1.5, step: 0.05, defaultValue: 0.85 },
      ...(fallback
        ? []
        : [
            {
              key: 'clump',
              label: 'Voronoi 聚簇',
              type: 'number' as const,
              min: 0,
              max: 1,
              step: 0.05,
              defaultValue: 0.85,
            },
            { key: 'lod', label: '分块 LOD · 近青远橙', type: 'boolean' as const, defaultValue: false },
          ]),
    ],
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, c) => {
      if (c.animate) time = elapsed;
      if (fallback) {
        fallback.setParam('windStrength', params.wind);
        fallback.setParam('bladeCurvature', params.bend);
        fallback.update(elapsed, c);
      }
      if (field) {
        field.frame[35] = time;
        field.frame[39] = Number(params.wind);
        field.frame.set([Number(params.clump), Number(params.bend), Number(params.lod)], 40);
      }
    },
    prepareFrame: () => {},
    renderViewport: (...args) => {
      if (fallback) fallback.renderViewport(...args);
      else field?.render(...args);
    },
    getStats: () =>
      fallback
        ? { ...fallback.getStats(), note: 'WebGPU 不可用 · WebGL2 实例化回退' }
        : {
            passes: 3,
            drawCalls: 4,
            triangles: 131075 + (field?.count ?? 0) * 7,
            activeRtCount: 2,
            estimatedRtBandwidthMb: field?.bandwidth ?? 0,
            shadowMapRes: null,
            note: field
              ? 'WebGPU · ' + field.count.toLocaleString() + ' 根可见草叶 · Indirect'
              : 'WebGPU 初始化中',
          },
    dispose: () => {
      disposed = true;
      field?.dispose();
      fallback?.dispose();
    },
  };
}
