import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import { buildSkyVistaScene, createCloudShape3DTexture, createCloudWeatherTexture } from '@shared/scenes/sky-vista';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import fullscreenVertSrc from './core/fullscreen.vert.glsl?raw';
import prepassVertSrc from './core/scene-prepass.vert.glsl?raw';
import prepassFragSrc from './core/scene-prepass.frag.glsl?raw';
import cloudMarchFragSrc from './core/cloud-raymarch.frag.glsl?raw';
import compositeFragSrc from './core/cloud-composite.frag.glsl?raw';

export function createVolumetricRaymarchedCloudsRuntime(): TechniqueRuntime {
  const prepassScene = new THREE.Scene();
  prepassScene.background = new THREE.Color(0x000000);

  const params: Record<string, number | boolean | string> = {
    coverage: 0.56,
    cloudDensity: 0.85,
    maxSteps: 36,
    multiScatterOctaves: true,
    windSpeed: 1.0,
    debugView: '0',
  };

  const cloudNoise3D = createCloudShape3DTexture();
  const weatherTex = createCloudWeatherTexture();
  const sunDir = new THREE.Vector3(0.3, 0.2, -0.9).normalize();

  let sceneRT: THREE.WebGLRenderTarget | null = null;
  let cloudHalfRT: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;
  let halfW = 0;
  let halfH = 0;

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const terrainMat = createRawGLSL3Material({
    vertexShader: prepassVertSrc,
    fragmentShader: prepassFragSrc,
    uniforms: {
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      uTime: { value: 0 },
      uIsLake: { value: 0 },
    },
  });

  const lakeMat = createRawGLSL3Material({
    vertexShader: prepassVertSrc,
    fragmentShader: prepassFragSrc,
    uniforms: {
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      uTime: { value: 0 },
      uIsLake: { value: 1 },
    },
  });

  const vista = buildSkyVistaScene(terrainMat, lakeMat);
  prepassScene.add(vista.group);

  const marchMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: cloudMarchFragSrc,
    uniforms: {
      uCloudNoise3D: { value: cloudNoise3D },
      uWeatherTex: { value: weatherTex },
      uSceneDepthTex: { value: null },
      uInvViewProj: { value: new THREE.Matrix4() },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      uFullTexelSize: { value: new THREE.Vector2(1 / 1024, 1 / 512) },
      uTime: { value: 0 },
      uCoverage: { value: 0.56 },
      uCloudDensity: { value: 0.85 },
      uWindSpeed: { value: 1.0 },
      uMaxSteps: { value: 36 },
      uMultiScatterOctaves: { value: 1 },
      uDebugView: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const marchScene = new THREE.Scene();
  marchScene.add(new THREE.Mesh(quadGeo, marchMat));

  const compositeMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: compositeFragSrc,
    uniforms: {
      uSceneColorTex: { value: null },
      uSceneDepthTex: { value: null },
      uCloudTex: { value: null },
      uInvViewProj: { value: new THREE.Matrix4() },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      uHalfTexelSize: { value: new THREE.Vector2(1 / 512, 1 / 256) },
      uDebugView: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const compositeScene = new THREE.Scene();
  compositeScene.add(new THREE.Mesh(quadGeo, compositeMat));

  const viewProj = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();
  const savedViewport = new THREE.Vector4();
  const savedScissor = new THREE.Vector4();

  function ensureRenderTargets(renderer: THREE.WebGLRenderer, width: number, height: number) {
    renderer.extensions.get('EXT_color_buffer_float');
    renderer.extensions.get('OES_texture_float_linear');

    const w = Math.max(64, Math.min(1440, Math.round(width)));
    const h = Math.max(64, Math.min(900, Math.round(height)));
    const hw = Math.max(32, Math.floor(w * 0.5));
    const hh = Math.max(32, Math.floor(h * 0.5));

    if (!sceneRT || rtW !== w || rtH !== h) {
      sceneRT?.dispose();
      cloudHalfRT?.dispose();

      const depthTex = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      depthTex.minFilter = THREE.NearestFilter;
      depthTex.magFilter = THREE.NearestFilter;
      depthTex.wrapS = THREE.ClampToEdgeWrapping;
      depthTex.wrapT = THREE.ClampToEdgeWrapping;

      sceneRT = new THREE.WebGLRenderTarget(w, h, {
        format: THREE.RGBAFormat,
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        generateMipmaps: false,
        depthBuffer: true,
        stencilBuffer: false,
        depthTexture: depthTex,
      });

      cloudHalfRT = new THREE.WebGLRenderTarget(hw, hh, {
        format: THREE.RGBAFormat,
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        generateMipmaps: false,
        depthBuffer: false,
        stencilBuffer: false,
      });

      rtW = w;
      rtH = h;
      halfW = hw;
      halfH = hh;
    }
  }

  return {
    id: 'sky-clouds/volumetric-raymarched-clouds',
    auxiliary: [vista.group],

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'debugView',
          label: '视图诊断',
          type: 'select',
          options: [
            { label: '完整合成 (大气 + 体积云 + 深度遮挡山脉)', value: '0' },
            { label: '仅体积云通道 (检验银边与多散射云底)', value: '1' },
            { label: '步进次数热力图 (蓝=空域快退 红=厚云满步)', value: '2' },
          ],
          defaultValue: '0',
        },
        { key: 'multiScatterOctaves', label: '启用 Oz 4-八度多散射与糖霜效应 (关闭对照单散射)', type: 'boolean', defaultValue: true },
        { key: 'coverage', label: '云层覆盖率', type: 'number', min: 0.2, max: 0.9, step: 0.03, defaultValue: 0.56 },
        { key: 'cloudDensity', label: '云体消光密度', type: 'number', min: 0.35, max: 1.6, step: 0.05, defaultValue: 0.85 },
        { key: 'maxSteps', label: '最大自适应步数', type: 'number', min: 20, max: 56, step: 4, defaultValue: 36 },
        { key: 'windSpeed', label: '风速飘移倍率', type: 'number', min: 0.0, max: 3.0, step: 0.1, defaultValue: 1.0 },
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

      marchMat.uniforms.uSunDir.value.copy(sunDir);
      marchMat.uniforms.uTime.value = elapsedSeconds;
      marchMat.uniforms.uCoverage.value = Number(params.coverage);
      marchMat.uniforms.uCloudDensity.value = Number(params.cloudDensity);
      marchMat.uniforms.uWindSpeed.value = Number(params.windSpeed);
      marchMat.uniforms.uMaxSteps.value = Number(params.maxSteps);
      marchMat.uniforms.uMultiScatterOctaves.value = params.multiScatterOctaves ? 1 : 0;
      marchMat.uniforms.uDebugView.value = Number(params.debugView);

      compositeMat.uniforms.uSunDir.value.copy(sunDir);
      compositeMat.uniforms.uDebugView.value = Number(params.debugView);
    },

    prepareFrame() {
      // Offscreen prepass + half-res raymarch run inside renderViewport for exact split-curtain aspect alignment
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const dpr = renderer.getPixelRatio();
      ensureRenderTargets(renderer, vp.width * dpr, vp.height * dpr);
      if (!sceneRT || !cloudHalfRT) return;

      const prevScissorTest = renderer.getScissorTest();
      renderer.getViewport(savedViewport);
      renderer.getScissor(savedScissor);

      terrainMat.uniforms.uCameraPos.value.copy(camera.position);
      lakeMat.uniforms.uCameraPos.value.copy(camera.position);

      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(viewProj).invert();

      // Pass 1: Opaque Terrain + Lake Prepass into Linear HDR RT + DepthTexture (NO setViewport after setRenderTarget!)
      renderer.setScissorTest(false);
      renderer.setRenderTarget(sceneRT);
      renderer.clear(true, true, false);
      renderer.render(prepassScene, camera);

      // Pass 2: Half-Resolution 3D Perlin-Worley Volumetric Cloud Raymarch
      marchMat.uniforms.uSceneDepthTex.value = sceneRT.depthTexture;
      marchMat.uniforms.uInvViewProj.value.copy(invViewProj);
      marchMat.uniforms.uCameraPos.value.copy(camera.position);
      marchMat.uniforms.uFullTexelSize.value.set(1 / rtW, 1 / rtH);
      renderer.setRenderTarget(cloudHalfRT);
      renderer.render(marchScene, orthoCam);

      // Pass 3: Full-Res Depth-Aware Sky-Edge Bilateral Upsample + Composite directly to screen viewport
      renderer.setRenderTarget(null);
      renderer.setViewport(savedViewport);
      renderer.setScissor(savedScissor);
      renderer.setScissorTest(prevScissorTest);

      compositeMat.uniforms.uSceneColorTex.value = sceneRT.texture;
      compositeMat.uniforms.uSceneDepthTex.value = sceneRT.depthTexture;
      compositeMat.uniforms.uCloudTex.value = cloudHalfRT.texture;
      compositeMat.uniforms.uInvViewProj.value.copy(invViewProj);
      compositeMat.uniforms.uCameraPos.value.copy(camera.position);
      compositeMat.uniforms.uHalfTexelSize.value.set(1 / halfW, 1 / halfH);
      renderer.render(compositeScene, orthoCam);
    },

    getStats(): RuntimeStats {
      const fullMb = (rtW * rtH * (8 + 4)) / (1024 * 1024);
      const halfMb = (halfW * halfH * 8) / (1024 * 1024);
      return {
        passes: 3, // Scene Prepass + 0.5x Cloud Raymarch + Full-Res Bilateral Composite
        drawCalls: 5,
        triangles: 28600,
        activeRtCount: 2,
        estimatedRtBandwidthMb: Number((fullMb * 1.6 + halfMb * 2.0).toFixed(1)),
        shadowMapRes: null,
        note: params.multiScatterOctaves
          ? `0.5× 半分辨率 3D Perlin-Worley 体积云 (${params.maxSteps} 步) + Oz 4-八度多散射 + 深度边缘双边上采样`
          : `对照组：关闭多散射八度（观察厚重积云底部明显发黑失光）`,
      };
    },

    dispose() {
      cloudNoise3D.dispose();
      weatherTex.dispose();
      sceneRT?.dispose();
      cloudHalfRT?.dispose();
      quadGeo.dispose();
      terrainMat.dispose();
      lakeMat.dispose();
      marchMat.dispose();
      compositeMat.dispose();
      vista.dispose();
    },
  };
}
