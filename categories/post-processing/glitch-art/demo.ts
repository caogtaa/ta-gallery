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
import glitchFragRaw from './core/glitch-art.frag.glsl?raw';

export function createGlitchArtRuntime(): TechniqueRuntime {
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
    fragmentShader: stripGlslVersion(glitchFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
      uGlitchMode: { value: 1 },
      uTime: { value: 1.0 },
      uIntensity: { value: 0.65 },
      uSpeed: { value: 1.0 },
      uBlockDensity: { value: 10.0 },
      uRgbShift: { value: 1.0 },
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
    glitchMode: '1',
    intensity: 0.65,
    speed: 1.0,
    blockDensity: 10.0,
    rgbShift: 1.0,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'glitchMode',
      label: '故障艺术子类 (浅墨10种故障艺术)',
      type: 'select',
      options: [
        { label: '01 · RGB 颜色分离故障 (RGB Split)', value: '0' },
        { label: '02 · 错位图块故障 (Image Block)', value: '1' },
        { label: '03 · 错位线条故障 (Line Block)', value: '2' },
        { label: '04 · 图块抖动故障 (Tile Jitter)', value: '3' },
        { label: '05 · 扫描线抖动故障 (Scan Line Jitter)', value: '4' },
        { label: '06 · 数字条纹故障 (Digital Stripe)', value: '5' },
        { label: '07 · 模拟噪点故障 (Analog Noise)', value: '6' },
        { label: '08 · 屏幕跳跃故障 (Screen Jump)', value: '7' },
        { label: '09 · 屏幕震动故障 (Screen Shake)', value: '8' },
        { label: '10 · 波动抖动故障 (Wave Jitter)', value: '9' },
      ],
      defaultValue: '1',
    },
    { key: 'intensity', label: '故障强度', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.65 },
    { key: 'speed', label: '抖动速率', type: 'number', min: 0.0, max: 2.5, step: 0.1, defaultValue: 1.0 },
    { key: 'blockDensity', label: '图块 / 条纹密度', type: 'number', min: 3.0, max: 24.0, step: 1.0, defaultValue: 10.0 },
    { key: 'rgbShift', label: 'RGB 色散分离系数', type: 'number', min: 0.0, max: 2.0, step: 0.1, defaultValue: 1.0 },
  ];

  return {
    id: 'post-processing/glitch-art',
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

      postMat.uniforms.uGlitchMode.value = parseInt(String(params.glitchMode), 10);
      postMat.uniforms.uTime.value = elapsedSaved;
      postMat.uniforms.uIntensity.value = Number(params.intensity);
      postMat.uniforms.uSpeed.value = Number(params.speed);
      postMat.uniforms.uBlockDensity.value = Number(params.blockDensity);
      postMat.uniforms.uRgbShift.value = Number(params.rgbShift);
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
      postMat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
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
        note: '单 Pass 全屏故障艺术（10 种赛博朋克算法可切换）；Unity 移植直接参考 X-PostProcessing-Library',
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
