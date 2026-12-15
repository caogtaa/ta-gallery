import * as THREE from 'three';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import { createTreeTrunk } from '@shared/scenes/foliage-meadow';
import type { RuntimeStats, TechniqueControlDef, TechniqueRuntime } from '@shared/types/technique';
import { createTreeStage } from '../tree-stage';
import { buildLeaves } from './leaves';
import vertexShader from './core/leaf.vert.glsl?raw';
import fragmentShader from './core/leaf.frag.glsl?raw';

const views = ['最终着色', '几何法线', '传递后法线', '暖色透光', '叶片重叠热力图'];
const controls: TechniqueControlDef[] = [
  {
    key: 'view',
    label: '调试视图',
    type: 'select',
    options: views.map((label, value) => ({ label, value })),
    defaultValue: 0,
  },
  { key: 'transfer', label: '叶簇法线传递', type: 'number', min: 0, max: 1, step: 0.01, defaultValue: 0.92 },
  { key: 'warmth', label: '背光暖色强度', type: 'number', min: 0, max: 3, step: 0.05, defaultValue: 1.5 },
  {
    key: 'softness',
    label: '色阶过渡宽度',
    type: 'number',
    min: 0.01,
    max: 0.32,
    step: 0.01,
    defaultValue: 0.16,
  },
  { key: 'wind', label: '枝叶风动', type: 'number', min: 0, max: 1.5, step: 0.05, defaultValue: 0.65 },
  { key: 'density', label: '叶片密度 · %', type: 'number', min: 5, max: 100, step: 5, defaultValue: 90 },
  { key: 'lod', label: '远景逐步减少小叶', type: 'boolean', defaultValue: true },
  { key: 'prepass', label: '叶片深度预绘 · Equal', type: 'boolean', defaultValue: true },
];
const depthFragment = 'precision highp float; out vec4 outColor; void main(){outColor=vec4(0.);}';
const heatFragment =
  'precision highp float; out vec4 outColor; void main(){outColor=vec4(.32,.095,.024,1.);}';

export function createSolidLeafTreeRuntime(): TechniqueRuntime {
  const params = Object.fromEntries(controls.map((c) => [c.key, c.defaultValue]));
  const stage = createTreeStage(createTreeTrunk());
  const crown = new THREE.Scene();
  const { geometry, primaryCount } = buildLeaves();
  const maxLeaves = geometry.instanceCount;
  const trianglesPerLeaf = geometry.index!.count / 3;
  let minDrawn = 0;
  let maxDrawn = 0;
  let leafDraws = 0;
  const trees = stage.trees.map(({ group, phase }) => {
    // All passes use the same geometry, uniform objects and invariant clip position.
    const uniforms = {
      uPhase: { value: phase },
      uTime: { value: 0 },
      uWind: { value: 0 },
      uLeafLod: { value: new THREE.Vector3(primaryCount, maxLeaves, 1) },
      uLight: { value: stage.lightDir },
      uView: { value: 0 },
      uTransfer: { value: 0 },
      uWarmth: { value: 0 },
      uSoftness: { value: 0 },
    };
    const material = (fragmentShader: string, options: THREE.ShaderMaterialParameters = {}) =>
      createRawGLSL3Material({ vertexShader, fragmentShader, uniforms, side: THREE.FrontSide, ...options });
    const lit = material(fragmentShader);
    const depth = material(depthFragment, {
      colorWrite: false,
      depthWrite: true,
      depthFunc: THREE.LessDepth,
    });
    const heat = material(heatFragment, {
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendEquation: THREE.AddEquation,
    });
    const mesh = new THREE.Mesh(geometry, lit);
    mesh.position.copy(group.position);
    mesh.quaternion.copy(group.quaternion);
    mesh.scale.copy(group.scale);
    const center = mesh.localToWorld(geometry.boundingSphere!.center.clone());
    // All crowns share a buffer. Select its prefix immediately before each
    // instanced draw, regardless of the renderer's pass or sorting order.
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      const limit = Math.round((maxLeaves * Number(params.density)) / 100);
      const extra = Math.max(0, limit - primaryCount);
      // Projected tree-local unit height in NDC, accounting for FOV and scale.
      const distance = Math.max(0.01, camera.position.distanceTo(center));
      const size = (mesh.scale.y * camera.projectionMatrix.elements[5]) / distance;
      const keep = params.lod ? THREE.MathUtils.smoothstep(size, 0.15, 0.25) : 1;
      // Stagger the transition over the shuffled small leaves. Keep drawing
      // each leaf until its entire hull has collapsed to its root.
      const span = Math.max(1, extra * 0.45);
      const end = primaryCount + keep * (extra + span);
      uniforms.uLeafLod.value.set(primaryCount, end, span);
      geometry.instanceCount = Math.min(limit, Math.ceil(end));
      minDrawn = Math.min(minDrawn, geometry.instanceCount);
      maxDrawn = Math.max(maxDrawn, geometry.instanceCount);
      leafDraws++;
    };
    crown.add(mesh);
    return { mesh, uniforms, lit, depth, heat };
  });
  const stats: RuntimeStats = {
    passes: 0,
    drawCalls: 0,
    triangles: 0,
    activeRtCount: 0,
    estimatedRtBandwidthMb: 0,
    shadowMapRes: null,
  };
  let time = 0;
  const previous = new THREE.Color();
  return {
    id: 'foliage/solid-leaf-tree',
    auxiliary: stage.auxiliary,
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) {
      params[key] = value;
    },
    update(t, c) {
      if (c.animate) time = t;
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, stage.lightDir);
      stage.update(time, +params.wind, c.showWireframe);
      for (const { uniforms, lit, depth, heat } of trees) {
        uniforms.uTime.value = time;
        uniforms.uWind.value = +params.wind;
        uniforms.uView.value = +params.view;
        uniforms.uTransfer.value = +params.transfer;
        uniforms.uWarmth.value = +params.warmth;
        uniforms.uSoftness.value = +params.softness;
        lit.wireframe = depth.wireframe = heat.wireframe = c.showWireframe;
        lit.depthWrite = !params.prepass;
        lit.depthFunc = params.prepass ? THREE.EqualDepth : THREE.LessDepth;
        heat.depthTest = !!params.prepass;
        heat.depthFunc = THREE.EqualDepth;
      }
    },
    prepareFrame() {},
    renderViewport(renderer, camera, vp) {
      const heat = +params.view === 4;
      const pre = !!params.prepass;
      const render = renderer.info.render;
      stats.drawCalls = stats.triangles = 0;
      const draw = (scene: THREE.Scene) => {
        const calls = renderer.info.autoReset ? 0 : render.calls;
        const tris = renderer.info.autoReset ? 0 : render.triangles;
        renderer.render(scene, camera);
        stats.drawCalls += render.calls - calls;
        stats.triangles += render.triangles - tris;
      };
      renderer.setRenderTarget(null);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.setScissorTest(true);
      if (heat) {
        renderer.getClearColor(previous);
        const alpha = renderer.getClearAlpha();
        renderer.setClearColor(0x090d17, 1);
        renderer.clear(true, true, false);
        renderer.setClearColor(previous, alpha);
      } else {
        renderer.clear(true, true, false);
        stage.updateCamera(camera);
        draw(stage.scene);
      }
      minDrawn = maxLeaves;
      maxDrawn = leafDraws = 0;
      if (pre) {
        for (const tree of trees) tree.mesh.material = tree.depth;
        draw(crown);
      }
      for (const tree of trees) tree.mesh.material = heat ? tree.heat : tree.lit;
      draw(crown);
      stats.passes = 1 + Number(pre);
      const count = minDrawn < maxDrawn ? `${minDrawn}–${maxDrawn}` : String(maxDrawn);
      stats.note =
        `${count} 片 / 树 · ${trianglesPerLeaf} 三角形 / 叶 · GPU 实例绘制 ${leafDraws} 次 · ` +
        (pre ? '深度预绘 + Equal' : '单遍');
      stats.diagnostic = heat
        ? {
            title: pre ? '深度筛选后 · 可见层' : '深度筛选前 · 全部重叠层',
            hint: '仅统计叶片正面。暗红约 1 层，橙色约 6 层，黄色约 10 层。切换深度预绘比较覆盖量，颜色不代表 GPU 耗时。',
          }
        : +params.view === 3
          ? { title: '暖色透光', hint: '把主光移到树后，再绕树转动，观察透光随视线与光向变化。' }
          : undefined;
    },
    getStats: () => ({ ...stats }),
    dispose() {
      for (const { lit, depth, heat } of trees) {
        lit.dispose();
        depth.dispose();
        heat.dispose();
      }
      geometry.dispose();
      stage.dispose();
    },
  };
}
