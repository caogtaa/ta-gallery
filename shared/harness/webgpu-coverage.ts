import type { FillSample, ViewportRect } from '../types/technique';
import { countCoverage, type CoverageMode } from './overdraw';

// Keep the same fragment program for discard and the same vertex layout for
// indirect/instanced draws. Only the depth and blending state change.
export function countTarget(): GPUColorTargetState {
  const channel: GPUBlendComponent = { srcFactor: 'zero', dstFactor: 'constant' };
  return { format: 'rgba8unorm', blend: { color: channel, alpha: channel } };
}

export class WebGpuCoverage {
  private target?: GPUTexture;
  private paint?: GPURenderPipeline;
  private group?: GPUBindGroup;
  private buffer?: GPUBuffer;
  private next = 0;
  private epoch = 0;
  sample?: FillSample;
  pixels = 0;
  core = false;
  mode: CoverageMode = 'off';

  constructor(private device: GPUDevice) {}

  configure(core: boolean, mode: CoverageMode) {
    this.mode = mode;
    this.core = core;
    this.sample = undefined;
    this.next = 0;
    this.epoch++;
    if (mode === 'off') {
      this.target?.destroy();
      this.target = undefined;
      this.group = undefined;
    }
  }

  replay(output: GPUTexture, vp: ViewportRect, draw: (pass: GPURenderPassEncoder) => void) {
    this.pixels = Math.round((output.width * output.height * vp.scissorWidth) / vp.width);
    if (this.mode === 'off') return;
    const read = !this.buffer && performance.now() >= this.next;
    if (!read && this.mode !== 'heat') return;
    const device = this.device;
    const scale = Math.min(1, 512 / Math.max(output.width, output.height));
    const w = Math.max(1, Math.round(output.width * scale)),
      h = Math.max(1, Math.round(output.height * scale));
    if (!this.target || this.target.width !== w || this.target.height !== h) {
      this.target?.destroy();
      this.target = device.createTexture({
        format: 'rgba8unorm',
        size: [w, h],
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
      });
      this.group = undefined;
    }
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        { view: this.target.createView(), loadOp: 'clear', clearValue: [1, 1, 1, 1], storeOp: 'store' },
      ],
    });
    pass.setBlendConstant([0.8, 0.8, 0.8, 0.8]);
    draw(pass);
    pass.end();
    const stride = Math.ceil(w / 64) * 64;
    if (read) {
      this.next = performance.now() + 650;
      this.buffer = device.createBuffer({
        size: stride * h * 4,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      encoder.copyTextureToBuffer({ texture: this.target }, { buffer: this.buffer, bytesPerRow: stride * 4 }, [
        w,
        h,
      ]);
    }
    if (this.mode === 'heat') {
      if (!this.paint) {
        const module = device.createShaderModule({
          code: `
          struct Vertex { @builtin(position) p:vec4f, @location(0) uv:vec2f }
          @vertex fn vs(@builtin(vertex_index) i:u32)->Vertex {
            let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
            return Vertex(vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1),uv);
          }
          @group(0) @binding(0) var tex:texture_2d<f32>;
          @fragment fn fs(v:Vertex)->@location(0) vec4f {
            let r=textureLoad(tex,vec2i(v.uv*vec2f(textureDimensions(tex))),0).r;
            let n=round(log(max(r,.001))/log(.8));
            if(n<.5){return vec4f(.045,.05,.078,1);}
            if(n<1.5){return vec4f(.12,.37,.84,1);}
            if(n<2.5){return vec4f(.05,.8,.77,1);}
            if(n<4.5){return vec4f(.83,.91,.29,1);}
            if(n<8.5){return vec4f(1,.49,.08,1);}
            return vec4f(1,.12,.29,1);
          }`,
        });
        this.paint = device.createRenderPipeline({
          layout: 'auto',
          vertex: { module, entryPoint: 'vs' },
          fragment: { module, entryPoint: 'fs', targets: [{ format: output.format }] },
        });
      }
      this.group ??= device.createBindGroup({
        layout: this.paint.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: this.target.createView() }],
      });
      const display = encoder.beginRenderPass({
        colorAttachments: [{ view: output.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      display.setPipeline(this.paint);
      display.setBindGroup(0, this.group);
      display.draw(3);
      display.end();
    }
    device.queue.submit([encoder.finish()]);
    if (read && this.buffer) {
      const buffer = this.buffer,
        epoch = this.epoch;
      const start = Math.round(((vp.scissorX - vp.x) * w) / vp.width);
      const end = Math.round(((vp.scissorX - vp.x + vp.scissorWidth) * w) / vp.width);
      void buffer
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          if (epoch === this.epoch)
            this.sample = countCoverage(new Uint8Array(buffer.getMappedRange()), stride, start, end);
          buffer.unmap();
        })
        .catch(() => {})
        .finally(() => {
          buffer.destroy();
          this.buffer = undefined;
        });
    }
  }
}
