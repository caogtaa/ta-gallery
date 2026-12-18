import { impact } from './core/spring';
import * as T from 'three';
import type { TechniqueRuntime } from '@shared/types/technique';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import { menu, slider, toggle, settings, stats } from '@shared/harness/lab-controls';
import { brushTexture } from '@categories/npr/ink-wash/landscape';
import { garden } from './core/garden';
import { plants, shoreGrass } from './core/plants';
import { meadowField } from '@categories/foliage/ghibli-grass/meadow';
import ground from './core/ground.glsl?raw';
import { cliffs, junk } from './core/strait';
import vertex from './core/paint.vert.glsl?raw';
import fragment from './core/paint.frag.glsl?raw';
import screen from './core/resolve.vert.glsl?raw';
import resolve from './core/resolve.frag.glsl?raw';

export function createRuntime(): TechniqueRuntime {
  const { api, p } = settings([
    menu('view', '分层观察 / View', [
      '彩墨 / Final',
      '墨底 / Ink',
      '设色 / Pigment',
      '皴染场 / Wash field',
      '勾线 / Contour',
    ]),
    slider('color', '设色浓度 / Pigment', 0.92),
    slider('wet', '破色与漫边 / Wet edges', 0.85, 0, 2),
    slider('fade', '远山留白 / Mist', 1, 0, 1.6),
    slider('width', '勾线宽度 / Line px', 0.78, 0, 3, 0.05),
    slider('paper', '纸纹 / Paper', 0.86, 0, 2),
    toggle('trees', '竹梅与水生植物 / Planting'),
    toggle('grass', '水岸模型草 / Shore grass'),
    toggle('pickup', '地面吸色 / Ground tint'),
    toggle('reflection', '水面倒影 / Reflection'),
    slider('wind', '微风 / Breeze', 0.8, 0, 1.4),
    slider('ripple', '水纹 / Ripples', 0.83, 0, 1.4),
  ]);
  const brush = brushTexture();
  const base = new T.WebGLRenderTarget(1, 1, { depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType) });
  const probe = new T.WebGLRenderTarget(1, 1);
  const field = meadowField();
  const u = {
    field: { value: field },
    impact: { value: new T.Vector2(...impact) },
    pickup: { value: true },
    light: { value: new T.Vector3() },
    eye: { value: new T.Vector3() },
    invVP: { value: new T.Matrix4() },
    brush: { value: brush },
    sceneColor: { value: base.texture },
    sceneDepth: { value: base.depthTexture },
    reflection: { value: probe.texture },
    px: { value: new T.Vector2() },
    clipRange: { value: new T.Vector2() },
    time: { value: 0 },
    windDir: { value: new T.Vector2(-0.45, 0.89).normalize() },
    breeze: { value: 0 },
    mirror: { value: 1 },
    mode: { value: 0 },
    wet: { value: 0 },
    pigmentLoad: { value: 0 },
    width: { value: 0 },
    fade: { value: 0 },
    paperAmount: { value: 0 },
    ripple: { value: 0 },
    reflectLake: { value: true },
    water: { value: true },
  };
  const material = createRawGLSL3Material({
    uniforms: u,
    vertexShader: vertex.replace('// FIELD', ground),
    fragmentShader: fragment.replace('// FIELD', ground),
    side: T.DoubleSide,
  });
  const scene = new T.Scene(),
    output = new T.Scene();
  const boat = new T.Mesh(junk(), material),
    rocks = new T.Mesh(cliffs(), material);
  const variant = (define: string) =>
    createRawGLSL3Material({
      uniforms: u,
      vertexShader: material.vertexShader,
      fragmentShader: material.fragmentShader,
      side: T.DoubleSide,
      defines: { [define]: 1 },
    });
  const gardenMaterial = variant('GARDEN'),
    grassMaterial = variant('GRASS');
  const court = new T.Mesh(garden(), gardenMaterial),
    trees = new T.Mesh(plants(), gardenMaterial),
    grass = new T.Mesh(shoreGrass(), grassMaterial);
  const layers = [boat, rocks, court, trees, grass];
  scene.add(...layers);
  const quad = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    createRawGLSL3Material({
      uniforms: u,
      vertexShader: screen,
      fragmentShader: resolve,
      depthTest: false,
      depthWrite: false,
    }),
  );
  quad.frustumCulled = false;
  output.add(quad);
  const clear = new T.Color();
  let core = false,
    scale = 0.5,
    metrics = stats();
  return {
    id: 'showcases/color-ink',
    ...api,
    auxiliary: [boat, rocks],
    setCoreOnly(v) {
      core = v;
    },
    update(time, c) {
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, u.light.value);
      if (c.animate) u.time.value = time;
      u.mode.value = +p.view;
      u.wet.value = +p.wet;
      u.pigmentLoad.value = +p.color;
      u.fade.value = +p.fade;
      u.paperAmount.value = +p.paper;
      u.breeze.value = +p.wind;
      u.ripple.value = +p.ripple;
      material.wireframe = gardenMaterial.wireframe = grassMaterial.wireframe = c.showWireframe;
      trees.visible = !!p.trees;
      grass.visible = !!p.grass;
      u.pickup.value = !!p.pickup;
      scale = c.qualityTier === 'low' ? 0.25 : c.qualityTier === 'high' ? 1 : 0.5;
      boat.position.set(0.21, 0.03 * Math.sin(1.2 * u.time.value), 14.14);
      boat.rotation.set(0.024 * Math.sin(u.time.value), -Math.PI / 2, 0.014 * Math.cos(u.time.value * 0.87));
    },
    prepareFrame() {},
    renderViewport(r, cam, v) {
      const ratio = r.getPixelRatio(),
        w = Math.max(1, Math.round(v.width * ratio)),
        h = Math.max(1, Math.round(v.height * ratio));
      u.eye.value.copy(cam.position);
      u.invVP.value.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse);
      u.clipRange.value.set(cam.near, cam.far);
      u.px.value.set(1 / w, 1 / h);
      u.width.value = +p.width * ratio;
      u.water.value = !core;
      const reflect = (u.reflectLake.value = !core && !!p.reflection && +p.view <= 1);
      base.setSize(w, h);
      r.getClearColor(clear);
      const alpha = r.getClearAlpha();
      const render = (rt: T.WebGLRenderTarget, sign: number) => {
        scene.scale.y = sign;
        u.mirror.value = sign;
        r.setRenderTarget(rt);
        r.clear();
        r.render(scene, cam);
      };
      try {
        r.setScissorTest(false);
        r.setClearColor(0xf7f2e4, 1);
        if (reflect) {
          probe.setSize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
          render(probe, -1);
        }
        render(base, 1);
      } finally {
        scene.scale.y = 1;
        r.setClearColor(clear, alpha);
        r.setRenderTarget(null);
        r.setViewport(v.x, v.y, v.width, v.height);
        r.setScissor(v.scissorX, v.scissorY, v.scissorWidth, v.scissorHeight);
        r.setScissorTest(true);
      }
      r.render(output, cam);
      const passes = 1 + Number(reflect);
      const visible = layers.filter((m) => m.visible);
      const tris = visible.reduce(
        (sum, m) =>
          sum +
          ((m.geometry.index?.count ?? m.geometry.attributes.position.count) *
            (m === grass ? grass.geometry.instanceCount : 1)) /
            3,
        0,
      );
      metrics = stats(
        passes + 1,
        passes * visible.length + 1,
        tris * passes + 2,
        passes,
        (w * h * 16 + (reflect ? probe.width * probe.height * 12 : 0)) / 1048576,
      );
    },
    getStats: () => metrics,
    dispose() {
      for (const res of [
        field,
        grass.geometry,
        court.geometry,
        trees.geometry,
        gardenMaterial,
        grassMaterial,
        boat.geometry,
        rocks.geometry,
        material,
        quad.geometry,
        quad.material,
        base,
        probe,
        brush,
      ])
        res.dispose();
    },
  };
}
