import * as THREE from 'three';
import type { CoverageLayer, FillSample, ViewportRect } from '../types/technique';

export type CoverageMode = 'off' | 'sample' | 'heat';
export type { CoverageLayer };
export interface ScreenDraw {
  scene: THREE.Object3D;
  camera: THREE.Camera;
  viewport: THREE.Vector4;
  materials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  override?: THREE.Material | null;
}

// Share a single target. Copy each count before clearing it, leaving the
// requested view in the target for presentation. Only pair on readback frames.
export function coveragePasses(layer: CoverageLayer, read: boolean): CoverageLayer[] {
  if (!read) return [layer];
  if (layer === 'geometry') return ['depth', 'geometry'];
  return layer === 'depth' ? ['geometry', 'depth'] : ['geometry', 'depth', 'visible'];
}

export function combineCoverage(
  layer: CoverageLayer,
  samples: Partial<Record<CoverageLayer, FillSample>>,
): FillSample {
  const result: FillSample = { ...samples[layer]!, layer };
  const { geometry, depth } = samples;
  // Clipping only the denominator yields a lower bound. A clipped numerator
  // makes the estimate ambiguous. Never turn a missing estimate into zero.
  if (geometry?.layers && depth && !depth.saturated) {
    result.depthSavings = Math.max(0, 1 - depth.layers / geometry.layers);
    result.savingsLowerBound = geometry.saturated;
  }
  return result;
}

// src=0, dst=254/255. With RGBA8 round-to-nearest, a byte b loses
// round(b/255) = 1 per fragment while b >= 128. Stop a little short of
// that plateau to allow for fixed-function blend precision differences.
export const coverageDecay = 254 / 255;
export const coverageCap = 120;
export function countCoverage(bytes: Uint8Array, width: number, start: number, end: number): FillSample {
  let covered = 0,
    sum = 0,
    peak = 0;
  const height = bytes.length / (4 * width);
  for (let y = 0; y < height; y++) {
    for (let x = start; x < end; x++) {
      const value = bytes[4 * (x + y * width)];
      if (value === 255) continue;
      const layers = Math.min(coverageCap, 255 - value);
      covered++;
      sum += layers;
      peak = Math.max(peak, layers);
    }
  }
  const pixels = Math.max(1, height * (end - start));
  return { coverage: covered / pixels, layers: sum / pixels, peak, saturated: peak >= coverageCap };
}

export class Overdraw {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    depthBuffer: true,
    stencilBuffer: true,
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
        float n=floor((1.-texture2D(counts,st).r)*255.+.5);
        vec3 c=n<.5 ? vec3(.045,.05,.078) : n<1.5 ? vec3(.12,.37,.84) :
               n<2.5 ? vec3(.05,.8,.77) : n<4.5 ? vec3(.83,.91,.29) :
               n<8.5 ? vec3(1.,.49,.08) : vec3(1.,.12,.29);
        gl_FragColor=vec4(c,1.);
      }`,
    }),
  );
  private readonly variants = new Map<THREE.Material, { version: number; material: THREE.Material }>();

  // Preserve the exact vertex shader, live uniforms and any gl_FragDepth
  // output. Never recompile or change the actual scene's alpha test.
  private unclipped(m: THREE.Material) {
    const custom = m instanceof THREE.ShaderMaterial;
    if (!m.alphaTest && !m.alphaHash && !(custom && /\bdiscard\s*;/.test(m.fragmentShader))) return m;
    const cached = this.variants.get(m);
    let variant: THREE.Material;
    if (!cached || cached.version !== m.version) {
      cached?.material.dispose();
      if (custom) {
        // ShaderMaterial.clone() normally duplicates textures and cannot
        // clone RT attachments. Borrow the source's uniform references.
        const source = Object.create(m) as THREE.ShaderMaterial;
        source.uniforms = {};
        source.uniformsGroups = [];
        const copy = source.clone();
        copy.uniforms = m.uniforms;
        copy.uniformsGroups = m.uniformsGroups;
        copy.fragmentShader = m.fragmentShader.replace(/\bdiscard\s*;/g, '{}');
        variant = copy;
      } else variant = m.clone();
      variant.alphaTest = 0;
      variant.alphaHash = false;
      this.variants.set(m, { version: m.version, material: variant });
    } else variant = cached.material;
    variant.side = m.side;
    variant.depthTest = m.depthTest;
    variant.depthWrite = m.depthWrite;
    variant.depthFunc = m.depthFunc;
    if ('wireframe' in m && 'wireframe' in variant) variant.wireframe = m.wireframe;
    return variant;
  }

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

  replay(
    renderer: THREE.WebGLRenderer,
    vp: ViewportRect,
    draws: ScreenDraw[],
    show: boolean,
    layer: CoverageLayer,
  ) {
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
    const blend = new THREE.Color(coverageDecay, coverageDecay, coverageDecay);
    const read = !this.pending && performance.now() >= this.next;
    const phases = coveragePasses(layer, read);
    const reads: Promise<FillSample>[] = [];
    let phase: CoverageLayer;
    let pass: ScreenDraw;
    renderer.autoClear = false;
    renderer.renderBufferDirect = (camera, scene, geo, material, obj, group) => {
      if (!pass.materials.has(obj as THREE.Mesh)) return;
      const geometry = phase === 'geometry';
      if (!material.colorWrite) {
        // A prepass can determine every later Equal test, but adds no color layers.
        if (!geometry) direct.call(renderer, camera, scene, geo, material, obj, group);
        return;
      }
      const m = phase === 'visible' ? material : this.unclipped(material);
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
        depthTest: !geometry && m.depthTest,
        depthWrite: !geometry && m.depthWrite,
        stencilWrite: !geometry && m.stencilWrite,
      });
      try {
        direct.call(renderer, camera, scene, geo, m, obj, group);
      } finally {
        Object.assign(m, original);
      }
    };
    try {
      renderer.setClearColor(0xffffff, 1);
      const restore = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
      for (phase of phases) {
        rt.viewport.set(0, 0, w, h);
        renderer.setRenderTarget(rt);
        renderer.clear(true, true, true);
        for (pass of draws) {
          const { scene, camera, viewport, materials, override } = pass;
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
          const background = root.background,
            original = root.overrideMaterial;
          if (root.isScene) {
            root.background = null;
            root.overrideMaterial = override ?? null;
          }
          // Reusing the same mesh with a new material for the color pass
          // must not turn the captured depth prepass into a second color pass.
          try {
            for (const [mesh, mat] of materials) {
              if (mesh.material === mat) continue;
              restore.set(mesh, mesh.material);
              mesh.material = mat;
            }
            renderer.render(scene, camera);
          } finally {
            for (const [mesh, mat] of restore) mesh.material = mat;
            restore.clear();
            if (root.isScene) {
              root.background = background;
              root.overrideMaterial = original;
            }
          }
        }
        if (read) {
          const bytes = new Uint8Array(w * h * 4);
          reads.push(
            renderer
              .readRenderTargetPixelsAsync(rt, 0, 0, w, h, bytes)
              .then(() => countCoverage(bytes, w, x0, x1)),
          );
        }
      }
    } finally {
      renderer.renderBufferDirect = direct;
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = auto;
      renderer.setRenderTarget(saved);
    }
    if (read) {
      this.next = performance.now() + 650;
      this.pending = true;
      const epoch = this.epoch;
      Promise.all(reads)
        .then((results) => {
          if (epoch !== this.epoch) return;
          this.sample = combineCoverage(layer, Object.fromEntries(phases.map((key, i) => [key, results[i]])));
        })
        .catch(() => {
          if (epoch === this.epoch) this.sample = undefined;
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
    for (const variant of this.variants.values()) variant.material.dispose();
    this.variants.clear();
    this.target.dispose();
    this.quad.geometry.dispose();
    this.quad.material.dispose();
  }
}
