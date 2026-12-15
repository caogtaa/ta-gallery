import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime } from '@shared/types/technique';
import { buildSkyVistaScene } from '@shared/scenes/sky-vista';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import skyVertSrc from './core/sky-quad.vert.glsl?raw';
import skyFragSrc from './core/gradient-sky.frag.glsl?raw';
import terrainVertSrc from './core/vista-terrain.vert.glsl?raw';
import terrainFragSrc from './core/vista-terrain.frag.glsl?raw';

export function createProceduralGradientSkyRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  const params: Record<string, number | boolean | string> = {
    horizonGlow: 0.95,
    sunDiskSize: 0.45,
    nightStars: 1.0,
    cloudBandHint: false,
  };

  const sunDir = new THREE.Vector3(0.3, 0.2, -0.9).normalize();
  const invViewProj = new THREE.Matrix4();
  const viewProj = new THREE.Matrix4();

  const terrainMat = createRawGLSL3Material({
    vertexShader: terrainVertSrc,
    fragmentShader: terrainFragSrc,
    uniforms: {
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      uTime: { value: 0 },
      uIsLake: { value: 0 },
    },
  });

  const lakeMat = createRawGLSL3Material({
    vertexShader: terrainVertSrc,
    fragmentShader: terrainFragSrc,
    uniforms: {
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      uTime: { value: 0 },
      uIsLake: { value: 1 },
    },
  });

  const vista = buildSkyVistaScene(terrainMat, lakeMat);
  scene.add(vista.group);

  // Infinite-depth fullscreen sky quad (rendered after terrain/lake with hardware Early-Z skip!)
  const skyGeo = new THREE.PlaneGeometry(2, 2);
  const skyMat = createRawGLSL3Material({
    vertexShader: skyVertSrc,
    fragmentShader: skyFragSrc,
    uniforms: {
      uInvViewProj: { value: new THREE.Matrix4() },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      uHorizonGlow: { value: 0.95 },
      uSunDiskSize: { value: 0.45 },
      uNightStars: { value: 1.0 },
      uTime: { value: 0 },
      uCloudBandHint: { value: 0 },
    },
    depthTest: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = 10;
  scene.add(skyMesh);

  return {
    id: 'sky-clouds/procedural-gradient-sky',
    auxiliary: [vista.group],

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'horizonGlow', label: '地平线暖辉强度', type: 'number', min: 0.1, max: 1.8, step: 0.05, defaultValue: 0.95 },
        { key: 'sunDiskSize', label: '太阳圆盘尺寸', type: 'number', min: 0.1, max: 1.0, step: 0.05, defaultValue: 0.45 },
        { key: 'nightStars', label: '夜空繁星亮度 (低仰角生效)', type: 'number', min: 0.0, max: 1.8, step: 0.1, defaultValue: 1.0 },
        { key: 'cloudBandHint', label: '开启地平线风格化云带', type: 'boolean', defaultValue: false },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const nextSun = vista.update(constraints);
      sunDir.copy(nextSun);

      terrainMat.uniforms.uSunDir.value.copy(sunDir);
      terrainMat.uniforms.uTime.value = elapsedSeconds;
      lakeMat.uniforms.uSunDir.value.copy(sunDir);
      lakeMat.uniforms.uTime.value = elapsedSeconds;

      skyMat.uniforms.uSunDir.value.copy(sunDir);
      skyMat.uniforms.uHorizonGlow.value = Number(params.horizonGlow);
      skyMat.uniforms.uSunDiskSize.value = Number(params.sunDiskSize);
      skyMat.uniforms.uNightStars.value = Number(params.nightStars);
      skyMat.uniforms.uTime.value = elapsedSeconds;
      skyMat.uniforms.uCloudBandHint.value = params.cloudBandHint ? 1 : 0;
    },

    prepareFrame() {
      // Zero offscreen passes required
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
      terrainMat.uniforms.uCameraPos.value.copy(camera.position);
      lakeMat.uniforms.uCameraPos.value.copy(camera.position);
      skyMat.uniforms.uCameraPos.value.copy(camera.position);

      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(viewProj).invert();
      skyMat.uniforms.uInvViewProj.value.copy(invViewProj);

      renderer.render(scene, camera);
    },

    getStats(): RuntimeStats {
      return {
        passes: 1,
        drawCalls: 4,
        triangles: 28600,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: '0 额外 Pass · 0 纹理采样 · Early-Z 后绘天空（全天候移动端 60fps 极速基线）',
      };
    },

    dispose() {
      skyGeo.dispose();
      skyMat.dispose();
      terrainMat.dispose();
      lakeMat.dispose();
      vista.dispose();
    },
  };
}
