import * as THREE from 'three';
import {
  createPostStage,
  POST_STAGE_SCENE_FRAG,
  POST_STAGE_SCENE_VERT,
} from '@shared/scenes/post-stage';
import {
  computeLightDirection,
  countGeometryTriangles,
  createRawGLSL3Material,
} from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import fsVertSrc from './core/fullscreen.vert.glsl?raw';
import tensorFragSrc from './core/structure-tensor.frag.glsl?raw';
import tensorBlurFragSrc from './core/tensor-blur.frag.glsl?raw';
import dogFragSrc from './core/dog-pass.frag.glsl?raw';
import finalFragSrc from './core/xdog-final.frag.glsl?raw';

const ID = 'post-processing/xdog-flow-edges';

export function createXdogFlowEdgesRuntime(): TechniqueRuntime {
  const mainScene = new THREE.Scene();
  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const lightDir = new THREE.Vector3(0.4, 0.7, 0.6).normalize();
  const sceneMaterials: THREE.RawShaderMaterial[] = [];

  const stage = createPostStage(({ albedo, emissive, roughness, metallic, isGround, isChecker }) => {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: POST_STAGE_SCENE_VERT,
      fragmentShader: POST_STAGE_SCENE_FRAG,
      uniforms: {
        uAlbedo: { value: albedo.clone() },
        uEmissive: { value: emissive.clone() },
        uRoughness: { value: roughness },
        uMetallic: { value: metallic },
        uIsGround: { value: isGround ? 1.0 : 0.0 },
        uIsChecker: { value: isChecker ? 1.0 : 0.0 },
        uLightDir: { value: lightDir.clone() },
        uCameraPos: { value: new THREE.Vector3() },
      },
    });
    sceneMaterials.push(mat);
    return mat;
  });
  mainScene.add(stage.root);

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo);
  quadMesh.frustumCulled = false;
  quadScene.add(quadMesh);

  const tensorMat = createRawGLSL3Material({
    vertexShader: fsVertSrc,
    fragmentShader: tensorFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
    },
  });

  const blurMat = createRawGLSL3Material({
    vertexShader: fsVertSrc,
    fragmentShader: tensorBlurFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSrc: { value: null },
      uDir: { value: new THREE.Vector2(1 / 800, 0) },
      uSigma: { value: 2.2 },
    },
  });

  const dogMat = createRawGLSL3Material({
    vertexShader: fsVertSrc,
    fragmentShader: dogFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uTensorTex: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
      uSigmaE: { value: 1.4 },
      uKappa: { value: 1.6 },
      uTau: { value: 28.0 },
      uFlowAligned: { value: 1 },
    },
  });

  const revealLoupe = new THREE.Vector3(0.5, 0.5, 0.0);
  const finalMat = createRawGLSL3Material({
    vertexShader: fsVertSrc,
    fragmentShader: finalFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uTensorTex: { value: null },
      uDogTex: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
      uSigmaE: { value: 1.4 },
      uKappa: { value: 1.6 },
      uTau: { value: 28.0 },
      uSigmaM: { value: 3.2 },
      uEpsilon: { value: 0.42 },
      uPhi: { value: 14.0 },
      uMode: { value: 0 },
      uDebugMode: { value: 0 },
      uRevealLoupe: { value: revealLoupe },
    },
  });

  let hdrTarget: THREE.WebGLRenderTarget | null = null;
  let tensorA: THREE.WebGLRenderTarget | null = null;
  let tensorB: THREE.WebGLRenderTarget | null = null;
  let dogTarget: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;

  const params: Record<string, number | boolean | string> = {
    mode: '0',
    debugMode: '0',
    sigmaC: 2.2,
    sigmaE: 1.4,
    kappa: 1.6,
    tau: 28.0,
    sigmaM: 3.2,
    epsilon: 0.42,
    phi: 14.0,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'mode',
      label: '差分高斯算法模式 / DoG Mode',
      type: 'select',
      options: [
        { label: 'FDoG 切线流引导钢笔墨线 (Kyprianidis 2008 · 推荐)', value: '0' },
        { label: 'XDoG 扩展差分高斯 (Winnemöller 2012)', value: '1' },
        { label: '经典 DoG 差分高斯基线 (无锐化对比)', value: '2' },
        { label: 'FDoG 水彩漫画叠色 (墨线 + 量化色块)', value: '3' },
        { label: '双阈值套色版画阴影 (两阶软截断)', value: '4' },
      ],
      defaultValue: '0',
    },
    {
      key: 'debugMode',
      label: '管线中间态诊断 / Debug View',
      type: 'select',
      options: [
        { label: '最终合成输出 / Final Output', value: '0' },
        { label: '切线流方向场 / Edge Tangent Flow (ETF)', value: '1' },
        { label: '原始差分高斯响应 / Raw DoG Bandpass', value: '2' },
        { label: '分屏对比：经典 DoG | FDoG 切线流墨线', value: '3' },
      ],
      defaultValue: '0',
    },
    { key: 'sigmaE', label: '窄高斯半径 / Edge Sigma (σ_e)', type: 'number', min: 0.6, max: 3.5, step: 0.1, defaultValue: 1.4 },
    { key: 'kappa', label: '宽窄高斯比 / Ratio (k)', type: 'number', min: 1.2, max: 2.6, step: 0.05, defaultValue: 1.6 },
    { key: 'tau', label: '细节锐化权重 / Sharpening (p)', type: 'number', min: 0.0, max: 60.0, step: 1.0, defaultValue: 28.0 },
    { key: 'sigmaM', label: '切线流积分长度 / Flow LIC (σ_m)', type: 'number', min: 0.5, max: 5.0, step: 0.2, defaultValue: 3.2 },
    { key: 'sigmaC', label: '结构张量平滑 / Tensor Sigma (σ_c)', type: 'number', min: 0.8, max: 4.0, step: 0.2, defaultValue: 2.2 },
    { key: 'epsilon', label: '软截断阈值 / Threshold (ε)', type: 'number', min: 0.05, max: 0.85, step: 0.02, defaultValue: 0.42 },
    { key: 'phi', label: '墨线过渡陡度 / Ramp Steepness (φ)', type: 'number', min: 2.0, max: 40.0, step: 1.0, defaultValue: 14.0 },
  ];

  // LMB interaction via shared surfacePointer (Agent.md compliant):
  // Holding/dragging reveals the original HDR scene inside an inspection loupe
  let loupeTarget = 0;
  const pointer = surfacePointer(
    () => true,
    (_ray, _first, ndc) => {
      revealLoupe.x = ndc.x * 0.5 + 0.5;
      revealLoupe.y = ndc.y * 0.5 + 0.5;
      loupeTarget = 1.0;
      return true;
    },
  );

  const disposeTargets = () => {
    hdrTarget?.dispose();
    tensorA?.dispose();
    tensorB?.dispose();
    dogTarget?.dispose();
    hdrTarget = tensorA = tensorB = dogTarget = null;
  };

  let lastTime = -1;

  return {
    id: ID,
    inputScenes: [mainScene],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed: number, constraints: GlobalConstraints) => {
      const dt = lastTime >= 0 ? Math.min(Math.max(elapsed - lastTime, 0), 0.1) : 0.016;
      lastTime = elapsed;
      if (!pointer.active) loupeTarget = 0;
      revealLoupe.z = THREE.MathUtils.lerp(revealLoupe.z, loupeTarget, 1.0 - Math.exp(-dt * 14.0));

      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.updateAnimation(elapsed, constraints.animate);

      for (const m of sceneMaterials) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.wireframe = constraints.showWireframe;
      }

      const mode = parseInt(String(params.mode), 10);
      const debugMode = parseInt(String(params.debugMode), 10);
      const isFlow = mode === 0 || mode === 3 || mode === 4 || debugMode === 3;

      blurMat.uniforms.uSigma.value = Number(params.sigmaC);
      dogMat.uniforms.uSigmaE.value = Number(params.sigmaE);
      dogMat.uniforms.uKappa.value = Number(params.kappa);
      dogMat.uniforms.uTau.value = Number(params.tau);
      dogMat.uniforms.uFlowAligned.value = isFlow ? 1 : 0;

      finalMat.uniforms.uSigmaE.value = Number(params.sigmaE);
      finalMat.uniforms.uKappa.value = Number(params.kappa);
      finalMat.uniforms.uTau.value = Number(params.tau);
      finalMat.uniforms.uSigmaM.value = Number(params.sigmaM);
      finalMat.uniforms.uEpsilon.value = Number(params.epsilon);
      finalMat.uniforms.uPhi.value = Number(params.phi);
      finalMat.uniforms.uMode.value = mode;
      finalMat.uniforms.uDebugMode.value = debugMode;
    },
    prepareFrame: () => {},
    renderViewport: (renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, viewport: ViewportRect) => {
      pointer.bind(renderer.domElement, camera, viewport);
      const w = Math.max(2, Math.floor(viewport.width));
      const h = Math.max(2, Math.floor(viewport.height));

      if (!hdrTarget || rtW !== w || rtH !== h) {
        disposeTargets();
        const supportsFloat =
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float');
        const fpType = supportsFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
        const opts: THREE.RenderTargetOptions = {
          type: fpType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: false,
          stencilBuffer: false,
        };
        hdrTarget = new THREE.WebGLRenderTarget(w, h, { ...opts, depthBuffer: true });
        tensorA = new THREE.WebGLRenderTarget(w, h, opts);
        tensorB = new THREE.WebGLRenderTarget(w, h, opts);
        dogTarget = new THREE.WebGLRenderTarget(w, h, opts);
        rtW = w;
        rtH = h;
      }

      for (const m of sceneMaterials) {
        m.uniforms.uCameraPos.value.copy(camera.position);
      }

      const prevScissor = renderer.getScissorTest();
      renderer.setScissorTest(false);

      // Pass 1: Render shared HDR post-stage scene
      renderer.setRenderTarget(hdrTarget);
      renderer.setViewport(0, 0, w, h);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      const tx = 1 / w;
      const ty = 1 / h;

      // Pass 2: Structure Tensor (Jxx, Jyy, Jxy)
      quadMesh.material = tensorMat;
      tensorMat.uniforms.uSceneColor.value = hdrTarget.texture;
      tensorMat.uniforms.uTexelSize.value.set(tx, ty);
      renderer.setRenderTarget(tensorA);
      renderer.render(quadScene, quadCam);

      // Pass 3a & 3b: Separable Gaussian smoothing of Structure Tensor -> coherent ETF
      quadMesh.material = blurMat;
      blurMat.uniforms.uSrc.value = tensorA!.texture;
      blurMat.uniforms.uDir.value.set(tx, 0);
      renderer.setRenderTarget(tensorB);
      renderer.render(quadScene, quadCam);

      blurMat.uniforms.uSrc.value = tensorB!.texture;
      blurMat.uniforms.uDir.value.set(0, ty);
      renderer.setRenderTarget(tensorA);
      renderer.render(quadScene, quadCam);

      // Pass 4: Across-edge orthogonal DoG (or horizontal separable DoG)
      quadMesh.material = dogMat;
      dogMat.uniforms.uSceneColor.value = hdrTarget.texture;
      dogMat.uniforms.uTensorTex.value = tensorA!.texture;
      dogMat.uniforms.uTexelSize.value.set(tx, ty);
      renderer.setRenderTarget(dogTarget);
      renderer.render(quadScene, quadCam);

      // Pass 5: Curved ETF Line-Integral Convolution + XDoG Soft Threshold -> Screen
      quadMesh.material = finalMat;
      finalMat.uniforms.uSceneColor.value = hdrTarget.texture;
      finalMat.uniforms.uTensorTex.value = tensorA!.texture;
      finalMat.uniforms.uDogTex.value = dogTarget!.texture;
      finalMat.uniforms.uTexelSize.value.set(tx, ty);

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(quadScene, quadCam);
      renderer.setScissorTest(prevScissor);
    },
    getStats: (): RuntimeStats => {
      const bw = Number(((rtW * rtH * 8 * 8) / (1024 * 1024)).toFixed(2));
      return {
        passes: 6,
        drawCalls: stage.meshes.length + 5,
        triangles: countGeometryTriangles(mainScene) + 10,
        activeRtCount: 4,
        estimatedRtBandwidthMb: bw,
        shadowMapRes: null,
        note: '结构张量 ETF + 垂直边缘差分高斯 + 沿流线 LIC 积分 + XDoG 软截断 · 左键按住透视原场景对比',
      };
    },
    dispose: () => {
      pointer.dispose();
      disposeTargets();
      stage.dispose();
      quadGeo.dispose();
      tensorMat.dispose();
      blurMat.dispose();
      dogMat.dispose();
      finalMat.dispose();
    },
  };
}
