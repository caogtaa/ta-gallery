import * as THREE from 'three';
import {
  createPostStage,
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
import vignetteFragRaw from './core/vignette.frag.glsl?raw';

export function createVignetteRuntime(): TechniqueRuntime {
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

  const postGeo = new THREE.PlaneGeometry(2, 2);
  const postMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(fsVertRaw),
    fragmentShader: stripGlslVersion(vignetteFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uResolution: { value: new THREE.Vector2(800, 600) },
      uVignetteMode: { value: 2 },
      uTime: { value: 1.0 },
      uIntensity: { value: 0.75 },
      uSharpness: { value: 0.45 },
      uFlowSpeed: { value: 1.0 },
      uTintHue: { value: 0.56 },
    },
  });
  const postQuad = new THREE.Mesh(postGeo, postMat);
  postQuad.frustumCulled = false;
  postScene.add(postQuad);

  let hdrTarget: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;
  let elapsedSaved = 1.0;

  const params: Record<string, number | boolean | string> = {
    vignetteMode: '2',
    intensity: 0.75,
    sharpness: 0.45,
    flowSpeed: 1.0,
    tintHue: 0.56,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'vignetteMode',
      label: '渐晕暗角子类 (X-PostProcessing-Library)',
      type: 'select',
      options: [
        { label: '经典快速暗角 (Rapid Vignette)', value: '0' },
        { label: '彩色氛围渐晕 (Rapid Color Vignette)', value: '1' },
        { label: '动态极光渐晕 (Aurora Vignette)', value: '2' },
        { label: '复古 CRT 老电视暗角 (Rapid Old TV Vignette)', value: '3' },
        { label: '镜头边缘色散暗角 (Chromatic Lens Vignette)', value: '4' },
      ],
      defaultValue: '2',
    },
    { key: 'intensity', label: '暗角 / 渐晕强度', type: 'number', min: 0.0, max: 1.2, step: 0.05, defaultValue: 0.75 },
    { key: 'sharpness', label: '边缘锐度 / 衰减指数', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.45 },
    { key: 'flowSpeed', label: '极光 / 扫描线动态速率', type: 'number', min: 0.0, max: 2.5, step: 0.1, defaultValue: 1.0 },
    { key: 'tintHue', label: '氛围 / 极光主色相 (Hue)', type: 'number', min: 0.0, max: 1.0, step: 0.02, defaultValue: 0.56 },
  ];

  return {
    id: 'post-processing/vignette',
    inputScenes: [mainScene],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.updateAnimation(elapsed, constraints.animate);
      if (constraints.animate) elapsedSaved = elapsed;

      for (const m of sceneMaterials) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.wireframe = constraints.showWireframe;
      }

      postMat.uniforms.uVignetteMode.value = parseInt(String(params.vignetteMode), 10);
      postMat.uniforms.uTime.value = elapsedSaved;
      postMat.uniforms.uIntensity.value = Number(params.intensity);
      postMat.uniforms.uSharpness.value = Number(params.sharpness);
      postMat.uniforms.uFlowSpeed.value = Number(params.flowSpeed);
      postMat.uniforms.uTintHue.value = Number(params.tintHue);
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect) => {
      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));
      if (!hdrTarget || rtW !== targetW || rtH !== targetH) {
        hdrTarget?.dispose();
        const supportsFloat =
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float');
        hdrTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
          depthBuffer: true,
          stencilBuffer: false,
          type: supportsFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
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

      postMat.uniforms.uSceneColor.value = hdrTarget.texture;
      postMat.uniforms.uResolution.value.set(rtW, rtH);
      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(postScene, postCam);
    },
    getStats: (): RuntimeStats => {
      const bw = Number(((rtW * rtH * 8 * 2) / (1024 * 1024)).toFixed(2));
      return {
        passes: 2,
        drawCalls: stage.meshes.length + 1,
        triangles: countGeometryTriangles(mainScene) + 2,
        activeRtCount: 1,
        estimatedRtBandwidthMb: bw,
        shadowMapRes: null,
        note: '5 种工业渐晕暗角（极光/老电视CRT/色散/氛围暗角）；生产管线建议合入 Uber-Post 零额外带宽',
      };
    },
    dispose: () => {
      hdrTarget?.dispose();
      stage.dispose();
      postGeo.dispose();
      postMat.dispose();
    },
  };
}
