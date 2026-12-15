import * as THREE from 'three';
import type { FillSample, ViewportRect } from '../types/technique';

export type CoverageMode = 'off' | 'sample' | 'heat';
export type ScreenDraw = { scene: THREE.Object3D; camera: THREE.Camera; viewport: THREE.Vector4 };

// Black-box shaders (including discard, skinning and procedural vertices) can
// keep their own output. With src=0, dst=constant, each passing fragment
// attenuates white by 0.8. RGBA8 rounds to a plateau, so cap the result.
const decay = 0.8;
const cap = 16;
export function countCoverage(bytes: Uint8Array, width: number, start: number, end: number): FillSample {
  let covered = 0,
    sum = 0,
    peak = 0;
  const height = bytes.length / (4 * width);
  for (let y = 0; y < height; y++) {
    for (let x = start; x < end; x++) {
      const value = bytes[4 * (x + y * width)];
      if (value === 255) continue;
      const layers = Math.min(cap, Math.round(Math.log(value / 255) / Math.log(decay)));
      covered++;
      sum += layers;
      peak = Math.max(peak, layers);
    }
  }
  const pixels = Math.max(1, height * (end - start));
  return { coverage: covered / pixels, layers: sum / pixels, peak, saturated: peak >= cap };
}

export class Overdraw {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  private readonly camera = new THREE.Camera();
  private readonly quad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: { counts: { value: this.target.texture } },
      depthTest: false,
      depthWrite: false,
      vertexShader: `varying vec2 st;
      void main(){ st=uv; gl_Position=vec4(position.xy,0.,1.); }`,
      fragmentShader: `uniform sampler2D counts;
      varying vec2 st;
      void main(){
        float n=floor(log(max(texture2D(counts,st).r,.001))/log(.8)+.5);
        vec3 c=n<.5 ? vec3(.045,.05,.078) : n<1.5 ? vec3(.12,.37,.84) :
               n<2.5 ? vec3(.05,.8,.77) : n<4.5 ? vec3(.83,.91,.29) :
               n<8.5 ? vec3(1.,.49,.08) : vec3(1.,.12,.29);
        gl_FragColor=vec4(c,1.);
      }`,
    }),
  );
  private next = 0;
  private pending = false;
  private epoch = 0;
  sample?: FillSample;

  constructor() {
    this.quad.frustumCulled = false;
  }

  due(mode: CoverageMode) {
    return mode === 'heat' || (mode === 'sample' && !this.pending && performance.now() >= this.next);
  }

  replay(renderer: THREE.WebGLRenderer, vp: ViewportRect, draws: ScreenDraw[], show: boolean) {
    const rt = this.target;
    const scale = Math.min(1, 512 / Math.max(vp.width, vp.height));
    const w = Math.max(1, Math.round(vp.width * scale)),
      h = Math.max(1, Math.round(vp.height * scale));
    rt.setSize(w, h);
    const x0 = Math.round(((vp.scissorX - vp.x) * w) / vp.width);
    const x1 = Math.round(((vp.scissorX + vp.scissorWidth - vp.x) * w) / vp.width);
    const saved = renderer.getRenderTarget();
    const clear = renderer.getClearColor(new THREE.Color()),
      alpha = renderer.getClearAlpha();
    const direct = renderer.renderBufferDirect;
    const auto = renderer.autoClear;
    const blend = new THREE.Color(decay, decay, decay);
    renderer.autoClear = false;
    renderer.renderBufferDirect = (camera, scene, geo, m, obj, group) => {
      if (!m.colorWrite) return;
      const original = {
        blending: m.blending,
        blendSrc: m.blendSrc,
        blendDst: m.blendDst,
        blendEquation: m.blendEquation,
        blendColor: m.blendColor,
        depthTest: m.depthTest,
        depthWrite: m.depthWrite,
        stencilWrite: m.stencilWrite,
      };
      Object.assign(m, {
        blending: THREE.CustomBlending,
        blendSrc: THREE.ZeroFactor,
        blendDst: THREE.ConstantColorFactor,
        blendEquation: THREE.AddEquation,
        blendColor: blend,
        depthTest: false,
        depthWrite: false,
        stencilWrite: false,
      });
      try {
        direct.call(renderer, camera, scene, geo, m, obj, group);
      } finally {
        Object.assign(m, original);
      }
    };
    try {
      rt.viewport.set(0, 0, w, h);
      renderer.setRenderTarget(rt);
      renderer.setClearColor(0xffffff, 1);
      renderer.clear(true, false, false);
      for (const { scene, camera, viewport } of draws) {
        rt.viewport
          .set(
            ((viewport.x - vp.x) * w) / vp.width,
            ((viewport.y - vp.y) * h) / vp.height,
            (viewport.z * w) / vp.width,
            (viewport.w * h) / vp.height,
          )
          .round();
        renderer.setRenderTarget(rt);
        const root = scene as THREE.Scene;
        const background = root.background;
        if (root.isScene) root.background = null;
        try {
          renderer.render(scene, camera);
        } finally {
          if (root.isScene) root.background = background;
        }
      }
    } finally {
      renderer.renderBufferDirect = direct;
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = auto;
      renderer.setRenderTarget(saved);
    }
    if (!this.pending && performance.now() >= this.next) {
      this.next = performance.now() + 650;
      this.pending = true;
      const epoch = this.epoch;
      const bytes = new Uint8Array(w * h * 4);
      renderer
        .readRenderTargetPixelsAsync(rt, 0, 0, w, h, bytes)
        .then(() => {
          if (epoch === this.epoch) this.sample = countCoverage(bytes, w, x0, x1);
        })
        .catch(() => {
          this.sample = undefined;
        })
        .finally(() => {
          this.pending = false;
        });
    }
    if (show) {
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(this.quad, this.camera);
    }
  }

  dispose() {
    this.epoch++;
    this.target.dispose();
    this.quad.geometry.dispose();
    this.quad.material.dispose();
  }
}
