import { surfacePointer } from '@shared/harness/surface-pointer';
import * as T from 'three';
import { settings, slider, toggle, menu, stats } from '@shared/harness/lab-controls';
import { fullscreen, fieldRT } from '@shared/harness/field-lab';
import { createRawGLSL3Material, computeLightDirection } from '@shared/harness/shader-utils';
import type { TechniqueRuntime } from '@shared/types/technique';
import sim from './core/flow.frag.glsl?raw';
import vertexShader from './core/bank.vert.glsl?raw';
import fragmentShader from './core/bank.frag.glsl?raw';
import { bakeWaves } from './core/waves';
import { bakeBed } from './core/bed';
export function createRuntime(): TechniqueRuntime {
  const { p, api } = settings([
    menu('view', '视图 / View', [
      '合成 / River',
      '水深 / Depth',
      '流速 / Flow',
      '河床 / Bed',
      '干湿 / Wet cells',
      '水面法线 / Surface normals',
    ]),
    slider('source', '上游来水 / Source', 0.7, 0, 2),
    slider('drag', '河床摩擦 / Friction', 0.22, 0, 1),
    slider('limit', '输运水深上限 / Limit', 0.25, 0.1, 1),
    toggle('dry', '干床启动 / Start dry', false),
    toggle('sync', '同格采样 / Match bed'),
    slider('waves', '细浪强度 / Ripples', 0.65),
    toggle('orbit', '暂停交互 / Pause interaction', false),
    slider('height', '高差 / Drop', 1.6, 0, 3),
  ]);
  const n = 256;
  const size = n * 2 + 1;
  const map = new T.DataTexture(bakeBed(size), size, size);
  const normals = bakeWaves();
  map.needsUpdate = true;
  map.name = 'Valley';
  let a = fieldRT(n, 'River A', true),
    b = fieldRT(n, 'River B', true),
    time = 0,
    last = 0,
    key = '',
    steps = 0,
    acc = 0,
    enabled = true,
    hit = false;
  // Replay the displayed vertex displacement at the clicked pixel on demand.
  // Keep the hit on the GPU so dragging never blocks on readPixels.
  const pick = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  });
  pick.texture.name = 'River hit XZ';
  const lens = new T.PerspectiveCamera();
  const pointer = surfacePointer(
    () => !p.orbit,
    (_ray, _first, ndc, camera) => {
      lens.copy(camera);
      lens.setViewOffset(
        2048 * camera.aspect,
        2048,
        (ndc.x + 1) * 1024 * camera.aspect - 0.5,
        (1 - ndc.y) * 1024 - 0.5,
        1,
        1,
      );
      hit = true;
      return true;
    },
  );
  const common = { state: { value: a.texture }, bed: { value: map }, drop: { value: 1 } };
  const u = {
    ...common,
    pokeMap: { value: pick.texture },
    pouring: { value: false },
    axis: { value: -1 },
    flow: { value: new T.Vector4() },
  };
  const calc = fullscreen(sim, u);
  const light = new T.Vector3(),
    v = {
      ...common,
      light: { value: light },
      view: { value: 0 },
      clock: { value: 0 },
      waves: { value: normals },
      strength: { value: 0 },
      matchBed: { value: true },
    };
  const g = new T.PlaneGeometry(22, 22, n, n).rotateX(-Math.PI / 2);
  const scene = new T.Scene();
  scene.background = new T.Color(0.55, 0.65, 0.73);
  const layers = [0, 1].map((water) => {
    const m = createRawGLSL3Material({
      uniforms: v,
      vertexShader,
      fragmentShader,
      defines: { WATER: water },
      side: T.DoubleSide,
      transparent: !!water,
      depthWrite: !water,
    });
    m.forceSinglePass = true;
    const o = new T.Mesh(g, m);
    o.name = water ? 'Flow' : 'Banks';
    o.renderOrder = water;
    o.frustumCulled = false;
    scene.add(o);
    return o;
  });
  const pickScene = new T.Scene();
  const pickLayers = layers.map((_, water) => {
    const m = createRawGLSL3Material({
      uniforms: v,
      vertexShader,
      defines: { WATER: water },
      side: T.DoubleSide,
      fragmentShader: `#version 300 es
precision highp float;
in vec3 world;
centroid in vec4 fluid;
out vec4 color;
void main(){
#if WATER
  if(smoothstep(0.,.10,fluid.r)<1./255.) discard;
#endif
  color=vec4(world.x,world.z+2.,1.,world.y);
}`,
    });
    const mesh = new T.Mesh(g, m);
    mesh.frustumCulled = false;
    pickScene.add(mesh);
    return mesh;
  });
  const clear = new T.Color();
  let pickDraws = 0;
  return {
    id: 'water/river-transport',
    ...api,
    get auxiliary() {
      return +p.view === 3 ? [] : [layers[0]];
    },
    update(t, c) {
      time = t;
      v.clock.value = t;
      v.strength.value = +p.waves;
      v.view.value = +p.view;
      v.matchBed.value = !!p.sync;
      common.drop.value = +p.height;
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, light);
      layers.forEach((o) => (o.material.wireframe = c.showWireframe));
      layers[1].visible = +p.view !== 3;
    },
    prepareFrame(r) {
      enabled = r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float');
      if (!enabled) return;
      if (!key && r.extensions.has('EXT_color_buffer_float')) {
        // All state reads use texelFetch, including manual bilinear backtracing.
        a.texture.type = b.texture.type = T.FloatType;
      }
      const target = r.getRenderTarget();
      const next = [p.dry, p.height].join('/');
      steps = 0;
      function pass(i: number) {
        u.axis.value = i;
        calc.material.name = ['Initialize', 'Pressure', 'Advect', 'Transport'][i + 1];
        calc.draw(r, b);
        [a, b] = [b, a];
        common.state.value = a.texture;
        steps++;
      }
      u.flow.value.set(+p.source, +p.drag, +p.limit, +p.dry);
      if (key !== next) {
        pass(-1);
        key = next;
        acc = 0;
      }
      acc = Math.min(0.05, acc + Math.max(0, time - last));
      last = time;
      pickDraws = 0;
      if (hit && acc >= 1 / 60) {
        pickLayers[1].visible = layers[1].visible;
        pickDraws = 1 + Number(layers[1].visible);
        const alpha = r.getClearAlpha();
        r.getClearColor(clear);
        r.setRenderTarget(pick);
        r.setClearColor(0, 0);
        r.clear();
        r.setClearColor(clear, alpha);
        r.render(pickScene, lens);
      }
      u.pouring.value = hit || pointer.active;
      while (acc >= 1 / 60) {
        pass(0);
        pass(1);
        pass(2);
        acc -= 1 / 60;
        hit = false;
      }
      r.setRenderTarget(target);
    },
    renderViewport(r, cam, vp) {
      pointer.bind(r.domElement, cam, vp);
      if (enabled) r.render(scene, cam);
    },
    getStats: () => ({
      ...stats(
        steps + 1 + Number(pickDraws > 0),
        steps + pickDraws + (+p.view === 3 ? 1 : 2),
        2 * steps + 2 * n * n * (pickDraws + (+p.view === 3 ? 1 : 2)),
        3,
        (steps * n * n * (a.texture.type === T.FloatType ? 32 : 16)) / 1048576,
      ),
      diagnostic: {
        title: enabled
          ? n + '² · ' + (a.texture.type === T.FloatType ? 'FP32' : 'FP16') + ' · ' + steps + ' passes'
          : 'Float RT unavailable',
        hint: '左键拖动注水 / Left-drag to pour',
      },
    }),
    dispose() {
      pick.dispose();
      pickLayers.forEach((o) => o.material.dispose());
      g.dispose();
      layers.forEach((o) => o.material.dispose());
      a.dispose();
      b.dispose();
      map.dispose();
      normals.dispose();
      calc.dispose();
      pointer.dispose();
    },
  };
}
