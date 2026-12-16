import * as THREE from 'three';
import { textureSize } from './texture-size';
import type { DrawEvent, FrameProfile, RuntimeStats, TechniqueRuntime, ViewportRect } from '../types/technique';
import { GpuTimer } from './gpu-timer';
import { Overdraw, type CoverageLayer, type CoverageMode, type ScreenDraw } from './overdraw';

interface Sample {
  passes: number;
  calls: number;
  triangles: number;
  textures: Set<THREE.Texture>;
  targets: Set<THREE.RenderTarget>;
  sampled: Set<THREE.Texture>;
}
type Uniform = { id: string; seq?: Uniform[] };

// Three r176 retains only linked, active uniforms in uniformsList. Looking
// at material.uniforms alone would count all six fields on every fire pass.
function recordMaterial(
  sample: Sample,
  renderer: THREE.WebGLRenderer,
  material: THREE.Material,
  object: THREE.Object3D,
) {
  const textures = new Set<string>();
  const props = renderer.properties.get(material) as {
    uniformsList?: Uniform[];
    uniforms?: Record<string, THREE.IUniform>;
  };
  function add(value: unknown, uniform?: Uniform) {
    if (value instanceof THREE.Texture) {
      sample.textures.add(value);
      textures.add(value.name || 'T' + value.id);
      const target = (value as THREE.Texture & { renderTarget?: THREE.RenderTarget }).renderTarget;
      if (target) {
        sample.sampled.add(value);
        sample.targets.add(target);
      }
    } else if (uniform?.seq && value) {
      for (const u of uniform.seq) add((value as Record<string, unknown>)[u.id], u);
    } else if (Array.isArray(value) && value[0] instanceof THREE.Texture) {
      for (const texture of value) add(texture);
    }
  }
  if (props.uniformsList && props.uniforms) {
    for (const uniform of props.uniformsList) add(props.uniforms[uniform.id]?.value, uniform);
  }
  if (object instanceof THREE.SkinnedMesh) add(object.skeleton.boneTexture);
  if (object instanceof THREE.InstancedMesh) add(object.morphTexture);
  return [...textures].join(' | ');
}

export class FrameProfiler {
  private readonly timer: GpuTimer;
  private readonly results = new Map<
    TechniqueRuntime,
    Pick<RuntimeStats, 'profile' | 'passes' | 'drawCalls' | 'triangles' | 'activeRtCount'>
  >();
  private native = new WeakSet<TechniqueRuntime>();
  private frames = new WeakMap<TechniqueRuntime, number>();
  private readonly probes = new Map<TechniqueRuntime, Overdraw>();
  private inputs = new WeakMap<THREE.RenderTarget, number>();
  private mode: CoverageMode = 'off';
  private layer: CoverageLayer = 'depth';
  private coreOnly = false;

  constructor(private renderer: THREE.WebGLRenderer) {
    this.timer = new GpuTimer(renderer.getContext() as WebGL2RenderingContext);
  }

  configure(coreOnly: boolean, mode: CoverageMode, layer: CoverageLayer = 'depth') {
    if (this.coreOnly === coreOnly && this.mode === mode && this.layer === layer) return;
    this.coreOnly = coreOnly;
    this.mode = mode;
    this.layer = layer;
    this.reset();
  }

  reset() {
    this.frames = new WeakMap();
    this.inputs = new WeakMap();
    this.timer.reset();
    this.results.clear();
    for (const probe of this.probes.values()) probe.dispose();
    this.probes.clear();
  }

  private readCounters = true;
  poll(readCounters: boolean) {
    this.readCounters = readCounters;
    this.timer.poll();
  }

  stats(runtime: TechniqueRuntime) {
    return { ...runtime.getStats(), ...this.results.get(runtime) };
  }

  measure(runtime: TechniqueRuntime, vp: ViewportRect, render: () => void) {
    const age = this.frames.get(runtime) ?? 0;
    if (runtime.externalGpu) {
      if (
        (!age || !this.native.has(runtime)) &&
        runtime.configureNative?.(this.coreOnly, this.mode, this.layer)
      ) {
        this.frames.set(runtime, 1);
        this.native.add(runtime);
      }
      render();
      this.results.delete(runtime);
      return;
    }
    this.native.delete(runtime);
    this.frames.set(runtime, age + 1);
    const renderer = this.renderer;
    const renderScene = renderer.render,
      direct = renderer.renderBufferDirect,
      clear = renderer.clear;
    const canIsolate = !!(runtime.auxiliary?.length || runtime.inputScenes?.length);
    const coreOnly = this.coreOnly && canIsolate;
    if (!age) runtime.setCoreOnly?.(coreOnly);
    const frozenInputs = coreOnly && !!runtime.inputScenes?.length;
    const probe = this.mode === 'off' ? undefined : (this.probes.get(runtime) ?? new Overdraw());
    if (probe) this.probes.set(runtime, probe);
    const capture = probe?.due(this.mode);
    const measuredDraw = () => {
      // Exclude shader warm-up and the first capture of static scene inputs.
      if (age < 3) render();
      else this.timer.measure(runtime, render);
    };
    // Only walk linked uniforms on frames that the panel actually displays.
    if (!this.readCounters && !coreOnly && !capture) return measuredDraw();
    const cached = (rt: THREE.RenderTarget) => this.inputs.get(rt) === rt.texture.version;
    // Dedicated scene inputs are captured once. Subsequent clears would erase
    // the very color/depth data being consumed by the isolated effect.
    if (frozenInputs)
      renderer.clear = (...args) => {
        const rt = renderer.getRenderTarget();
        if (!rt || !cached(rt)) clear.apply(renderer, args);
      };
    const sample: Sample = {
      passes: 0,
      calls: 0,
      triangles: 0,
      textures: new Set(),
      targets: new Set(),
      sampled: new Set(),
    };
    const screen: ScreenDraw[] = [];
    const events: DrawEvent[] = [];
    const scale = renderer.getPixelRatio();
    const hidden = new Set<THREE.Object3D>();
    const hide = () => {
      if (!coreOnly) return;
      for (const node of runtime.auxiliary ?? []) {
        if (node.visible) {
          hidden.add(node);
          node.visible = false;
        }
      }
    };
    const restore = () => {
      for (const node of hidden) node.visible = true;
      hidden.clear();
    };

    let materials: ScreenDraw['materials'] | undefined;
    if (capture || this.readCounters)
      renderer.renderBufferDirect = (camera, scene, geo, material, object, group) => {
        const before = renderer.info.render.calls;
        const tris = renderer.info.render.triangles;
        direct.call(renderer, camera, scene, geo, material, object, group);
        if (renderer.info.render.calls > before) {
          if (materials && !renderer.getRenderTarget()) {
            const mesh = object as THREE.Mesh;
            materials.set(mesh, mesh.material);
          }
          if (this.readCounters) {
            const textures = recordMaterial(sample, renderer, material, object);
            const rt = renderer.getRenderTarget();
            const count =
              object instanceof THREE.InstancedMesh
                ? object.count
                : geo instanceof THREE.InstancedBufferGeometry
                  ? geo.instanceCount
                  : 1;
            events.push({
              pass: sample.passes + 1,
              target: rt ? rt.texture.name || 'T' + rt.texture.id : 'Screen',
              size: rt
                ? rt.width + '×' + rt.height
                : Math.round(vp.width * scale) + '×' + Math.round(vp.height * scale),
              object: object.name || object.type + '#' + object.id,
              shader: material.name || material.type + '#' + material.id,
              instances: count,
              triangles: renderer.info.render.triangles - tris,
              test: material.depthTest
                ? (['Never', 'Always', '<', '≤', '=', '≥', '>', '≠'][material.depthFunc] ??
                  String(material.depthFunc))
                : 'off',
              write: Number(material.depthWrite),
              blend:
                !material.transparent && material.blending === THREE.NormalBlending
                  ? 'off'
                  : ['off', 'normal', 'add', 'subtract', 'multiply', 'custom'][material.blending],
              textures,
            });
          }
        }
      };
    renderer.render = (scene, camera) => {
      const target = renderer.getRenderTarget();
      const input = target && frozenInputs && runtime.inputScenes!.includes(scene);
      if (input && cached(target)) return;
      if (target) sample.targets.add(target);
      const viewport = !target && capture ? renderer.getViewport(new THREE.Vector4()) : undefined;
      materials = viewport ? new Map() : undefined;
      const info = renderer.info.render;
      const calls = renderer.info.autoReset ? 0 : info.calls;
      const tris = renderer.info.autoReset ? 0 : info.triangles;
      if (!input) hide();
      try {
        renderScene.call(renderer, scene, camera);
      } finally {
        restore();
      }
      if (viewport && materials?.size) {
        screen.push({ scene, camera, viewport, materials, override: (scene as THREE.Scene).overrideMaterial });
      }
      if (input) this.inputs.set(target, target.texture.version);
      sample.passes++;
      sample.calls += info.calls - calls;
      sample.triangles += info.triangles - tris;
    };
    try {
      measuredDraw();
    } finally {
      renderer.renderBufferDirect = direct;
      renderer.render = renderScene;
      renderer.clear = clear;
    }
    if (probe && capture) {
      hide();
      try {
        probe.replay(renderer, vp, screen, this.mode === 'heat', this.layer);
      } finally {
        restore();
      }
    }
    if (!this.readCounters || (frozenInputs && age === 0)) return;
    let textureBytes = 0,
      unknownTextures = 0;
    for (const texture of sample.textures) {
      const bytes = textureSize(texture);
      if (bytes === null) unknownTextures++;
      else textureBytes += bytes;
    }
    const profile: FrameProfile = {
      events,
      textureBytes,
      unknownTextures,
      gpuMs: this.timer.average(runtime),
      timerSupported: this.timer.supported,
      textures: sample.textures.size,
      sampledTargets: sample.sampled.size,
      coreOnly,
      canIsolate,
      frozenInputs,
      fill: probe?.sample,
      pixels: Math.round(vp.scissorWidth * vp.scissorHeight * renderer.getPixelRatio() ** 2),
    };
    this.results.set(runtime, {
      profile,
      passes: sample.passes,
      drawCalls: sample.calls,
      triangles: sample.triangles,
      activeRtCount: sample.targets.size,
    });
  }
}
