import * as THREE from 'three';
import {
  createPostStage,
  POST_STAGE_NORMAL_FRAG,
  POST_STAGE_NORMAL_VERT,
  POST_STAGE_SCENE_FRAG,
  POST_STAGE_SCENE_VERT,
} from '@shared/scenes/post-stage';
import { computeLightDirection, countGeometryTriangles, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import fsVertRaw from './core/fullscreen.vert.glsl?raw';
import edgeFragRaw from './core/edge-detection.frag.glsl?raw';

export function createEdgeDetectionRuntime(): TechniqueRuntime {
  const mainScene = new THREE.Scene();
  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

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

  const normalOverrideMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: POST_STAGE_NORMAL_VERT,
    fragmentShader: POST_STAGE_NORMAL_FRAG,
  });

  const postGeo = new THREE.PlaneGeometry(2, 2);
  const postMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(fsVertRaw),
    fragmentShader: stripGlslVersion(edgeFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uNormalTex: { value: null },
      uDepthTex: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
      uNear: { value: 0.1 },
      uFar: { value: 120.0 },
      uEdgeMode: { value: 1 },
      uEdgeWidth: { value: 1.2 },
      uThreshold: { value: 0.16 },
      uBackgroundFade: { value: 0.82 },
      uNeonBoost: { value: 1.0 },
    },
  });
  const postQuad = new THREE.Mesh(postGeo, postMat);
  postQuad.frustumCulled = false;
  postScene.add(postQuad);

  let hdrTarget: THREE.WebGLRenderTarget | null = null;
  let normalTarget: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;

  const params: Record<string, number | boolean | string> = {
    edgeMode: '1',
    edgeWidth: 1.2,
    threshold: 0.16,
    backgroundFade: 0.82,
    neonBoost: 1.0,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'edgeMode',
      label: '边缘检测子类 (X-PostProcessing-Library)',
      type: 'select',
      options: [
        { label: 'Sobel 边缘检测 (3×3 经典梯度)', value: '0' },
        { label: 'Sobel Neon 霓虹轮廓 (赛博发光线稿)', value: '1' },
        { label: 'Roberts 交叉算子 (2×2 最快)', value: '2' },
        { label: 'Roberts Neon 霓虹轮廓', value: '3' },
        { label: 'Scharr 高精度算子 (3×3 旋转不变)', value: '4' },
        { label: 'Scharr Neon 霓虹轮廓', value: '5' },
        { label: 'Depth + Normal 几何轮廓 (抗棋盘纹理干扰!)', value: '6' },
      ],
      defaultValue: '1',
    },
    { key: 'edgeWidth', label: '采样步长 / 线宽 (px)', type: 'number', min: 0.5, max: 3.0, step: 0.1, defaultValue: 1.2 },
    { key: 'threshold', label: '边缘灵敏度阈值', type: 'number', min: 0.04, max: 0.55, step: 0.02, defaultValue: 0.16 },
    { key: 'backgroundFade', label: '背景淡化 / 线稿对比度', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.82 },
    { key: 'neonBoost', label: '霓虹发光增益 (Neon 子类)', type: 'number', min: 0.2, max: 2.0, step: 0.1, defaultValue: 1.0 },
  ];

  const disposeTargets = () => {
    hdrTarget?.depthTexture?.dispose();
    hdrTarget?.dispose();
    normalTarget?.dispose();
    hdrTarget = null;
    normalTarget = null;
  };

  return {
    id: 'post-processing/edge-detection',
    inputScenes: [mainScene],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.updateAnimation(elapsed, constraints.animate);

      for (const m of sceneMaterials) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.wireframe = constraints.showWireframe;
      }

      postMat.uniforms.uEdgeMode.value = parseInt(String(params.edgeMode), 10);
      postMat.uniforms.uEdgeWidth.value = Number(params.edgeWidth);
      postMat.uniforms.uThreshold.value = Number(params.threshold);
      postMat.uniforms.uBackgroundFade.value = Number(params.backgroundFade);
      postMat.uniforms.uNeonBoost.value = Number(params.neonBoost);
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect) => {
      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));
      if (!hdrTarget || rtW !== targetW || rtH !== targetH) {
        disposeTargets();
        const supportsFloat =
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float');
        const depthTex = new THREE.DepthTexture(targetW, targetH);
        depthTex.format = THREE.DepthFormat;
        depthTex.type = THREE.UnsignedIntType;
        depthTex.minFilter = THREE.NearestFilter;
        depthTex.magFilter = THREE.NearestFilter;

        hdrTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
          depthBuffer: true,
          stencilBuffer: false,
          depthTexture: depthTex,
          type: supportsFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
        });

        normalTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
          depthBuffer: true,
          stencilBuffer: false,
          type: THREE.UnsignedByteType,
          minFilter: THREE.NearestFilter,
          magFilter: THREE.NearestFilter,
        });

        rtW = targetW;
        rtH = targetH;
      }

      for (const m of sceneMaterials) {
        m.uniforms.uCameraPos.value.copy(camera.position);
      }

      renderer.setScissorTest(false);
      renderer.setRenderTarget(hdrTarget);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      const needNormals = parseInt(String(params.edgeMode), 10) === 6;
      if (needNormals) {
        const prevOverride = mainScene.overrideMaterial;
        mainScene.overrideMaterial = normalOverrideMat;
        renderer.setRenderTarget(normalTarget);
        renderer.clear(true, true, false);
        renderer.render(mainScene, camera);
        mainScene.overrideMaterial = prevOverride;
      }

      postMat.uniforms.uSceneColor.value = hdrTarget.texture;
      postMat.uniforms.uNormalTex.value = normalTarget!.texture;
      postMat.uniforms.uDepthTex.value = hdrTarget.depthTexture;
      postMat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
      postMat.uniforms.uNear.value = camera.near;
      postMat.uniforms.uFar.value = camera.far;

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(postScene, postCam);
    },
    getStats: (): RuntimeStats => {
      const needNormals = parseInt(String(params.edgeMode), 10) === 6;
      const bw = Number(((rtW * rtH * (needNormals ? 24 : 16)) / (1024 * 1024)).toFixed(2));
      return {
        passes: needNormals ? 3 : 2,
        drawCalls: stage.meshes.length * (needNormals ? 2 : 1) + 1,
        triangles: countGeometryTriangles(mainScene) * (needNormals ? 2 : 1) + 2,
        activeRtCount: needNormals ? 2 : 1,
        estimatedRtBandwidthMb: bw,
        shadowMapRes: null,
        note: '观察右侧棋盘格板：颜色算子（Sobel/Scharr/Roberts）会圈出棋盘纹理，切换 Depth+Normal 仅勾勒真实 3D 几何边缘',
      };
    },
    dispose: () => {
      disposeTargets();
      stage.dispose();
      normalOverrideMat.dispose();
      postGeo.dispose();
      postMat.dispose();
    },
  };
}
