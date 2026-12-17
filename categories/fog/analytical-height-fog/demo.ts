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
import fogVertRaw from './core/height-fog.vert.glsl?raw';
import fogFragRaw from './core/height-fog.frag.glsl?raw';

export function createAnalyticalHeightFogRuntime(layout: ValleyLayout = 'grove'): TechniqueRuntime {
  const scene = new THREE.Scene();
  const sky = createProceduralSkyBackdrop(false);
  scene.add(sky.mesh);

  const lightDir = new THREE.Vector3(-0.3, 0.38, -0.87).normalize();
  const materials: THREE.RawShaderMaterial[] = [];

  const params: Record<string, number | boolean | string> = {
    fogDensity: 0.02,
    baseHeight: -1.5,
    heightFalloff: 0.32,
    maxOpacity: 0.94,
    sunInscatter: 0.68,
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
        uFogDensity: { value: 0.02 },
        uFogBaseHeight: { value: -1.5 },
        uHeightFalloff: { value: 0.32 },
        uMaxOpacity: { value: 0.94 },
        uFogColor: { value: VALLEY_COLORS.fogColor.clone() },
        uSunScatterColor: { value: VALLEY_COLORS.sunScatterColor.clone() },
        uSunInscatter: { value: 0.68 },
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
    { key: 'fogDensity', label: '基准面雾密度', type: 'number', min: 0.01, max: 0.18, step: 0.005, defaultValue: 0.02 },
    { key: 'baseHeight', label: '雾层基准海拔 (m)', type: 'number', min: -5.0, max: 8.0, step: 0.25, defaultValue: -1.5 },
    { key: 'heightFalloff', label: '高度衰减斜率', type: 'number', min: 0.05, max: 0.9, step: 0.02, defaultValue: 0.32 },
    { key: 'maxOpacity', label: '最大雾遮蔽上限', type: 'number', min: 0.4, max: 1.0, step: 0.02, defaultValue: 0.94 },
    { key: 'sunInscatter', label: '太阳前向散射辉光', type: 'number', min: 0.0, max: 1.2, step: 0.05, defaultValue: 0.68 },
  ];

  return {
    id: 'fog/analytical-height-fog',
    auxiliary: [sky.mesh],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      valley.updateAnimation(elapsed, constraints.animate);

      const density = constraints.hideFog ? 0 : Number(params.fogDensity);
      const baseHeight = Number(params.baseHeight);
      const heightFalloff = Number(params.heightFalloff);
      const maxOpacity = Number(params.maxOpacity);
      const sunInscatter = Number(params.sunInscatter);

      for (const m of materials) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.uniforms.uFogDensity.value = density;
        m.uniforms.uFogBaseHeight.value = baseHeight;
        m.uniforms.uHeightFalloff.value = heightFalloff;
        m.uniforms.uMaxOpacity.value = maxOpacity;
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
      note: '峡谷低洼积雾、远山峰顶清晰；但太阳光晕会穿透实心拱门（无体积遮挡）',
    }),
    dispose: () => {
      valley.dispose();
      sky.dispose();
    },
  };
}
