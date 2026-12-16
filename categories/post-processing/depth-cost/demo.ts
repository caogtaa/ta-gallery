import * as T from 'three';
import { settings, slider, toggle, menu, stats } from '@shared/harness/lab-controls';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import type { TechniqueRuntime } from '@shared/types/technique';
import vertexShader from './core/gate.vert.glsl?raw';
import fragmentShader from './core/gate.frag.glsl?raw';

export function createRuntime(): TechniqueRuntime {
  const { p, api } = settings([
    menu(
      'mode',
      '深度路径 / Path',
      ['不透明 / Opaque', '镂空 / Cutout', '透明混合 / Blend', '禁用深度 / No depth'],
      1,
    ),
    menu('order', '顺序 / Order', ['由近至远 / Front first', '由远至近 / Back first']),
    toggle('pre', '不透明与镂空预绘 / Prepass', false),
    slider('count', '重叠层数 / Layers', 12, 1, 36, 1),
    slider('load', '运算迭代 / ALU loops', 8, 0, 48, 1),
    slider('hole', '镂空阈值 / Cutoff', 0.45, 0, 0.95),
    slider('alpha', '透明度 / Alpha', 0.25, 0.04, 1),
  ]);
  const scene = new T.Scene(),
    pre = new T.Scene(),
    g = new T.CircleGeometry(2.45, 96);
  const u = { time: { value: 0 }, loops: { value: 0 }, alpha: { value: 1 }, hole: { value: 0 } };
  const make = (depth: boolean, clip: boolean) => {
    const m = createRawGLSL3Material({
      vertexShader,
      fragmentShader,
      uniforms: u,
      defines: { CUT: Number(clip), PRE: Number(depth) },
      side: T.DoubleSide,
      colorWrite: !depth,
    });
    m.forceSinglePass = true;
    m.name = depth ? 'Depth only' : clip ? 'Cutout' : 'Surface';
    return m;
  };
  const mats = [make(false, false), make(false, true), make(true, false), make(true, true)];
  const stack = Array.from({ length: 36 }, (_, i) => {
    const color = new T.Mesh(g, mats[0]),
      z = new T.Mesh(g, mats[2]);
    for (const o of [color, z]) {
      o.name = 'Iris ' + (i + 1);
      o.position.set(0.08 * Math.sin(i), 1.6, 0.35 - i * 0.29);
      o.rotation.z = i * 0.31;
      o.scale.setScalar(1 + i * 0.026);
    }
    scene.add(color);
    pre.add(z);
    return { color, z };
  });
  let usePre = false;
  return {
    id: 'post-processing/depth-cost',
    ...api,
    prepareFrame() {},
    update(t, c) {
      u.time.value = t;
      u.loops.value = +p.load;
      u.hole.value = +p.hole;
      u.alpha.value = +p.mode === 2 ? +p.alpha : 1;
      usePre = !!p.pre && +p.mode < 2;
      const clip = Number(+p.mode === 1),
        m = mats[clip];
      m.transparent = +p.mode === 2;
      m.depthWrite = +p.mode < 2 && !usePre;
      m.depthTest = +p.mode !== 3;
      m.depthFunc = usePre ? T.EqualDepth : T.LessEqualDepth;
      for (const a of mats) a.wireframe = c.showWireframe;
      stack.forEach(({ color, z }, i) => {
        color.material = m;
        z.material = mats[2 + clip];
        color.visible = z.visible = i < +p.count;
      });
    },
    renderViewport(r, cam) {
      for (const { color, z } of stack)
        color.renderOrder = z.renderOrder =
          (+p.order ? -1 : 1) * color.position.distanceToSquared(cam.position);
      if (usePre) r.render(pre, cam);
      r.render(scene, cam);
    },
    getStats() {
      const n = 1 + Number(usePre);
      return {
        ...stats(n, n * +p.count, n * +p.count * 96),
        diagnostic: {
          title: usePre ? 'Depth → Equal' : +p.mode > 1 ? 'ZWrite Off' : 'ZWrite On',
          hint: '预绘只用于不透明与镂空 / Prepass for opaque and cutout only',
        },
      };
    },
    dispose() {
      g.dispose();
      mats.forEach((m) => m.dispose());
    },
  };
}
