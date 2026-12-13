import * as THREE from 'three';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import type { RuntimeStats, TechniqueControlDef, TechniqueRuntime } from '@shared/types/technique';
import { height, hillside, grassGeometry, flowersGeometry, meadowField } from './meadow';
import vert from './core/meadow.vert.glsl?raw';
import frag from './core/meadow.frag.glsl?raw';
import skyFrag from './core/sky.frag.glsl?raw';

const controls: TechniqueControlDef[] = [
  { key: 'view', label: '调试视图', type: 'select', defaultValue: 0,
    options: ['最终画面', '草根取色', '流动风场', '草叶弯曲权重', 'LOD 密度分布'].map((label, value) => ({label, value})) },
  { key: 'lod', label: '草叶优化', type: 'select', defaultValue: 2,
    options: ['全量绘制', '仅视锥裁剪', '视锥裁剪 + 渐进 LOD'].map((label, value) => ({label, value})) },
  { key: 'reach', label: 'LOD 距离倍率', type: 'number', min: .5, max: 2, step: .05, defaultValue: 1 },
  { key: 'inherit', label: '继承地表颜色', type: 'number', min: 0, max: 1, step: .01, defaultValue: 1 },
  { key: 'scale', label: '色块频率', type: 'number', min: .25, max: 3, step: .05, defaultValue: 1 },
  { key: 'autumn', label: '秋色', type: 'number', min: 0, max: 1, step: .01, defaultValue: 0 },
  { key: 'wind', label: '风浪强度', type: 'number', min: 0, max: 1.5, step: .05, defaultValue: .78 },
  { key: 'height', label: '草叶高度', type: 'number', min: .3, max: 1.6, step: .05, defaultValue: 1 },
  { key: 'density', label: '草叶密度 · %', type: 'number', min: 0, max: 100, step: 5, defaultValue: 90 },
  { key: 'flowers', label: '黄色野花', type: 'boolean', defaultValue: true },
];

const budgets = {low: 44000, medium: 90000, high: 140000};

export function createGhibliGrassRuntime(): TechniqueRuntime {
  const params = Object.fromEntries(controls.map(c => [c.key, c.defaultValue]));
  const scene = new THREE.Scene();
  const hillCamera = new THREE.PerspectiveCamera();
  const focus = new THREE.Vector3();
  const orbitCenter = new THREE.Vector3(0, 2, -4.5);
  const field = meadowField();
  const lod = grassGeometry(budgets.high);
  const uniforms = {
    uLod: {value: lod.range}, uThinning: {value: lod.thinning},
    uBlades: {value: lod.attributes},
    uField: {value: field}, uTime: {value: 0}, uLight: {value: new THREE.Vector3()},
    uDebug: {value: 0}, uScale: {value: 1}, uInherit: {value: 1}, uAutumn: {value: 0},
    uWind: {value: 0}, uHeight: {value: 1},
  };
  const surface = <T extends THREE.BufferGeometry>(geometry: T, kind: string) => {
    const material = createRawGLSL3Material({
      uniforms, defines: {[kind]: 1}, vertexShader: vert, fragmentShader: frag, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  };
  const ground = surface(hillside(), 'GROUND');
  const grass = surface(lod.geometry, 'GRASS');
  let budget = 0;
  const flowers = surface(flowersGeometry(), 'FLOWERS');
  const sky = new THREE.Mesh(new THREE.SphereGeometry(110, 36, 24), createRawGLSL3Material({
    uniforms, side: THREE.BackSide, depthWrite: false,
    vertexShader: `precision highp float;
      in vec3 position;
      uniform mat4 viewMatrix, projectionMatrix;
      out vec3 vRay;
      void main(){
        vRay=position;
        gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;
      }`,
    fragmentShader: skyFrag,
  }));
  sky.renderOrder = 1;
  sky.frustumCulled = false;
  scene.add(sky);
  const stats: RuntimeStats = {
    passes: 1, drawCalls: 0, triangles: 0, activeRtCount: 0, estimatedRtBandwidthMb: 0, shadowMapRes: null,
  };
  return {
    id: 'foliage/ghibli-grass',
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) { params[key] = value; },
    update(time, c) {
      if (c.animate) uniforms.uTime.value = time;
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, uniforms.uLight.value);
      uniforms.uDebug.value = +params.view;
      uniforms.uScale.value = +params.scale;
      uniforms.uInherit.value = +params.inherit;
      uniforms.uAutumn.value = +params.autumn;
      uniforms.uWind.value = +params.wind;
      uniforms.uHeight.value = +params.height;
      budget = Math.round(budgets[c.qualityTier] * +params.density / 100);
      flowers.visible = !!params.flowers && +params.view === 0;
      ground.material.wireframe = grass.material.wireframe = flowers.material.wireframe = c.showWireframe;
    },
    prepareFrame() {},
    renderViewport(renderer, camera, vp) {
      renderer.setRenderTarget(null);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.setScissorTest(true);
      renderer.clear(true, true, false);
      const info = renderer.info.render;
      const calls = renderer.info.autoReset ? 0 : info.calls;
      const tris = renderer.info.autoReset ? 0 : info.triangles;
      // Orbiting behind the ridge can put the shared camera below this
      // particular slope. Lift only this viewport, preserving the focal point.
      const floor = height(camera.position.x, camera.position.z) + .38 + .68 * uniforms.uHeight.value;
      if (camera.position.y < floor) {
        camera.getWorldDirection(focus).multiplyScalar(camera.position.distanceTo(orbitCenter)).add(camera.position);
        hillCamera.copy(camera);
        hillCamera.position.y = floor;
        hillCamera.lookAt(focus);
        hillCamera.updateMatrixWorld();
        camera = hillCamera;
      }
      lod.update(camera, budget, +params.lod, +params.reach, uniforms.uHeight.value);
      const submitted = grass.geometry.instanceCount;
      grass.visible = submitted > 0;
      renderer.render(scene, camera);
      stats.drawCalls = info.calls - calls;
      stats.triangles = info.triangles - tris;
      stats.note = `草叶提交 ${submitted} / ${budget} 片 · ${3 * submitted} 三角形`;
      stats.diagnostic = +params.view === 4 ? {
        title: stats.note,
        hint: `索引列表 ${(submitted * Uint32Array.BYTES_PER_ELEMENT / 1024).toFixed(1)} KiB，累计更新 ${lod.indexUpdates} 次。绿为全密度，黄为渐进减密，红为远景保留层。`,
      } : undefined;
    },
    getStats: () => ({ ...stats }),
    dispose() {
      for (const m of [grass, ground, flowers, sky]) {
        m.geometry.dispose();
        m.material.dispose();
      }
      lod.attributes.dispose();
      field.dispose();
    },
  };
}
