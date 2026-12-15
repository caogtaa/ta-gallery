import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import { createWaterCoveScene, WATER_BASIN_SIZE } from '@shared/scenes/water-cove';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import vertSrc from './core/mobile-water.vert.glsl?raw';
import fragSrc from './core/mobile-water.frag.glsl?raw';

export function createMobileFresnelWaterRuntime(): TechniqueRuntime {
  const rig = createWaterCoveScene();

  const params: Record<string, number | boolean | string> = {
    flowMode: 'dual-scroll',
    normalScale: 0.72,
    flowSpeed: 0.85,
    waveAmp: 0.08,
  };

  const waterGeo = new THREE.PlaneGeometry(WATER_BASIN_SIZE, WATER_BASIN_SIZE, 64, 64);
  waterGeo.rotateX(-Math.PI * 0.5);

  const waterMat = createRawGLSL3Material({
    vertexShader: vertSrc,
    fragmentShader: fragSrc,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    uniforms: {
      uNormalMap: { value: rig.waveNormalTex },
      uFoamMap: { value: rig.foamCausticsTex },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(-0.45, 0.47, -0.76).normalize() },
      uTime: { value: 0 },
      uWaveAmp: { value: 0.08 },
      uNormalScale: { value: 0.72 },
      uFlowSpeed: { value: 0.85 },
      uFlowMode: { value: 0 },
    },
  });

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.renderOrder = 10;
  rig.waterLayer.add(waterMesh);
  rig.wireframeTargets.push(waterMat);

  return {
    id: 'water/mobile-fresnel-water',
    auxiliary: [rig.opaqueGroup],

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'flowMode',
          label: '法线流场模式',
          type: 'select',
          options: [
            { label: '双层交叉卷动法线 (2-Tap)', value: 'dual-scroll' },
            { label: 'Valve 双相位流向图 (2-Tap)', value: 'valve-flow' },
            { label: 'Tiled Directional Flow (4-Tap 无脉动)', value: 'tiled-flow' },
          ],
          defaultValue: 'dual-scroll',
        },
        { key: 'normalScale', label: '波纹法线强度', type: 'number', min: 0.15, max: 1.4, step: 0.05, defaultValue: 0.72 },
        { key: 'flowSpeed', label: '水流卷动速度', type: 'number', min: 0.1, max: 2.0, step: 0.05, defaultValue: 0.85 },
        { key: 'waveAmp', label: '顶点微起伏振幅', type: 'number', min: 0.0, max: 0.25, step: 0.01, defaultValue: 0.08 },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const sunDir = rig.syncFrame(elapsedSeconds, constraints);
      waterMat.uniforms.uSunDir.value.copy(sunDir);
      waterMat.uniforms.uTime.value = elapsedSeconds;
      const modeIdx = params.flowMode === 'tiled-flow' ? 2 : params.flowMode === 'valve-flow' ? 1 : 0;
      waterMat.uniforms.uFlowMode.value = modeIdx;
      waterMat.uniforms.uNormalScale.value = Number(params.normalScale);
      waterMat.uniforms.uFlowSpeed.value = Number(params.flowSpeed);
      waterMat.uniforms.uWaveAmp.value = Number(params.waveAmp);
    },

    prepareFrame() {
      // Zero offscreen passes! Pure single-pass forward mobile water.
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, _vp: ViewportRect) {
      waterMat.uniforms.uCameraPos.value.copy(camera.position);
      rig.waterLayer.visible = true;
      renderer.render(rig.fullScene, camera);
    },

    getStats(): RuntimeStats {
      const modeNote =
        params.flowMode === 'tiled-flow'
          ? '零 RT 前向水体 · Tiled Directional Flow (2×2 错位刚体旋转，无脉动)'
          : params.flowMode === 'valve-flow'
            ? '零 RT 前向水体 · Valve 双相位流向图绕柱平流'
            : '零 RT 前向水体 · 双层交叉法线 + 菲涅尔';
      return {
        passes: 1,
        drawCalls: 19,
        triangles: 29500,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: modeNote,
      };
    },

    dispose() {
      waterGeo.dispose();
      waterMat.dispose();
      rig.dispose();
    },
  };
}
