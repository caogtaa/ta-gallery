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
import pixelizeFragRaw from './core/pixelize.frag.glsl?raw';

export function createPixelizeRuntime(): TechniqueRuntime {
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
    fragmentShader: stripGlslVersion(pixelizeFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uResolution: { value: new THREE.Vector2(800, 600) },
      uPixelizeMode: { value: 2 },
      uPixelSize: { value: 12.0 },
      uGridBorder: { value: 0.35 },
      uColorQuantize: { value: 0.0 },
    },
  });
  const postQuad = new THREE.Mesh(postGeo, postMat);
  postQuad.frustumCulled = false;
  postScene.add(postQuad);

  let hdrTarget: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;

  const params: Record<string, number | boolean | string> = {
    pixelizeMode: '2',
    pixelSize: 12.0,
    gridBorder: 0.35,
    colorQuantize: 0.0,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'pixelizeMode',
      label: '像素化子类 (X-PostProcessing-Library)',
      type: 'select',
      options: [
        { label: '经典矩形像素化 (Pixelize Quad)', value: '0' },
        { label: '六边形蜂窝像素化 (Pixelize Hexagon)', value: '1' },
        { label: '描边六边形网格 (Pixelize Hexagon Grid)', value: '2' },
        { label: '菱形马赛克 (Pixelize Diamond)', value: '3' },
        { label: '圆点波普像素化 (Pixelize Circle)', value: '4' },
        { label: 'LED 发光点阵屏 (Pixelize LED)', value: '5' },
        { label: '三角形拼贴像素化 (Pixelize Triangle)', value: '6' },
        { label: '叶片纹样像素化 (Pixelize Leaf)', value: '7' },
      ],
      defaultValue: '2',
    },
    { key: 'pixelSize', label: '像素晶格尺度 (px)', type: 'number', min: 4.0, max: 32.0, step: 1.0, defaultValue: 12.0 },
    { key: 'gridBorder', label: '网格间隙 / 描边强度', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.35 },
    { key: 'colorQuantize', label: '复古色阶量化 (0=连续)', type: 'number', min: 0.0, max: 1.0, step: 0.1, defaultValue: 0.0 },
  ];

  return {
    id: 'post-processing/pixelize',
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

      postMat.uniforms.uPixelizeMode.value = parseInt(String(params.pixelizeMode), 10);
      postMat.uniforms.uPixelSize.value = Number(params.pixelSize);
      postMat.uniforms.uGridBorder.value = Number(params.gridBorder);
      postMat.uniforms.uColorQuantize.value = Number(params.colorQuantize);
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
        note: '单 Pass 单次纹理采样的 8 种几何像素化滤镜；Unity 移植直接参考 X-PostProcessing-Library',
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
