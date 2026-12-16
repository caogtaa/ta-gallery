import * as T from 'three';
import { meadowLab } from '../meadow-lab';
import { settings, slider, toggle, menu, stats } from '@shared/harness/lab-controls';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import type { TechniqueRuntime } from '@shared/types/technique';
import vertexShader from './core/moss.vert.glsl?raw';
import fragmentShader from './core/moss.frag.glsl?raw';
export function createRuntime(): TechniqueRuntime {
  const lab = meadowLab(),
    { api, p } = settings([
      menu('path', '路径 / Path', ['壳层 / Shell', '射线求交 / March']),
      slider('layers', '壳层 / Shells', 20, 2, 48, 1),
      slider('steps', '步数 / Steps', 20, 2, 48, 1),
      slider('length', '绒毛 / Length', 0.16, 0.015, 0.36),
      slider('freq', '密度 / Frequency', 102, 20, 190, 1),
      toggle('outer', '由外向内 / Outer first', true),
      toggle('heat', '命中层 / Hit layer', false),
    ]);
  const sphere = new T.SphereGeometry(1, 64, 40),
    scene = lab.scene;
  const g = new T.InstancedBufferGeometry();
  g.setIndex(sphere.index);
  g.setAttribute('position', sphere.attributes.position);
  const u = { light: { value: lab.light }, params: { value: new T.Vector4() }, debug: { value: false } };
  const mats = [0, 1].map((RAY) =>
    createRawGLSL3Material({ vertexShader, fragmentShader, uniforms: u, defines: { RAY } }),
  );
  const stones = [
    [0, 3.05, 2.25, 2.02],
    [-2.47, 2.02, 3.4, 1.22],
    [2.2, 1.62, 3.66, 0.93],
  ].map(([x, y, z, s]) => {
    const m = new T.Mesh(g, mats[0]);
    m.position.set(x, y, z);
    m.scale.setScalar(s);
    m.frustumCulled = false;
    scene.add(m);
    return m;
  });
  return {
    id: 'foliage/shell-moss',
    ...api,
    auxiliary: lab.auxiliary,
    prepareFrame() {},
    update(_, c) {
      g.instanceCount = +p.path ? 1 : +p.layers;
      u.params.value.set(+p.path ? +p.steps : +p.layers, +p.length, +p.freq, +p.outer);
      u.debug.value = !!p.heat;
      for (const mesh of stones) {
        mesh.material = mats[+p.path];
        mesh.material.wireframe = c.showWireframe;
      }
    },
    renderViewport(r, cam, _v, c) {
      lab.draw(r, cam, c);
    },
    getStats: () => stats(1, 3, g.instanceCount * sphere.index!.count),
    dispose() {
      lab.dispose();
      g.dispose();
      sphere.dispose();
      mats.forEach((m) => m.dispose());
    },
  };
}
