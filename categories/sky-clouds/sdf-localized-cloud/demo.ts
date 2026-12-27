import * as THREE from 'three';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { stats } from '@shared/harness/lab-controls';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import { createCloudVolumeNoise3D } from './core/noise3d';
import fullVertSrc from './core/fullscreen.vert.glsl?raw';
import cloudVolFragSrc from './core/cloud-volume.frag.glsl?raw';
import compositeFragSrc from './core/composite.frag.glsl?raw';

const ID = 'sky-clouds/sdf-localized-cloud';

export function createSdfLocalizedCloudRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    flightMode: 'fly',
    backdrop: '0',
    cloudDensity: 1.05,
    erosion: 0.86,
    silverLining: 1.25,
    multiScatter: 1.0,
    sunAzimuthDeg: 6.0,
    sunElevDeg: 18.0,
  };

  const noise3D = createCloudVolumeNoise3D(32);

  const invProj = new THREE.Matrix4();
  const invView = new THREE.Matrix4();
  const camPos = new THREE.Vector3();
  const sunDir = new THREE.Vector3();

  const cloudMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: cloudVolFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uNoise3D: { value: noise3D },
      uInvProj: { value: invProj },
      uInvView: { value: invView },
      uCamPos: { value: camPos },
      uRes: { value: new THREE.Vector2(600, 450) },
      uTime: { value: 0 },
      uFlightBlend: { value: 1.0 },
      uBoostAmount: { value: 0.0 },
      uCloudDensity: { value: 1.08 },
      uErosion: { value: 0.72 },
      uSilverLining: { value: 1.15 },
      uMultiScatter: { value: 1.0 },
      uSunDir: { value: sunDir },
      uMaxSteps: { value: 56 },
      uViewMode: { value: 0 },
    },
  });

  const compMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: compositeFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uCloudTex: { value: null },
      uInvProj: { value: invProj },
      uInvView: { value: invView },
      uRes: { value: new THREE.Vector2(800, 600) },
      uCloudTexel: { value: new THREE.Vector2(1 / 600, 1 / 450) },
      uSunDir: { value: sunDir },
      uTime: { value: 0 },
      uBackdropMode: { value: 0 },
      uViewMode: { value: 0 },
    },
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, cloudMat);
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  let cloudRT: THREE.WebGLRenderTarget | null = null;
  let cw = 0;
  let ch = 0;

  let lastElapsed = 0;
  let flightBlendSmoothed = 1.0;
  let boostSmoothed = 0.0;
  let lmbBoostHeldThisFrame = false;

  // LMB hold triggers aerodynamic flight acceleration & trailing wisps (Agent.md compliant via surfacePointer)
  const pointer = surfacePointer(
    () => true,
    () => {
      lmbBoostHeldThisFrame = true;
      return true;
    },
  );

  function updateSunDirection() {
    const az = THREE.MathUtils.degToRad(Number(params.sunAzimuthDeg ?? 6.0));
    const el = THREE.MathUtils.degToRad(Number(params.sunElevDeg ?? 18.0));
    const cosEl = Math.cos(el);
    sunDir.set(Math.sin(az) * cosEl, Math.sin(el), -Math.cos(az) * cosEl).normalize();
  }

  updateSunDirection();

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: '物理与结构诊断 / View',
          type: 'select',
          options: [
            { label: '完整筋斗云体积渲染 / Full Volumetric Nimbus', value: '0' },
            { label: '分屏：多散射银边 vs 单散射暗底 / Multi vs Single Scatter', value: '1' },
            { label: 'Smooth-Min 多球 SDF 基底（无侵蚀） / Raw SDF Core', value: '2' },
            { label: '光学厚度与散射相位拆解 / Optical Depth & Phase', value: '3' },
            { label: '紧包围盒 AABB 与自适应步数热图 / AABB Step Heatmap', value: '4' },
          ],
          defaultValue: '0',
        },
        {
          key: 'flightMode',
          label: '筋斗云运动形态 / Flight State',
          type: 'select',
          options: [
            { label: '腾云滑翔（拉丝尾流） / Flight Plume', value: 'fly' },
            { label: '悬停蓬松（团云姿态） / Hover Cumulus', value: 'hover' },
            { label: '演示巡航（悬停↔腾云） / Auto Morph', value: 'auto' },
          ],
          defaultValue: 'fly',
        },
        {
          key: 'backdrop',
          label: '环境背景 / Backdrop',
          type: 'select',
          options: [
            { label: '山岚暮色谷地 / Karst Valley Dusk', value: '0' },
            { label: '纯色中性影棚 / Neutral Studio', value: '1' },
          ],
          defaultValue: '0',
        },
        { key: 'cloudDensity', label: '云体光学浓度 / Cloud Density', type: 'number', min: 0.4, max: 2.0, step: 0.05, defaultValue: 1.05 },
        { key: 'erosion', label: '3D Perlin-Worley 侵蚀 / Noise Erosion', type: 'number', min: 0.15, max: 1.15, step: 0.04, defaultValue: 0.86 },
        { key: 'silverLining', label: '前向银边散射 / Silver Lining', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.25 },
        { key: 'multiScatter', label: '多八度多散射提亮 / Multi-Scattering', type: 'number', min: 0.2, max: 1.6, step: 0.05, defaultValue: 1.0 },
        { key: 'sunAzimuthDeg', label: '太阳方位角 / Sun Azimuth (°)', type: 'number', min: -180, max: 180, step: 2, defaultValue: 6.0 },
        { key: 'sunElevDeg', label: '太阳仰角 / Sun Elevation (°)', type: 'number', min: 2, max: 65, step: 1, defaultValue: 18.0 },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
      if (key === 'sunAzimuthDeg' || key === 'sunElevDeg') updateSunDirection();
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const dt = Math.max(0.001, Math.min(0.1, elapsedSeconds - lastElapsed));
      lastElapsed = elapsedSeconds;
      updateSunDirection();

      const mode = String(params.flightMode ?? 'fly');
      let targetFlight = 1.0;
      if (mode === 'hover') targetFlight = 0.0;
      else if (mode === 'auto') targetFlight = 0.5 + 0.5 * Math.sin(elapsedSeconds * 0.45);

      const alpha = 1.0 - Math.exp(-dt * 4.5);
      flightBlendSmoothed += (targetFlight - flightBlendSmoothed) * alpha;

      const targetBoost = lmbBoostHeldThisFrame ? 1.0 : 0.0;
      boostSmoothed += (targetBoost - boostSmoothed) * (1.0 - Math.exp(-dt * 6.0));
      lmbBoostHeldThisFrame = false;

      const stepBudget = { low: 32, medium: 44, high: 56 }[constraints.qualityTier];

      cloudMat.uniforms.uTime.value = elapsedSeconds;
      cloudMat.uniforms.uFlightBlend.value = flightBlendSmoothed;
      cloudMat.uniforms.uBoostAmount.value = boostSmoothed;
      cloudMat.uniforms.uCloudDensity.value = Number(params.cloudDensity ?? 1.08);
      cloudMat.uniforms.uErosion.value = Number(params.erosion ?? 0.72);
      cloudMat.uniforms.uSilverLining.value = Number(params.silverLining ?? 1.15);
      cloudMat.uniforms.uMultiScatter.value = Number(params.multiScatter ?? 1.0);
      cloudMat.uniforms.uMaxSteps.value = stepBudget;
      cloudMat.uniforms.uViewMode.value = Number(params.view ?? 0);

      compMat.uniforms.uTime.value = elapsedSeconds;
      compMat.uniforms.uBackdropMode.value = Number(params.backdrop ?? 0);
      compMat.uniforms.uViewMode.value = Number(params.view ?? 0);
    },

    prepareFrame() {},

    renderViewport(
      renderer: THREE.WebGLRenderer,
      camera: THREE.PerspectiveCamera,
      vp: ViewportRect,
      constraints: GlobalConstraints,
    ) {
      pointer.bind(renderer.domElement, camera, vp);
      const dpr = Math.min(renderer.getPixelRatio(), 2);
      const fullW = Math.max(8, Math.round(vp.width * dpr));
      const fullH = Math.max(8, Math.round(vp.height * dpr));
      const cloudScale = constraints.qualityTier === 'low' ? 0.5 : constraints.qualityTier === 'high' ? 0.75 : 0.67;
      const nextCw = Math.max(16, Math.round(fullW * cloudScale));
      const nextCh = Math.max(16, Math.round(fullH * cloudScale));

      if (!cloudRT || cw !== nextCw || ch !== nextCh) {
        cloudRT?.dispose();
        cw = nextCw;
        ch = nextCh;
        cloudRT = new THREE.WebGLRenderTarget(cw, ch, {
          type: THREE.HalfFloatType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: false,
          stencilBuffer: false,
        });
        compMat.uniforms.uCloudTex.value = cloudRT.texture;
      }

      camera.updateMatrixWorld();
      camPos.copy(camera.position);
      invProj.copy(camera.projectionMatrixInverse);
      invView.copy(camera.matrixWorld);

      const prevTarget = renderer.getRenderTarget();
      const prevScissor = renderer.getScissorTest();

      renderer.setScissorTest(false);

      // Pass 1: Tight-AABB SDF Localized Cloud Raymarching -> 0.75x (low 0.5x) RGBA16F (NO setViewport after setRenderTarget!)
      cloudMat.uniforms.uRes.value.set(cw, ch);
      quadMesh.material = cloudMat;
      renderer.setRenderTarget(cloudRT);
      renderer.render(quadScene, orthoCam);

      // Pass 2: Full-res 360-deg Karst Valley / Studio Composite + Soft Upsample + ACES
      compMat.uniforms.uRes.value.set(fullW, fullH);
      compMat.uniforms.uCloudTexel.value.set(1 / cw, 1 / ch);
      quadMesh.material = compMat;
      renderer.setRenderTarget(prevTarget);
      renderer.setScissorTest(prevScissor);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.render(quadScene, orthoCam);
    },

    getStats(): RuntimeStats {
      const rtMb = cw && ch ? (cw * ch * 8 + 32 * 32 * 32 * 4) / 1048576 : 0;
      return {
        ...stats(2, 2, 4, 2, rtMb),
        note: '紧包围盒 AABB 早退 + 8 球 Smooth-Min 动态骨架 + 32³ Perlin-Worley 3D 侵蚀 + 3 八度多散射银边 · 长按左键加速腾云',
      };
    },

    dispose() {
      pointer.dispose();
      cloudRT?.dispose();
      noise3D.dispose();
      quadGeo.dispose();
      cloudMat.dispose();
      compMat.dispose();
    },
  };
}
