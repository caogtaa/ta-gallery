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
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import fsVertRaw from './core/fullscreen.vert.glsl?raw';
import aoFragRaw from './core/ssao-gtao.frag.glsl?raw';
import blurFragRaw from './core/bilateral-blur.frag.glsl?raw';
import compFragRaw from './core/ao-composite.frag.glsl?raw';

function resolveQuality(tier: GlobalConstraints['qualityTier']): { slices: number; steps: number; aoScale: number } {
  if (tier === 'low') return { slices: 2, steps: 2, aoScale: 0.5 };
  if (tier === 'high') return { slices: 4, steps: 4, aoScale: 1.0 };
  return { slices: 3, steps: 3, aoScale: 0.75 };
}

export function createSsaoGtaoRuntime(): TechniqueRuntime {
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

  const normalOverrideMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: POST_STAGE_NORMAL_VERT,
    fragmentShader: POST_STAGE_NORMAL_FRAG,
  });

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

  const aoPass = makePass(aoFragRaw, {
    uDepthTex: { value: null },
    uNormalTex: { value: null },
    uProjection: { value: new THREE.Matrix4() },
    uInvProjection: { value: new THREE.Matrix4() },
    uProjScale: { value: new THREE.Vector2(1, 1) },
    uInvResolution: { value: new THREE.Vector2(1 / 640, 1 / 480) },
    uAoMode: { value: 0 },
    uRadius: { value: 0.85 },
    uIntensity: { value: 1.55 },
    uBias: { value: 0.025 },
    uSliceCount: { value: 3 },
    uStepCount: { value: 3 },
  });

  const blurPass = makePass(blurFragRaw, {
    uAoTex: { value: null },
    uDepthTex: { value: null },
    uNormalTex: { value: null },
    uInvProjection: { value: new THREE.Matrix4() },
    uBlurDir: { value: new THREE.Vector2(1 / 640, 0) },
    uDepthSigma: { value: 0.35 },
  });

  const compPass = makePass(compFragRaw, {
    uSceneColor: { value: null },
    uAoTex: { value: null },
    uDirectProtect: { value: 1.0 },
    uDebugAoOnly: { value: 0.0 },
  });

  let sceneTarget: THREE.WebGLRenderTarget | null = null;
  let normalTarget: THREE.WebGLRenderTarget | null = null;
  let aoRawTarget: THREE.WebGLRenderTarget | null = null;
  let aoBlurHTarget: THREE.WebGLRenderTarget | null = null;
  let aoBlurVTarget: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;
  let aoW = 0;
  let aoH = 0;
  let activeTier: GlobalConstraints['qualityTier'] = 'medium';

  const params: Record<string, number | boolean | string> = {
    aoMode: '0',
    radius: 0.85,
    intensity: 1.55,
    bias: 0.025,
    enableBlur: true,
    debugAoOnly: false,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'aoMode',
      label: 'AO 算法 (对比质量与效率)',
      type: 'select',
      options: [
        { label: 'GTAO (地平线积分 · 推荐)', value: '0' },
        { label: 'Classic SSAO (传统随机半球)', value: '1' },
      ],
      defaultValue: '0',
    },
    { key: 'radius', label: '空间探测半径 (米)', type: 'number', min: 0.25, max: 1.8, step: 0.05, defaultValue: 0.85 },
    { key: 'intensity', label: '遮蔽对比强度', type: 'number', min: 0.5, max: 3.0, step: 0.1, defaultValue: 1.55 },
    { key: 'bias', label: '防自遮挡偏移 (Bias)', type: 'number', min: 0.005, max: 0.08, step: 0.005, defaultValue: 0.025 },
    { key: 'enableBlur', label: '开启深度法线双边降噪', type: 'boolean', defaultValue: true },
    { key: 'debugAoOnly', label: '纯 AO 遮蔽通道调试', type: 'boolean', defaultValue: false },
  ];

  const disposeTargets = () => {
    sceneTarget?.depthTexture?.dispose();
    sceneTarget?.dispose();
    normalTarget?.dispose();
    aoRawTarget?.dispose();
    aoBlurHTarget?.dispose();
    aoBlurVTarget?.dispose();
    sceneTarget = null;
    normalTarget = null;
    aoRawTarget = null;
    aoBlurHTarget = null;
    aoBlurVTarget = null;
  };

  return {
    id: 'post-processing/ssao-gtao',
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

      activeTier = constraints.qualityTier;
      const q = resolveQuality(activeTier);
      aoPass.mat.uniforms.uAoMode.value = parseInt(String(params.aoMode), 10);
      aoPass.mat.uniforms.uRadius.value = Number(params.radius);
      aoPass.mat.uniforms.uIntensity.value = Number(params.intensity);
      aoPass.mat.uniforms.uBias.value = Number(params.bias);
      aoPass.mat.uniforms.uSliceCount.value = q.slices;
      aoPass.mat.uniforms.uStepCount.value = q.steps;

      compPass.mat.uniforms.uDebugAoOnly.value = params.debugAoOnly ? 1.0 : 0.0;
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect, constraints: GlobalConstraints) => {
      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));
      const q = resolveQuality(constraints.qualityTier);
      const wantAoW = Math.max(2, Math.floor(targetW * q.aoScale));
      const wantAoH = Math.max(2, Math.floor(targetH * q.aoScale));

      if (!sceneTarget || rtW !== targetW || rtH !== targetH || aoW !== wantAoW || aoH !== wantAoH) {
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

        normalTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
          depthBuffer: true,
          stencilBuffer: false,
          type: THREE.UnsignedByteType,
          minFilter: THREE.NearestFilter,
          magFilter: THREE.NearestFilter,
        });

        const makeAoRt = () =>
          new THREE.WebGLRenderTarget(wantAoW, wantAoH, {
            depthBuffer: false,
            stencilBuffer: false,
            type: THREE.UnsignedByteType,
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
          });

        aoRawTarget = makeAoRt();
        aoBlurHTarget = makeAoRt();
        aoBlurVTarget = makeAoRt();
        rtW = targetW;
        rtH = targetH;
        aoW = wantAoW;
        aoH = wantAoH;
      }

      for (const m of sceneMaterials) {
        m.uniforms.uCameraPos.value.copy(camera.position);
      }

      renderer.setScissorTest(false);

      // Pass 1: HDR Color + Depth Texture
      renderer.setRenderTarget(sceneTarget);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      // Pass 2: View-Space Normal Prepass
      const prevOverride = mainScene.overrideMaterial;
      mainScene.overrideMaterial = normalOverrideMat;
      renderer.setRenderTarget(normalTarget);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);
      mainScene.overrideMaterial = prevOverride;

      // Pass 3: GTAO / Classic SSAO Raw Pass
      const proj = camera.projectionMatrix;
      const invProj = camera.projectionMatrixInverse;
      aoPass.mat.uniforms.uDepthTex.value = sceneTarget.depthTexture;
      aoPass.mat.uniforms.uNormalTex.value = normalTarget!.texture;
      aoPass.mat.uniforms.uProjection.value.copy(proj);
      aoPass.mat.uniforms.uInvProjection.value.copy(invProj);
      aoPass.mat.uniforms.uProjScale.value.set(proj.elements[0] * 0.5, proj.elements[5] * 0.5);
      aoPass.mat.uniforms.uInvResolution.value.set(1 / aoW, 1 / aoH);

      renderer.setRenderTarget(aoRawTarget);
      renderer.render(aoPass.scene, quadCam);

      let finalAoTex: THREE.Texture = aoRawTarget!.texture;

      if (params.enableBlur) {
        // Pass 4: Horizontal Cross-Bilateral Blur
        blurPass.mat.uniforms.uAoTex.value = aoRawTarget!.texture;
        blurPass.mat.uniforms.uDepthTex.value = sceneTarget.depthTexture;
        blurPass.mat.uniforms.uNormalTex.value = normalTarget!.texture;
        blurPass.mat.uniforms.uInvProjection.value.copy(invProj);
        blurPass.mat.uniforms.uBlurDir.value.set(1 / aoW, 0);
        renderer.setRenderTarget(aoBlurHTarget);
        renderer.render(blurPass.scene, quadCam);

        // Pass 5: Vertical Cross-Bilateral Blur
        blurPass.mat.uniforms.uAoTex.value = aoBlurHTarget!.texture;
        blurPass.mat.uniforms.uBlurDir.value.set(0, 1 / aoH);
        renderer.setRenderTarget(aoBlurVTarget);
        renderer.render(blurPass.scene, quadCam);

        finalAoTex = aoBlurVTarget!.texture;
      }

      // Pass 6: Composite + AgX Tonemapping
      compPass.mat.uniforms.uSceneColor.value = sceneTarget.texture;
      compPass.mat.uniforms.uAoTex.value = finalAoTex;
      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(compPass.scene, quadCam);
    },
    getStats: (): RuntimeStats => {
      const blurOn = Boolean(params.enableBlur);
      const q = resolveQuality(activeTier);
      const fullBw = (rtW * rtH * (8 + 4 + 4)) / (1024 * 1024);
      const aoBw = (aoW * aoH * (blurOn ? 6 : 2)) / (1024 * 1024);
      const modeName = String(params.aoMode) === '0' ? `GTAO (${q.slices}×${q.steps}×2 taps)` : `SSAO (${q.slices * 4} taps)`;
      return {
        passes: blurOn ? 6 : 4,
        drawCalls: stage.meshes.length * 2 + (blurOn ? 4 : 2),
        triangles: countGeometryTriangles(mainScene) * 2 + (blurOn ? 8 : 4),
        activeRtCount: blurOn ? 5 : 3,
        estimatedRtBandwidthMb: Number((fullBw + aoBw).toFixed(2)),
        shadowMapRes: null,
        note: `${modeName} @ ${Math.round(q.aoScale * 100)}% 分辨率；观察左侧石膏墙角与球体堆叠的接触阴影`,
      };
    },
    dispose: () => {
      disposeTargets();
      stage.dispose();
      normalOverrideMat.dispose();
      quadGeo.dispose();
      aoPass.mat.dispose();
      blurPass.mat.dispose();
      compPass.mat.dispose();
    },
  };
}
