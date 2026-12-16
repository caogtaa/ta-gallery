import * as T from 'three';
import { settings, slider, toggle, menu, stats } from '@shared/harness/lab-controls';
import { createVfxArenaScene, createVfxPrepassTarget } from '@shared/scenes/vfx-arena';
import { fullscreen, instanced } from '@shared/harness/field-lab';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import type { TechniqueRuntime } from '@shared/types/technique';
import vertexShader from './core/vortex.vert.glsl?raw';
import fragmentShader from './core/vortex.frag.glsl?raw';
import resolveShader from './core/vortex-resolve.frag.glsl?raw';

const maxSegments = 32;
export function createRuntime(): TechniqueRuntime {
  const rig = createVfxArenaScene();
  const { api, p } = settings([
    menu('view', '视图 / View', [
      '合成 / Lit',
      '单条交叉带 / Single strip',
      '分段网格 / Segments',
      '连续 UV / UV',
      '法线 / Normals',
      '透明遮罩 / Mask',
    ]),
    menu('blend', '混合 / Blend', ['加权 OIT / Weighted OIT', '直接混合 / Direct alpha']),
    menu('look', '配色 / Palette', ['风暴 / Storm', '极光 / Aurora', '火旋风 / Fire', '扬沙 / Dust']),
    slider('count', '长带数 / Strips', 400, 1, 700, 1),
    slider('segments', '每条分段 / Segments', 15, 2, maxSegments, 1),
    slider('bend', '单条弯曲 / Strip bend', 1),
    slider('span', '弧度 / Arc (rad)', 4.6, 1, 8, 0.1),
    slider('radius', '半径 / Radius', 0.38, 0.15, 0.7),
    slider('stripWidth', '带宽 / Width', 0.35, 0.05, 0.8),
    slider('detail', '噪声 / Noise', 0.9),
    slider('opacity', '不透明度 / Opacity', 0.68),
    slider('speed', '速度 / Speed', 1, -2, 2),
    toggle('play', '自动 / Play'),
    slider('time', '手动时间 / Scrub', 0, 0, 20),
  ]);
  const arena = createVfxPrepassTarget(2, 2);
  arena.texture.colorSpace = T.SRGBColorSpace;
  arena.texture.name = 'Arena';
  const oit = new T.WebGLRenderTarget(2, 2, {
    count: 2,
    type: T.HalfFloatType,
    depthBuffer: false,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  });
  oit.textures[0].name = 'Weighted color';
  oit.textures[1].format = T.RedFormat;
  oit.textures[1].name = 'Optical depth';
  const hasScene = { value: true };
  const common = {
    time: { value: 0 },
    segments: { value: 15 },
    mode: { value: 0 },
    bend: { value: 1 },
    span: { value: 0 },
    radius: { value: 0 },
    stripWidth: { value: 0 },
    detail: { value: 0 },
    opacity: { value: 0 },
    palette: { value: 0 },
    noiseTex: { value: rig.vfxNoiseTex },
    origin: { value: rig.pedestalTop },
    sun: { value: new T.Vector3() },
  };
  const materialOptions = {
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
  };
  const direct = createRawGLSL3Material({ ...materialOptions, defines: { DIRECT: 1 }, uniforms: common });
  const weighted = createRawGLSL3Material({
    ...materialOptions,
    uniforms: { ...common, hasScene, sceneDepth: { value: arena.depthTexture } },
    depthTest: false,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
  });
  direct.forceSinglePass = weighted.forceSinglePass = true;
  const g = instanced(12 * maxSegments);
  const mesh = new T.Mesh(g, weighted);
  mesh.name = 'Vortex strips';
  mesh.frustumCulled = false;
  const ribbons = new T.Scene();
  const clear = new T.Color();
  weighted.name = 'Weighted ribbons';
  direct.name = 'Direct ribbons';
  const resolve = fullscreen(resolveShader, {
    hasScene,
    sceneColor: { value: arena.texture },
    accumulation: { value: oit.textures[0] },
    attenuation: { value: oit.textures[1] },
    background: { value: clear },
  });
  resolve.material.name = 'OIT composite';
  let prev = 0,
    clock = 0,
    useOIT = false;
  return {
    id: 'vfx-decals/stateless-vortex',
    ...api,
    auxiliary: [rig.opaqueGroup],
    setCoreOnly(core) {
      hasScene.value = !core;
      weighted.uniforms.sceneDepth.value = core ? null : arena.depthTexture;
      resolve.material.uniforms.sceneColor.value = core ? null : arena.texture;
    },
    prepareFrame() {},
    update(t, c) {
      clock = p.play ? clock + (t - prev) * +p.speed : +p.time;
      prev = t;
      common.time.value = clock;
      common.sun.value.copy(rig.syncFrame(t, c));
      const mode = (common.mode.value = +p.view);
      common.palette.value = +p.look;
      for (const key of ['segments', 'bend', 'span', 'radius', 'stripWidth', 'detail', 'opacity'] as const)
        common[key].value = +p[key];
      g.setDrawRange(0, 12 * +p.segments);
      g.instanceCount = mode === 1 || mode === 3 ? 1 : mode === 2 ? Math.min(6, +p.count) : +p.count;
      direct.wireframe = c.showWireframe;
      direct.depthWrite = mode >= 1 && mode <= 3;
    },
    renderViewport(r, cam, v) {
      useOIT =
        +p.blend === 0 &&
        +p.view === 0 &&
        !direct.wireframe &&
        (r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float'));
      const parent = useOIT ? ribbons : rig.vfxLayer;
      if (mesh.parent !== parent) parent.add(mesh);
      mesh.material = useOIT ? weighted : direct;
      if (!useOIT) {
        r.render(rig.scene, cam);
        return;
      }
      const w = Math.max(2, Math.round(v.width * r.getPixelRatio())),
        h = Math.max(2, Math.round(v.height * r.getPixelRatio()));
      if (hasScene.value) {
        arena.setSize(w, h);
        r.setRenderTarget(arena);
        r.clear();
        r.render(rig.scene, cam);
      }
      oit.setSize(w, h);
      r.setRenderTarget(oit);
      r.getClearColor(clear);
      const alpha = r.getClearAlpha();
      r.setClearColor(0, 0);
      r.clear(true, false, false);
      r.setClearColor(clear, alpha);
      r.render(ribbons, cam);
      resolve.draw(r, null);
    },
    getStats() {
      const triangles = g.instanceCount * +p.segments * 4;
      const passes = useOIT ? (hasScene.value ? 3 : 2) : 1;
      return {
        ...stats(
          passes,
          passes,
          triangles + (useOIT ? 2 : 0),
          useOIT ? (hasScene.value ? 2 : 1) : 0,
          useOIT ? (oit.width * oit.height * (hasScene.value ? 36 : 20)) / 1048576 : 0,
        ),
        diagnostic: {
          title: g.instanceCount + ' × ' + p.segments + ' × 4 = ' + triangles + ' △',
          hint: (useOIT ? 'Weighted OIT' : 'Direct') + ' · 0 B / strip',
        },
      };
    },
    dispose() {
      g.dispose();
      direct.dispose();
      weighted.dispose();
      arena.dispose();
      oit.dispose();
      resolve.dispose();
      rig.dispose();
    },
  };
}
