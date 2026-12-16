import * as T from 'three';
import { settings, menu, toggle, slider, stats } from '@shared/harness/lab-controls';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import type { TechniqueRuntime } from '@shared/types/technique';
import vertexShader from './core/nylon.vert.glsl?raw';
import fragmentShader from './core/nylon.frag.glsl?raw';
import { createNprEnvironment } from '@shared/scenes/npr-stage';
import { createCelMaterialFactory } from '../cel-toon-ramp/demo';
export function createRuntime(): TechniqueRuntime {
  const { api, p } = settings([
    slider('warp', '各向异性 / Anisotropy', 0.82),
    slider('angle', '纤维角度 / Fiber °', 19, -90, 90, 1),
    slider('stretch', '透色 / Transmission', 0.73),
    slider('shine', '高光 / Sheen', 1.16, 0, 2),
    slider('freq', '织纹频率 / Threads', 125, 20, 500, 1),
    toggle('filterWeave', '导数过滤 / Filter'),
    menu('mode', '显示 / View', [
      '合成 / Composite',
      '高光 / Lobe',
      '透色 / Transmission',
      '网纹 / Weave',
      '过滤权重 / LOD',
    ]),
  ]);
  const light = new T.Vector3(),
    scene = new T.Scene(),
    env = createNprEnvironment({ createMaterial: createCelMaterialFactory(light) });
  scene.add(env.scene);
  const geo = new T.PlaneGeometry(1, 1, 180, 52),
    a = geo.attributes.position;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i),
      y = a.getY(i),
      w = x * 21 + y * 1.1 + Math.cos(x * 12) * 0.5;
    a.setXYZ(
      i,
      x * (3.75 - y * 0.95),
      1.62 + y * 2.84 - 0.32 * Math.cos(x * 4.8) + 0.065 * Math.sin(w),
      0.3 + Math.sin(w) * (0.28 - 0.18 * y) + Math.cos(x * 4) * 0.44,
    );
  }
  geo.computeVertexNormals();
  const uniforms: Record<string, T.IUniform> = { light: { value: light } };
  for (const key of Object.keys(p)) uniforms[key] = { value: p[key] };
  const m = createRawGLSL3Material({ uniforms, vertexShader, fragmentShader, side: T.DoubleSide });
  const mesh = new T.Mesh(geo, m);
  scene.add(mesh);
  return {
    id: 'npr/nylon-weave',
    ...api,
    auxiliary: [env.scene],
    prepareFrame() {},
    update(t, c) {
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, light);
      mesh.rotation.y = 0.19 * Math.sin(t * 0.6);
      m.wireframe = c.showWireframe;
      for (const key of Object.keys(p))
        uniforms[key].value = key === 'angle' ? (+p.angle * Math.PI) / 180 : key === 'mode' ? +p.mode : p[key];
    },
    renderViewport(r, cam) {
      env.updateSky(cam, light);
      for (const { mesh } of env.courtyard.props)
        (mesh.material as T.RawShaderMaterial).uniforms.uCameraPos.value.copy(cam.position);
      r.render(scene, cam);
    },
    getStats: () => stats(1, 1, geo.index!.count / 3),
    dispose() {
      env.dispose();
      geo.dispose();
      m.dispose();
    },
  };
}
