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
import fullVertSrc from './core/fullscreen.vert.glsl?raw';
import blackHoleFragSrc from './core/black-hole.frag.glsl?raw';
import bloomFragSrc from './core/bloom.frag.glsl?raw';
import compositeFragSrc from './core/composite.frag.glsl?raw';

const ID = 'vfx-decals/black-hole-lensing';

export function createBlackHoleLensingRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    lensingScale: 1.0,
    dopplerStrength: 1.0,
    diskTiltDeg: -14.0,
    diskDensity: 1.22,
    diskOuterR: 13.5,
    bloomStrength: 0.52,
    starIntensity: 1.0,
    exposure: 1.18,
  };

  const invProj = new THREE.Matrix4();
  const invView = new THREE.Matrix4();
  const camPos = new THREE.Vector3();

  const bhMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: blackHoleFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uInvProj: { value: invProj },
      uInvView: { value: invView },
      uCamPos: { value: camPos },
      uRes: { value: new THREE.Vector2(800, 600) },
      uTime: { value: 0 },
      uSpinTiltRad: { value: THREE.MathUtils.degToRad(-14.0) },
      uLensingScale: { value: 1.0 },
      uDopplerStrength: { value: 1.0 },
      uDiskDensity: { value: 1.22 },
      uDiskOuterR: { value: 13.5 },
      uStarIntensity: { value: 1.0 },
      uExposure: { value: 1.18 },
      uMaxSteps: { value: 96 },
      uViewMode: { value: 0 },
      uFlareAge: { value: -1.0 },
      uFlareAzimuth: { value: Math.PI },
    },
  });

  const bloomMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: bloomFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uInput: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 200, 1 / 150) },
      uStage: { value: 0 },
      uThreshold: { value: 0.85 },
    },
  });

  const compMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: compositeFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uHdrTex: { value: null },
      uBloomTex: { value: null },
      uBloomStrength: { value: 0.48 },
      uViewMode: { value: 0 },
    },
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, bhMat);
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  let hdrRT: THREE.WebGLRenderTarget | null = null;
  let bloomA: THREE.WebGLRenderTarget | null = null;
  let bloomB: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;
  let bw = 0;
  let bh = 0;

  let elapsedNow = 0;
  let flareStartTime = -10.0;
  let flareAzimuth = Math.PI;

  // LMB interaction via shared surfacePointer (Agent.md compliant):
  // Clicking anywhere triggers a relativistic plasma flare wave & twin cyan polar jets!
  const pointer = surfacePointer(
    () => true,
    (_ray, first, ndc) => {
      if (first) {
        flareStartTime = elapsedNow;
        flareAzimuth = Math.atan2(ndc.y, ndc.x);
      }
      return true;
    },
  );

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: '物理与性能诊断 / View',
          type: 'select',
          options: [
            { label: '完整引力透镜与吸积盘 / Full Relativistic', value: '0' },
            { label: '分屏：测地线偏折 vs 无引力直线 / Lensing ON vs OFF', value: '1' },
            { label: '相对论多普勒光行差热图 / Doppler Beaming Map', value: '2' },
            { label: '光线偏折角与光子球阶数 / Deflection & Photon Rings', value: '3' },
            { label: '自适应步数性能热图 / Adaptive Step Heatmap', value: '4' },
          ],
          defaultValue: '0',
        },
        { key: 'lensingScale', label: '史瓦西引力偏折系数 / Lensing Strength', type: 'number', min: 0.0, max: 1.5, step: 0.05, defaultValue: 1.0 },
        { key: 'dopplerStrength', label: '相对论多普勒增亮 / Doppler Beaming', type: 'number', min: 0.0, max: 1.4, step: 0.05, defaultValue: 1.0 },
        { key: 'diskTiltDeg', label: '吸积盘倾角 / Disk Tilt (°)', type: 'number', min: -35, max: 35, step: 1, defaultValue: -14.0 },
        { key: 'diskDensity', label: '吸积盘等离子浓度 / Disk Density', type: 'number', min: 0.4, max: 2.2, step: 0.05, defaultValue: 1.22 },
        { key: 'diskOuterR', label: '吸积盘外径 / Outer Radius (R_s)', type: 'number', min: 6.0, max: 18.0, step: 0.5, defaultValue: 13.5 },
        { key: 'bloomStrength', label: 'HDR 辉光强度 / Bloom Intensity', type: 'number', min: 0.0, max: 1.2, step: 0.04, defaultValue: 0.52 },
        { key: 'starIntensity', label: '背景星场亮度 / Starfield', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.0 },
        { key: 'exposure', label: 'HDR 曝光 / Exposure', type: 'number', min: 0.5, max: 2.0, step: 0.04, defaultValue: 1.18 },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      elapsedNow = elapsedSeconds;
      const stepBudget = { low: 72, medium: 96, high: 128 }[constraints.qualityTier];

      bhMat.uniforms.uTime.value = elapsedSeconds;
      bhMat.uniforms.uSpinTiltRad.value = THREE.MathUtils.degToRad(Number(params.diskTiltDeg ?? -14.0));
      bhMat.uniforms.uLensingScale.value = Number(params.lensingScale ?? 1.0);
      bhMat.uniforms.uDopplerStrength.value = Number(params.dopplerStrength ?? 1.0);
      bhMat.uniforms.uDiskDensity.value = Number(params.diskDensity ?? 1.22);
      bhMat.uniforms.uDiskOuterR.value = Number(params.diskOuterR ?? 13.5);
      bhMat.uniforms.uStarIntensity.value = Number(params.starIntensity ?? 1.0);
      bhMat.uniforms.uExposure.value = Number(params.exposure ?? 1.18);
      bhMat.uniforms.uMaxSteps.value = stepBudget;
      bhMat.uniforms.uViewMode.value = Number(params.view ?? 0);

      const age = flareStartTime >= 0 ? elapsedSeconds - flareStartTime : -1.0;
      bhMat.uniforms.uFlareAge.value = age >= 0 && age < 3.6 ? age : -1.0;
      bhMat.uniforms.uFlareAzimuth.value = flareAzimuth;

      compMat.uniforms.uBloomStrength.value = Number(params.bloomStrength ?? 0.48);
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
      const resScale = constraints.qualityTier === 'low' ? 0.75 : 1.0;
      const w = Math.max(8, Math.round(vp.width * dpr * resScale));
      const h = Math.max(8, Math.round(vp.height * dpr * resScale));
      const nextBw = Math.max(8, Math.round(w * 0.25));
      const nextBh = Math.max(8, Math.round(h * 0.25));

      if (!hdrRT || !bloomA || !bloomB || rtW !== w || rtH !== h) {
        hdrRT?.dispose();
        bloomA?.dispose();
        bloomB?.dispose();
        rtW = w;
        rtH = h;
        bw = nextBw;
        bh = nextBh;

        const rtOpts: THREE.RenderTargetOptions = {
          type: THREE.HalfFloatType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: false,
          stencilBuffer: false,
        };
        hdrRT = new THREE.WebGLRenderTarget(w, h, rtOpts);
        bloomA = new THREE.WebGLRenderTarget(bw, bh, rtOpts);
        bloomB = new THREE.WebGLRenderTarget(bw, bh, rtOpts);
        compMat.uniforms.uHdrTex.value = hdrRT.texture;
        compMat.uniforms.uBloomTex.value = bloomA.texture;
      }

      camera.updateMatrixWorld();
      camPos.copy(camera.position);
      invProj.copy(camera.projectionMatrixInverse);
      invView.copy(camera.matrixWorld);

      const prevTarget = renderer.getRenderTarget();
      const prevScissor = renderer.getScissorTest();
      const prevClearColor = renderer.getClearColor(new THREE.Color());
      const prevClearAlpha = renderer.getClearAlpha();

      renderer.setScissorTest(false);

      // Pass 1: Schwarzschild Geodesic Raymarching -> HDR RGBA16F (NO setViewport after setRenderTarget!)
      bhMat.uniforms.uRes.value.set(w, h);
      quadMesh.material = bhMat;
      renderer.setRenderTarget(hdrRT);
      renderer.render(quadScene, orthoCam);

      // Pass 2 & 3: Quarter-Res HDR Bloom Prefilter + Separable Gaussian Blur (skip on scientific heatmap views)
      const viewMode = Number(params.view ?? 0);
      if (viewMode < 2 && Number(params.bloomStrength ?? 0.48) > 0.005) {
        quadMesh.material = bloomMat;

        bloomMat.uniforms.uStage.value = 0;
        bloomMat.uniforms.uInput.value = hdrRT.texture;
        bloomMat.uniforms.uTexelSize.value.set(1 / w, 1 / h);
        renderer.setRenderTarget(bloomA);
        renderer.render(quadScene, orthoCam);

        bloomMat.uniforms.uStage.value = 1;
        bloomMat.uniforms.uInput.value = bloomA.texture;
        bloomMat.uniforms.uTexelSize.value.set(1 / bw, 1 / bh);
        renderer.setRenderTarget(bloomB);
        renderer.render(quadScene, orthoCam);

        bloomMat.uniforms.uStage.value = 2;
        bloomMat.uniforms.uInput.value = bloomB.texture;
        bloomMat.uniforms.uTexelSize.value.set(1 / bw, 1 / bh);
        renderer.setRenderTarget(bloomA);
        renderer.render(quadScene, orthoCam);
      }

      // Pass 4: Final Composite + Vignette + ACES Filmic -> Active Viewport
      quadMesh.material = compMat;
      renderer.setRenderTarget(prevTarget);
      renderer.setScissorTest(prevScissor);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.setClearColor(prevClearColor, prevClearAlpha);
      renderer.render(quadScene, orthoCam);
    },

    getStats(): RuntimeStats {
      const rtMb = rtW && rtH ? (rtW * rtH * 8 + bw * bh * 8 * 2) / 1048576 : 0;
      const viewMode = Number(params.view ?? 0);
      const passes = viewMode < 2 ? 5 : 2;
      return {
        ...stats(passes, passes, passes * 2, 3, rtMb),
        note: '史瓦西零测地线自适应光线步进 + 赤道面解析相交 + 相对论多普勒增亮 + 四分之一分 Bloom · 左键点击激发耀斑与极区喷流',
      };
    },

    dispose() {
      pointer.dispose();
      hdrRT?.dispose();
      bloomA?.dispose();
      bloomB?.dispose();
      quadGeo.dispose();
      bhMat.dispose();
      bloomMat.dispose();
      compMat.dispose();
    },
  };
}
