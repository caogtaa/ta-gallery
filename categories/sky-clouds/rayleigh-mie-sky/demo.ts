import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime } from '@shared/types/technique';
import { buildSkyVistaScene } from '@shared/scenes/sky-vista';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import skyVertSrc from './core/sky-quad.vert.glsl?raw';
import skyFragSrc from './core/rayleigh-mie.frag.glsl?raw';
import terrainVertSrc from './core/vista-terrain.vert.glsl?raw';
import terrainFragSrc from './core/vista-terrain.frag.glsl?raw';

export function createRayleighMieSkyRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  const params: Record<string, number | boolean | string> = {
    rayleighScale: 1.0,
    mieScale: 1.0,
    mieG: 0.82,
    ozoneEnabled: true,
    viewSteps: 10,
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
      uRayleighScale: { value: 1.0 },
      uMieScale: { value: 1.0 },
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
      uRayleighScale: { value: 1.0 },
      uMieScale: { value: 1.0 },
      uTime: { value: 0 },
      uIsLake: { value: 1 },
    },
  });

  const vista = buildSkyVistaScene(terrainMat, lakeMat);
  scene.add(vista.group);

  const skyGeo = new THREE.PlaneGeometry(2, 2);
  const skyMat = createRawGLSL3Material({
    vertexShader: skyVertSrc,
    fragmentShader: skyFragSrc,
    uniforms: {
      uInvViewProj: { value: new THREE.Matrix4() },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      uRayleighScale: { value: 1.0 },
      uMieScale: { value: 1.0 },
      uMieG: { value: 0.82 },
      uOzoneEnabled: { value: 1 },
      uViewSteps: { value: 10 },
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
    id: 'sky-clouds/rayleigh-mie-sky',
    auxiliary: [vista.group],

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'rayleighScale', label: 'Rayleigh 分子散射倍率', type: 'number', min: 0.3, max: 2.2, step: 0.05, defaultValue: 1.0 },
        { key: 'mieScale', label: 'Mie 气溶胶雾霾倍率', type: 'number', min: 0.2, max: 3.0, step: 0.1, defaultValue: 1.0 },
        { key: 'mieG', label: 'Mie 前向散射各向异性 (g)', type: 'number', min: 0.45, max: 0.94, step: 0.02, defaultValue: 0.82 },
        { key: 'ozoneEnabled', label: '启用平流层臭氧吸收带 (蓝调暮光)', type: 'boolean', defaultValue: true },
        { key: 'viewSteps', label: '视线积分步数', type: 'number', min: 6, max: 16, step: 2, defaultValue: 10 },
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

      const rScale = Number(params.rayleighScale);
      const mScale = Number(params.mieScale);
      terrainMat.uniforms.uSunDir.value.copy(sunDir);
      terrainMat.uniforms.uRayleighScale.value = rScale;
      terrainMat.uniforms.uMieScale.value = mScale;
      terrainMat.uniforms.uTime.value = elapsedSeconds;

      lakeMat.uniforms.uSunDir.value.copy(sunDir);
      lakeMat.uniforms.uRayleighScale.value = rScale;
      lakeMat.uniforms.uMieScale.value = mScale;
      lakeMat.uniforms.uTime.value = elapsedSeconds;

      skyMat.uniforms.uSunDir.value.copy(sunDir);
      skyMat.uniforms.uRayleighScale.value = rScale;
      skyMat.uniforms.uMieScale.value = mScale;
      skyMat.uniforms.uMieG.value = Number(params.mieG);
      skyMat.uniforms.uOzoneEnabled.value = params.ozoneEnabled ? 1 : 0;
      skyMat.uniforms.uViewSteps.value = Number(params.viewSteps);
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
        note: `单 Pass 物理积分 (${params.viewSteps}×4 步) · 零 RT 带宽但每像素 ALU 较高（可与 Hillaire LUT 卷帘对比地平线多散射）`,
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
