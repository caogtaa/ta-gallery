import * as THREE from 'three';
import { type ValleyLayout, createFogValley, getValleyWhiteTexture, VALLEY_COLORS } from '@shared/scenes/fog-valley';
import { createProceduralSkyBackdrop } from '@shared/scenes/fog-sky';
import { computeLightDirection, countGeometryTriangles, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import fogVertRaw from './core/distance-fog.vert.glsl?raw';
import fogFragRaw from './core/distance-fog.frag.glsl?raw';

export function createDistanceExpFogRuntime(layout: ValleyLayout = 'grove'): TechniqueRuntime {
  const scene = new THREE.Scene();
  const sky = createProceduralSkyBackdrop(false);
  scene.add(sky.mesh);

  const lightDir = new THREE.Vector3(-0.3, 0.38, -0.87).normalize();
  const materials: THREE.RawShaderMaterial[] = [];

  const params: Record<string, number | boolean | string> = {
    fogMode: '2',
    fogDensity: 0.019,
    fogStart: 8.0,
    fogEnd: 58.0,
    sunInscatter: 0.45,
  };

  const vertSrc = stripGlslVersion(fogVertRaw);
  const fragSrc = stripGlslVersion(fogFragRaw);

  const valley = createFogValley(({ color, isTerrain, map }) => {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vertSrc,
      fragmentShader: fragSrc,
      uniforms: {
        uUseVertexColor: { value: isTerrain ? 1.0 : 0.0 },
        uCameraPos: { value: new THREE.Vector3() },
        uLightDir: { value: lightDir.clone() },
        uFogMode: { value: 2 },
        uFogDensity: { value: 0.019 },
        uFogStart: { value: 8.0 },
        uFogEnd: { value: 58.0 },
        uFogColor: { value: VALLEY_COLORS.fogColor.clone() },
        uSunScatterColor: { value: VALLEY_COLORS.sunScatterColor.clone() },
        uSunInscatter: { value: 0.45 },
        uAlbedo: { value: color.clone() },
        uMap: { value: map ?? getValleyWhiteTexture() },
        uUseMap: { value: map ? 1.0 : 0.0 },
        uSunLightColor: { value: VALLEY_COLORS.sunLightColor.clone() },
        uSkyZenith: { value: VALLEY_COLORS.skyZenith.clone() },
        uSkyHorizon: { value: VALLEY_COLORS.skyHorizon.clone() },
      },
    });
    materials.push(mat);
    return mat;
  }, layout);
  scene.add(valley.root);

  const controls: TechniqueControlDef[] = [
    {
      key: 'fogMode',
      label: '衰减曲线模式',
      type: 'select',
      options: [
        { label: 'Linear (线性起止)', value: '0' },
        { label: 'Exp (指数)', value: '1' },
        { label: 'Exp2 (指数平方·推荐)', value: '2' },
      ],
      defaultValue: '2',
    },
    { key: 'fogDensity', label: '雾密度 (Exp/Exp2)', type: 'number', min: 0.005, max: 0.07, step: 0.002, defaultValue: 0.019 },
    { key: 'fogStart', label: '线性起始距离 (m)', type: 'number', min: 0.0, max: 30.0, step: 1.0, defaultValue: 8.0 },
    { key: 'fogEnd', label: '线性最浓距离 (m)', type: 'number', min: 20.0, max: 110.0, step: 2.0, defaultValue: 58.0 },
    { key: 'sunInscatter', label: '太阳方向散射着色', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.45 },
  ];

  return {
    id: 'fog/distance-exp-fog',
    auxiliary: [sky.mesh],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      valley.updateAnimation(elapsed, constraints.animate);

      const mode = constraints.hideFog ? 1 : parseInt(String(params.fogMode), 10);
      const density = constraints.hideFog ? 0 : Number(params.fogDensity);
      const start = Number(params.fogStart);
      const end = Number(params.fogEnd);
      const sunInscatter = Number(params.sunInscatter);

      for (const m of materials) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.uniforms.uFogMode.value = mode;
        m.uniforms.uFogDensity.value = density;
        m.uniforms.uFogStart.value = start;
        m.uniforms.uFogEnd.value = end;
        m.uniforms.uSunInscatter.value = sunInscatter;
        m.wireframe = constraints.showWireframe;
      }
    },
    prepareFrame: () => {
      // Zero offscreen passes
    },
    renderViewport: (renderer, camera, _viewport: ViewportRect, _constraints: GlobalConstraints) => {
      sky.update(camera, lightDir);
      for (const m of materials) {
        m.uniforms.uCameraPos.value.copy(camera.position);
      }
      renderer.render(scene, camera);
    },
    getStats: (): RuntimeStats => ({
      passes: 1,
      drawCalls: valley.meshes.length + 1,
      triangles: countGeometryTriangles(scene),
      activeRtCount: 0,
      estimatedRtBandwidthMb: 0,
      shadowMapRes: null,
      note: '观察远处山顶与峡谷底：距离雾无海拔分层，山峰和低谷同距等浓',
    }),
    dispose: () => {
      valley.dispose();
      sky.dispose();
    },
  };
}
