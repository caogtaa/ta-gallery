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
import tonemapLumaFragRaw from './core/tonemap-luma.frag.glsl?raw';
import fxaaFragRaw from './core/fxaa.frag.glsl?raw';

function resolveSearchSteps(tier: GlobalConstraints['qualityTier']): number {
  if (tier === 'low') return 4;
  if (tier === 'high') return 12;
  return 8;
}

export function createFxaaSmaaAaRuntime(): TechniqueRuntime {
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

  const tonemapLumaPass = makePass(tonemapLumaFragRaw, {
    uSceneColor: { value: null },
  });

  const fxaaPass = makePass(fxaaFragRaw, {
    uLdrLumaTex: { value: null },
    uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
    uAaMode: { value: 1 },
    uEdgeThreshold: { value: 0.125 },
    uEdgeThresholdMin: { value: 0.0312 },
    uSubpixQuality: { value: 0.75 },
    uSearchSteps: { value: 8 },
  });

  let hdrTarget: THREE.WebGLRenderTarget | null = null;
  let ldrLumaTarget: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;
  let activeSteps = 8;

  const params: Record<string, number | boolean | string> = {
    aaMode: '1',
    subpixQuality: 0.75,
    edgeThreshold: 0.125,
    edgeThresholdMin: 0.0312,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'aaMode',
      label: '抗锯齿模式',
      type: 'select',
      options: [
        { label: 'FXAA 3.11 Quality (单 Pass 抗锯齿)', value: '1' },
        { label: 'No AA (原始无抗锯齿对照)', value: '0' },
        { label: 'Edge Debug (边缘检测热力图)', value: '2' },
      ],
      defaultValue: '1',
    },
    { key: 'subpixQuality', label: '子像素平滑度 (高=平顺 / 低=保棋盘锐度)', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.75 },
    { key: 'edgeThreshold', label: '边缘对比度阈值 (越低越敏感)', type: 'number', min: 0.063, max: 0.25, step: 0.015, defaultValue: 0.125 },
    { key: 'edgeThresholdMin', label: '暗部最小触发阈值', type: 'number', min: 0.015, max: 0.085, step: 0.005, defaultValue: 0.0312 },
  ];

  const disposeTargets = () => {
    hdrTarget?.dispose();
    ldrLumaTarget?.dispose();
    hdrTarget = null;
    ldrLumaTarget = null;
  };

  return {
    id: 'post-processing/fxaa-smaa-aa',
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

      activeSteps = resolveSearchSteps(constraints.qualityTier);
      fxaaPass.mat.uniforms.uAaMode.value = parseInt(String(params.aaMode), 10);
      fxaaPass.mat.uniforms.uSubpixQuality.value = Number(params.subpixQuality);
      fxaaPass.mat.uniforms.uEdgeThreshold.value = Number(params.edgeThreshold);
      fxaaPass.mat.uniforms.uEdgeThresholdMin.value = Number(params.edgeThresholdMin);
      fxaaPass.mat.uniforms.uSearchSteps.value = activeSteps;
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect, _constraints: GlobalConstraints) => {
      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));

      if (!hdrTarget || rtW !== targetW || rtH !== targetH) {
        disposeTargets();
        const supportsFloat =
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float');

        // Strictly non-MSAA (samples: 0) so geometric aliasing is authentic before FXAA!
        hdrTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
          depthBuffer: true,
          stencilBuffer: false,
          samples: 0,
          type: supportsFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
        });

        // LinearFilter is MANDATORY for FXAA's single-tap subpixel bilinear fetch
        ldrLumaTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
          depthBuffer: false,
          stencilBuffer: false,
          samples: 0,
          type: THREE.UnsignedByteType,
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

      // Pass 1: Non-MSAA Linear HDR Scene Capture
      renderer.setRenderTarget(hdrTarget);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      // Pass 2: AgX Tonemap + Perceptual sRGB Luma -> Alpha (RGBA8)
      tonemapLumaPass.mat.uniforms.uSceneColor.value = hdrTarget.texture;
      renderer.setRenderTarget(ldrLumaTarget);
      renderer.render(tonemapLumaPass.scene, quadCam);

      // Pass 3: FXAA 3.11 Quality (Final Display Pass)
      fxaaPass.mat.uniforms.uLdrLumaTex.value = ldrLumaTarget!.texture;
      fxaaPass.mat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(fxaaPass.scene, quadCam);
    },
    getStats: (): RuntimeStats => {
      const hdrBw = (rtW * rtH * 8 * 2) / (1024 * 1024);
      const ldrBw = (rtW * rtH * 4 * 2) / (1024 * 1024);
      return {
        passes: 3,
        drawCalls: stage.meshes.length + 2,
        triangles: countGeometryTriangles(mainScene) + 4,
        activeRtCount: 2,
        estimatedRtBandwidthMb: Number((hdrBw + ldrBw).toFixed(2)),
        shadowMapRes: null,
        note: `FXAA 3.11 (${activeSteps} 步切线搜索)；重点观察右侧倾斜金属百叶的阶梯消除与棋盘格锐度取舍`,
      };
    },
    dispose: () => {
      disposeTargets();
      stage.dispose();
      quadGeo.dispose();
      tonemapLumaPass.mat.dispose();
      fxaaPass.mat.dispose();
    },
  };
}
