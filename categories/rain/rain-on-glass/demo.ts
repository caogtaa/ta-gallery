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
import backdropFragSrc from './core/backdrop.frag.glsl?raw';
import fogMaskFragSrc from './core/fog-mask.frag.glsl?raw';
import rainGlassFragSrc from './core/rain-on-glass.frag.glsl?raw';

const ID = 'rain/rain-on-glass';

export function createRainOnGlassRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    backdrop: '0',
    rainDensity: 0.78,
    dropSpeed: 1.0,
    fogBlur: 1.9,
    refractStrength: 0.056,
    rimIntensity: 1.12,
    chromatic: 0.04,
    recondenseSec: 7.5,
  };

  const backdropMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: backdropFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uRes: { value: new THREE.Vector2(800, 600) },
      uTime: { value: 0 },
      uParallax: { value: new THREE.Vector2(0, 0) },
      uBackdropMode: { value: 0 },
    },
  });

  const fogMaskMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: fogMaskFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uPrevFog: { value: null },
      uRes: { value: new THREE.Vector2(200, 150) },
      uDt: { value: 0.016 },
      uRecondenseSec: { value: 7.5 },
      uClearAll: { value: 1.0 },
      uPointerActive: { value: 0.0 },
      uPointerUv: { value: new THREE.Vector2(0.5, 0.5) },
      uPrevPointerUv: { value: new THREE.Vector2(0.5, 0.5) },
      uBrushRadius: { value: 0.085 },
    },
  });

  const rainGlassMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: rainGlassFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneTex: { value: null },
      uFogMaskTex: { value: null },
      uRes: { value: new THREE.Vector2(800, 600) },
      uTime: { value: 0 },
      uRainDensity: { value: 0.72 },
      uDropSpeed: { value: 1.0 },
      uFogBlur: { value: 3.1 },
      uRefractStrength: { value: 0.052 },
      uRimIntensity: { value: 1.05 },
      uChromatic: { value: 0.045 },
      uViewMode: { value: 0 },
    },
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, backdropMat);
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  let sceneRT: THREE.WebGLRenderTarget | null = null;
  let fogA: THREE.WebGLRenderTarget | null = null;
  let fogB: THREE.WebGLRenderTarget | null = null;
  let sceneW = 0;
  let sceneH = 0;
  let fogW = 0;
  let fogH = 0;
  let needsClearFog = true;

  let lastElapsed = 0;
  let currentDt = 0.016;
  let animateActive = true;

  // LMB glass wiper state driven strictly by shared surfacePointer (Agent.md compliant)
  let strokeActiveThisFrame = false;
  const currUv = new THREE.Vector2(0.5, 0.5);
  const prevUv = new THREE.Vector2(0.5, 0.5);
  const lastStrokeUv = new THREE.Vector2(0.5, 0.5);
  let hasStrokeChain = false;

  const camDir = new THREE.Vector3();

  const pointer = surfacePointer(
    () => true,
    (_ray, first, ndc) => {
      const u = THREE.MathUtils.clamp(ndc.x * 0.5 + 0.5, 0.0, 1.0);
      const v = THREE.MathUtils.clamp(ndc.y * 0.5 + 0.5, 0.0, 1.0);
      if (first || !hasStrokeChain) {
        prevUv.set(u, v);
        currUv.set(u, v);
        hasStrokeChain = true;
      } else {
        prevUv.copy(lastStrokeUv);
        currUv.set(u, v);
      }
      lastStrokeUv.set(u, v);
      strokeActiveThisFrame = true;
      return true;
    },
  );

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: '光学与结构诊断 / View',
          type: 'select',
          options: [
            { label: '完整夜航车窗与霓虹雨滴 / Full Rain on Glass', value: '0' },
            { label: '分屏：雨滴折射去雾 vs 仅雾窗散景 / Split ON vs Fog Only', value: '1' },
            { label: '解析凸透镜法线 (RG) 与擦拭/滑落尾迹 (B) / Normals & Trails', value: '2' },
            { label: '水滴分层拆解（R=滑落主滴 G=尾迹微滴 B=静态凝结） / Layers RGB', value: '3' },
            { label: '光学焦面 Mip LOD 热图 / Focus Mip LOD Map', value: '4' },
          ],
          defaultValue: '0',
        },
        {
          key: 'backdrop',
          label: '窗外夜景背景 / Window Backdrop',
          type: 'select',
          options: [
            { label: '夜航霓虹散景 / Neon Night Bokeh', value: '0' },
            { label: '雨夜霓虹街景 / Rainy Cyber Street', value: '1' },
          ],
          defaultValue: '0',
        },
        { key: 'rainDensity', label: '雨滴与凝结密度 / Rain Density', type: 'number', min: 0.15, max: 1.0, step: 0.05, defaultValue: 0.78 },
        { key: 'dropSpeed', label: '重力滑落速度 / Slide Speed', type: 'number', min: 0.1, max: 2.4, step: 0.05, defaultValue: 1.0 },
        { key: 'fogBlur', label: '雾窗散景模糊 LOD / Frosted Blur LOD', type: 'number', min: 0.0, max: 4.5, step: 0.1, defaultValue: 1.9 },
        { key: 'refractStrength', label: '水滴凸透镜折射强度 / Lens Refraction', type: 'number', min: 0.0, max: 0.11, step: 0.004, defaultValue: 0.056 },
        { key: 'rimIntensity', label: '边缘菲涅尔与高光 / Rim & Specular', type: 'number', min: 0.2, max: 1.8, step: 0.05, defaultValue: 1.12 },
        { key: 'chromatic', label: '水滴色散偏移 / Chromatic Dispersion', type: 'number', min: 0.0, max: 0.12, step: 0.005, defaultValue: 0.04 },
        { key: 'recondenseSec', label: '雾气回凝时间 (s) / Re-condense Time', type: 'number', min: 2.0, max: 20.0, step: 0.5, defaultValue: 7.5 },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const dt = Math.max(0, Math.min(0.1, elapsedSeconds - lastElapsed));
      currentDt = dt;
      lastElapsed = elapsedSeconds;
      animateActive = constraints.animate;

      backdropMat.uniforms.uTime.value = elapsedSeconds;
      backdropMat.uniforms.uBackdropMode.value = Number(params.backdrop ?? 0);

      fogMaskMat.uniforms.uRecondenseSec.value = Number(params.recondenseSec ?? 7.5);

      rainGlassMat.uniforms.uTime.value = elapsedSeconds;
      rainGlassMat.uniforms.uRainDensity.value = Number(params.rainDensity ?? 0.72);
      rainGlassMat.uniforms.uDropSpeed.value = Number(params.dropSpeed ?? 1.0);
      rainGlassMat.uniforms.uFogBlur.value = Number(params.fogBlur ?? 3.1);
      rainGlassMat.uniforms.uRefractStrength.value = Number(params.refractStrength ?? 0.052);
      rainGlassMat.uniforms.uRimIntensity.value = Number(params.rimIntensity ?? 1.05);
      rainGlassMat.uniforms.uChromatic.value = Number(params.chromatic ?? 0.045);
      rainGlassMat.uniforms.uViewMode.value = Number(params.view ?? 0);
    },

    prepareFrame() {
      // Nothing shared outside viewport; per-viewport rendering handles mipmapped backdrop + wiper mask
    },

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
      const sceneScale = constraints.qualityTier === 'low' ? 0.5 : 0.75;
      const nextSceneW = Math.max(16, Math.round(fullW * sceneScale));
      const nextSceneH = Math.max(16, Math.round(fullH * sceneScale));
      const nextFogW = Math.max(16, Math.round(fullW * 0.25));
      const nextFogH = Math.max(16, Math.round(fullH * 0.25));

      if (!sceneRT || !fogA || !fogB || sceneW !== nextSceneW || sceneH !== nextSceneH || fogW !== nextFogW || fogH !== nextFogH) {
        sceneRT?.dispose();
        fogA?.dispose();
        fogB?.dispose();
        sceneW = nextSceneW;
        sceneH = nextSceneH;
        fogW = nextFogW;
        fogH = nextFogH;

        sceneRT = new THREE.WebGLRenderTarget(sceneW, sceneH, {
          type: THREE.UnsignedByteType,
          minFilter: THREE.LinearMipmapLinearFilter,
          magFilter: THREE.LinearFilter,
          generateMipmaps: true,
          depthBuffer: false,
          stencilBuffer: false,
        });

        const fogOpts: THREE.RenderTargetOptions = {
          type: THREE.UnsignedByteType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          generateMipmaps: false,
          depthBuffer: false,
          stencilBuffer: false,
        };
        fogA = new THREE.WebGLRenderTarget(fogW, fogH, fogOpts);
        fogB = new THREE.WebGLRenderTarget(fogW, fogH, fogOpts);
        needsClearFog = true;
      }

      // Compute gentle window-exterior parallax from CompareEngine camera look direction
      camera.updateMatrixWorld();
      camera.getWorldDirection(camDir);
      const yaw = Math.atan2(camDir.x, -camDir.z);
      const pitch = Math.asin(THREE.MathUtils.clamp(camDir.y, -0.95, 0.95));
      backdropMat.uniforms.uParallax.value.set(yaw * 0.85, pitch * 0.65);

      const prevTarget = renderer.getRenderTarget();
      const prevScissor = renderer.getScissorTest();

      renderer.setScissorTest(false);

      // Pass 1: Render exterior neon bokeh / rainy street into mipmapped RGBA8 RT (NO setViewport after setRenderTarget!)
      backdropMat.uniforms.uRes.value.set(sceneW, sceneH);
      quadMesh.material = backdropMat;
      renderer.setRenderTarget(sceneRT);
      renderer.render(quadScene, orthoCam);

      // Pass 2: Update quarter-res interactive LMB wiper/fog persistence RT (ping-pong)
      fogMaskMat.uniforms.uPrevFog.value = fogA.texture;
      fogMaskMat.uniforms.uRes.value.set(fogW, fogH);
      fogMaskMat.uniforms.uDt.value = animateActive ? currentDt : 0.0;
      fogMaskMat.uniforms.uClearAll.value = needsClearFog ? 1.0 : 0.0;
      fogMaskMat.uniforms.uPointerActive.value = strokeActiveThisFrame ? 1.0 : 0.0;
      fogMaskMat.uniforms.uPointerUv.value.copy(currUv);
      fogMaskMat.uniforms.uPrevPointerUv.value.copy(prevUv);
      quadMesh.material = fogMaskMat;
      renderer.setRenderTarget(fogB);
      renderer.render(quadScene, orthoCam);

      // Swap ping-pong fog buffers
      const tmp = fogA;
      fogA = fogB;
      fogB = tmp;
      needsClearFog = false;

      if (!strokeActiveThisFrame) {
        hasStrokeChain = false;
      }
      strokeActiveThisFrame = false;

      // Pass 3: Analytical 4-layer raindrop refraction, frosted mip blur, Fresnel rim & specular to screen
      rainGlassMat.uniforms.uSceneTex.value = sceneRT.texture;
      rainGlassMat.uniforms.uFogMaskTex.value = fogA.texture;
      rainGlassMat.uniforms.uRes.value.set(fullW, fullH);
      quadMesh.material = rainGlassMat;

      renderer.setRenderTarget(prevTarget);
      renderer.setScissorTest(prevScissor);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.render(quadScene, orthoCam);
    },

    getStats(): RuntimeStats {
      const rtMb = sceneW && sceneH ? (sceneW * sceneH * 4 * 1.333 + fogW * fogH * 4 * 2) / 1048576 : 0;
      return {
        ...stats(3, 3, 6, 3, rtMb),
        note: '四层程序化雨滴解析凸透镜法线 + 0.75× 硬件 Mip 5-Tap 雾窗散景 + 0.25× 左键擦拭回凝缓冲',
      };
    },

    dispose() {
      pointer.dispose();
      sceneRT?.dispose();
      fogA?.dispose();
      fogB?.dispose();
      quadGeo.dispose();
      backdropMat.dispose();
      fogMaskMat.dispose();
      rainGlassMat.dispose();
    },
  };
}
