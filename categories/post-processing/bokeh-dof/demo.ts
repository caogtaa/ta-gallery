import * as THREE from 'three';
import {
  createPostStage,
  POST_STAGE_SCENE_FRAG,
  POST_STAGE_SCENE_VERT,
} from '@shared/scenes/post-stage';
import { computeLightDirection, countGeometryTriangles, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import fsVertRaw from './core/fullscreen.vert.glsl?raw';
import cocFragRaw from './core/coc-pass.frag.glsl?raw';
import bokehFragRaw from './core/bokeh-dof.frag.glsl?raw';

function resolveSamples(tier: GlobalConstraints['qualityTier'], override: string): number {
  if (override !== 'auto') return parseInt(override, 10);
  if (tier === 'low') return 16;
  if (tier === 'high') return 48;
  return 32;
}

export function createBokehDofRuntime(): TechniqueRuntime {
  const mainScene = new THREE.Scene();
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

  const fsVert = stripGlslVersion(fsVertRaw);
  const quadGeo = new THREE.PlaneGeometry(2, 2);

  const makePass = (fragRaw: string, uniforms: Record<string, THREE.IUniform>) => {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: fsVert,
      fragmentShader: stripGlslVersion(fragRaw),
      depthTest: false,
      depthWrite: false,
      uniforms,
    });
    const sc = new THREE.Scene();
    const mesh = new THREE.Mesh(quadGeo, mat);
    mesh.frustumCulled = false;
    sc.add(mesh);
    return { scene: sc, mat };
  };

  const cocPass = makePass(cocFragRaw, {
    uSceneColor: { value: null },
    uDepthTex: { value: null },
    uNear: { value: 0.1 },
    uFar: { value: 120.0 },
    uFocusDistance: { value: 7.1 },
    uFocusRange: { value: 3.2 },
  });

  const bokehPass = makePass(bokehFragRaw, {
    uColorCocTex: { value: null },
    uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
    uMaxBlurRadius: { value: 15.0 },
    uSampleCount: { value: 32 },
    uBokehHighlight: { value: 1.8 },
    uDebugCoC: { value: 0.0 },
  });

  let sceneTarget: THREE.WebGLRenderTarget | null = null;
  let cocTarget: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;
  let activeSamples = 32;

  const params: Record<string, number | boolean | string> = {
    focusDistance: 7.1,
    focusRange: 3.2,
    maxBlurRadius: 15.0,
    bokehHighlight: 1.8,
    samplePreset: 'auto',
    debugCoC: false,
  };

  const controls: TechniqueControlDef[] = [
    { key: 'focusDistance', label: '焦平面距离 (米 · 7.1=扭结 / 4.6=灯笼)', type: 'number', min: 3.0, max: 18.0, step: 0.2, defaultValue: 7.1 },
    { key: 'focusRange', label: '景深范围 (模拟光圈)', type: 'number', min: 1.0, max: 8.0, step: 0.2, defaultValue: 3.2 },
    { key: 'maxBlurRadius', label: '最大散景半径 (px)', type: 'number', min: 4.0, max: 24.0, step: 1.0, defaultValue: 15.0 },
    { key: 'bokehHighlight', label: 'HDR 圆形高光光斑保持', type: 'number', min: 0.0, max: 4.0, step: 0.2, defaultValue: 1.8 },
    {
      key: 'samplePreset',
      label: 'Vogel Disk 采样档位',
      type: 'select',
      options: [
        { label: '跟随全局档位 (16/32/48)', value: 'auto' },
        { label: '16 taps (快 · 轻微旋纹)', value: '16' },
        { label: '32 taps (均衡)', value: '32' },
        { label: '48 taps (顺滑散景)', value: '48' },
      ],
      defaultValue: 'auto',
    },
    { key: 'debugCoC', label: 'CoC 焦段热力图 (青=近/绿=焦/橙=远)', type: 'boolean', defaultValue: false },
  ];

  const disposeTargets = () => {
    sceneTarget?.depthTexture?.dispose();
    sceneTarget?.dispose();
    cocTarget?.dispose();
    sceneTarget = null;
    cocTarget = null;
  };

  return {
    id: 'post-processing/bokeh-dof',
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

      activeSamples = resolveSamples(constraints.qualityTier, String(params.samplePreset));
      cocPass.mat.uniforms.uFocusDistance.value = Number(params.focusDistance);
      cocPass.mat.uniforms.uFocusRange.value = Number(params.focusRange);

      bokehPass.mat.uniforms.uMaxBlurRadius.value = Number(params.maxBlurRadius);
      bokehPass.mat.uniforms.uSampleCount.value = activeSamples;
      bokehPass.mat.uniforms.uBokehHighlight.value = Number(params.bokehHighlight);
      bokehPass.mat.uniforms.uDebugCoC.value = params.debugCoC ? 1.0 : 0.0;
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect, _constraints: GlobalConstraints) => {
      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));

      if (!sceneTarget || rtW !== targetW || rtH !== targetH) {
        disposeTargets();
        const supportsFloat =
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float');

        const depthTex = new THREE.DepthTexture(targetW, targetH);
        depthTex.format = THREE.DepthFormat;
        depthTex.type = THREE.UnsignedIntType;
        depthTex.minFilter = THREE.NearestFilter;
        depthTex.magFilter = THREE.NearestFilter;

        sceneTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
          depthBuffer: true,
          stencilBuffer: false,
          depthTexture: depthTex,
          type: supportsFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
        });

        cocTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
          depthBuffer: false,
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

      // Pass 1: HDR Scene + Depth
      renderer.setRenderTarget(sceneTarget);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      // Pass 2: Signed CoC + HDR Packing
      cocPass.mat.uniforms.uSceneColor.value = sceneTarget.texture;
      cocPass.mat.uniforms.uDepthTex.value = sceneTarget.depthTexture;
      cocPass.mat.uniforms.uNear.value = camera.near;
      cocPass.mat.uniforms.uFar.value = camera.far;
      renderer.setRenderTarget(cocTarget);
      renderer.render(cocPass.scene, quadCam);

      // Pass 3: Rotated Vogel-Disk Bokeh Gather + AgX Tonemapping
      bokehPass.mat.uniforms.uColorCocTex.value = cocTarget!.texture;
      bokehPass.mat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(bokehPass.scene, quadCam);
    },
    getStats: (): RuntimeStats => {
      const hdrBw = (rtW * rtH * 8 * 4) / (1024 * 1024);
      const depthBw = (rtW * rtH * 4 * 2) / (1024 * 1024);
      return {
        passes: 3,
        drawCalls: stage.meshes.length + 2,
        triangles: countGeometryTriangles(mainScene) + 4,
        activeRtCount: 2,
        estimatedRtBandwidthMb: Number((hdrBw + depthBw).toFixed(2)),
        shadowMapRes: null,
        note: `${activeSamples}-tap 旋转 Vogel Disk 汇聚；拖动“焦平面距离”体验前景灯笼 ↔ 中景扭结 ↔ 远景圆斑移焦`,
      };
    },
    dispose: () => {
      disposeTargets();
      stage.dispose();
      quadGeo.dispose();
      cocPass.mat.dispose();
      bokehPass.mat.dispose();
    },
  };
}
