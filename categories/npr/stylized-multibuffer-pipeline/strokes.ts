import * as T from 'three';
import { countTarget } from '@shared/harness/webgpu-coverage';
import type { CoverageLayer } from '@shared/types/technique';
import type { NprStageController } from '@shared/scenes/npr-stage';

function sampleCrowns(stage: NprStageController) {
  stage.scene.updateMatrixWorld(true);
  const strokes: number[] = [];
  let seed = 457;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3(),
    p = new T.Vector3(),
    n = new T.Vector3();
  for (const { mesh, isFoliage, baseColor } of stage.courtyard.props) {
    if (!isFoliage) continue;
    const g = mesh.geometry,
      pos = g.attributes.position;
    const corner = (v: T.Vector3, k: number) =>
      v.fromBufferAttribute(pos, g.index?.getX(k) ?? k).applyMatrix4(mesh.matrixWorld);
    const origin = mesh.getWorldPosition(new T.Vector3());
    for (let i = 0; i < (g.index?.count ?? pos.count); i += 3) {
      corner(a, i);
      corner(b, i + 1);
      corner(c, i + 2);
      const count = Math.round(new T.Triangle(a, b, c).getArea() * 85);
      for (let j = 0; j < count; j++) {
        const u = Math.sqrt(rand()),
          v = rand();
        p.copy(a)
          .multiplyScalar(1 - u)
          .addScaledVector(b, u * (1 - v))
          .addScaledVector(c, u * v);
        n.subVectors(p, origin).normalize();
        p.addScaledVector(n, rand() * 0.068);
        strokes.push(p.x, p.y, p.z, rand(), n.x, n.y, n.z, 0.69 + 0.76 * baseColor.g);
      }
    }
  }
  return new Float32Array(strokes);
}

export function createStrokes(
  device: GPUDevice,
  stage: NprStageController,
  module: GPUShaderModule,
  frame: GPUBuffer,
) {
  const data = sampleCrowns(stage),
    U = GPUBufferUsage;
  const anchors = device.createBuffer({ size: data.byteLength, usage: U.STORAGE | U.COPY_DST });
  device.queue.writeBuffer(anchors, 0, data);
  const count = data.length / 8;
  const ids = device.createBuffer({ size: count * 4, usage: U.STORAGE });
  const args = device.createBuffer({ size: 16, usage: U.STORAGE | U.INDIRECT | U.COPY_DST | U.COPY_SRC });
  const sample = device.createBuffer({ size: 16, usage: U.MAP_READ | U.COPY_DST });
  const cull = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'cull' } });
  function bind(pipe: GPUComputePipeline | GPURenderPipeline, compute: boolean) {
    return device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frame } },
        { binding: 14, resource: { buffer: anchors } },
        { binding: compute ? 15 : 17, resource: { buffer: ids } },
        ...(compute ? [{ binding: 16, resource: { buffer: args } }] : []),
      ],
    });
  }
  const job = bind(cull, true);
  const pipes = new Map<string, { pipe: GPURenderPipeline; group: GPUBindGroup }>();
  let last = 0,
    visible = 0,
    reading = false;
  return {
    prepare(encoder: GPUCommandEncoder, timestampWrites?: GPUComputePassTimestampWrites) {
      encoder.clearBuffer(args);
      const pass = encoder.beginComputePass({ timestampWrites });
      pass.setPipeline(cull);
      pass.setBindGroup(0, job);
      pass.dispatchWorkgroups(Math.ceil(count / 64));
      pass.end();
      if (performance.now() > last + 350 && sample.mapState === 'unmapped') {
        encoder.copyBufferToBuffer(args, 0, sample, 0, 16);
        reading = true;
        last = performance.now();
      }
    },
    sample() {
      if (!reading) return;
      reading = false;
      void sample
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          visible = new Uint32Array(sample.getMappedRange())[1];
          sample.unmap();
        })
        .catch(() => {});
    },
    get count() {
      return visible;
    },
    draw(pass: GPURenderPassEncoder, layer?: CoverageLayer) {
      let state = pipes.get(layer ?? 'beauty');
      if (!state) {
        const pipe = device.createRenderPipeline({
          layout: 'auto',
          vertex: { module, entryPoint: 'card' },
          fragment: {
            module,
            entryPoint: layer ? (layer === 'visible' ? 'cardCount' : 'coverage') : 'stroke',
            targets: layer
              ? [countTarget()]
              : [{ format: 'rgba8unorm' }, { format: 'rgba16float' }, { format: 'rgba16float' }],
          },
          depthStencil:
            layer === 'geometry'
              ? undefined
              : { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
        });
        state = { pipe, group: bind(pipe, false) };
        pipes.set(layer ?? 'beauty', state);
      }
      pass.setPipeline(state.pipe);
      pass.setBindGroup(0, state.group);
      pass.drawIndirect(args, 0);
    },
  };
}
