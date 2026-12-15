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
import bokehDofFragRaw from './core/bokeh-dof.frag.glsl?raw';
import pyramidFragRaw from './core/blur-pyramid.frag.glsl?raw';
import resolveFragRaw from './core/image-blur-resolve.frag.glsl?raw';

type BlurAlgorithm =
  | 'bokeh-dof'
  | 'dual-kawase'
  | 'kawase'
  | 'gaussian'
  | 'box'
  | 'bokeh'
  | 'tilt-shift'
  | 'iris'
  | 'grainy'
  | 'radial'
  | 'directional';

const MAX_PYRAMID_LEVELS = 5;

function makeRt(w: number, h: number, useFloat: boolean, withDepthTex = false): THREE.WebGLRenderTarget {
  const opts: THREE.RenderTargetOptions = {
    depthBuffer: withDepthTex,
    stencilBuffer: false,
    type: useFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  };
  if (withDepthTex) {
    const depthTexture = new THREE.DepthTexture(Math.max(1, w), Math.max(1, h));
    depthTexture.format = THREE.DepthFormat;
    depthTexture.type = THREE.UnsignedIntType;
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    opts.depthTexture = depthTexture;
  }
  return new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), opts);
}

function resolveSamples(tier: GlobalConstraints['qualityTier']): number {
  if (tier === 'low') return 16;
  if (tier === 'high') return 40;
  return 28;
}

export function createImageBlurRuntime(): TechniqueRuntime {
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

  const bokehDofPass = makePass(bokehDofFragRaw, {
    uColorCocTex: { value: null },
    uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
    uMaxBlurRadius: { value: 14.0 },
    uSampleCount: { value: 28 },
    uBokehHighlight: { value: 1.8 },
    uDebugMask: { value: 0.0 },
  });

  const pyramidPass = makePass(pyramidFragRaw, {
    uSrcTex: { value: null },
    uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
    uDirection: { value: new THREE.Vector2(1, 0) },
    uOffset: { value: 1.0 },
    uKernelMode: { value: 0 },
  });

  const resolvePass = makePass(resolveFragRaw, {
    uSrcTex: { value: null },
    uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
    uResolveMode: { value: 0 },
    uBlurRadius: { value: 14.0 },
    uSampleCount: { value: 28 },
    uFocusCenter: { value: 0.5 },
    uFocusArea: { value: 0.45 },
    uBlurAngleRad: { value: 0.45 },
    uDebugMask: { value: 0.0 },
  });

  let sceneTarget: THREE.WebGLRenderTarget | null = null;
  let cocTarget: THREE.WebGLRenderTarget | null = null;
  let pingTarget: THREE.WebGLRenderTarget | null = null;
  let pongTarget: THREE.WebGLRenderTarget | null = null;
  let pyramidTargets: THREE.WebGLRenderTarget[] = [];
  let rtW = 0;
  let rtH = 0;
  let activeSamples = 28;
  let lastPassCount = 3;
  let lastRtCount = 2;

  const params: Record<string, number | boolean | string> = {
    blurAlgorithm: 'bokeh-dof',
    blurRadius: 14.0,
    iterations: 3,
    focusDistance: 7.1,
    focusRange: 3.2,
    blurAngleDeg: 25,
    debugMask: false,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'blurAlgorithm',
      label: '图像模糊子类 (浅墨10种模糊 + 深度景深)',
      type: 'select',
      options: [
        { label: '物理深度散景景深 (Depth Bokeh DoF · 原案例合并)', value: 'bokeh-dof' },
        { label: '双重金字塔模糊 (Dual Kawase Blur · 移动端首选)', value: 'dual-kawase' },
        { label: 'Kawase 渐进迭代模糊 (Kawase Blur)', value: 'kawase' },
        { label: '分离轴高斯模糊 (Separable Gaussian Blur)', value: 'gaussian' },
        { label: '方框均值模糊 (Box Blur)', value: 'box' },
        { label: '全屏散景模糊 (Bokeh Blur)', value: 'bokeh' },
        { label: '移轴微缩模糊 (Tilt Shift Blur)', value: 'tilt-shift' },
        { label: '光圈聚焦模糊 (Iris Blur)', value: 'iris' },
        { label: '粒状噪点模糊 (Grainy Blur)', value: 'grainy' },
        { label: '径向速度线模糊 (Radial Blur)', value: 'radial' },
        { label: '方向线性模糊 (Directional Blur)', value: 'directional' },
      ],
      defaultValue: 'bokeh-dof',
    },
    { key: 'blurRadius', label: '模糊半径 / 强度', type: 'number', min: 1.0, max: 24.0, step: 0.5, defaultValue: 14.0 },
    { key: 'iterations', label: '迭代 / 金字塔层数 (多Pass类)', type: 'number', min: 1, max: 5, step: 1, defaultValue: 3 },
    { key: 'focusDistance', label: '焦平面距离 (Bokeh DoF)', type: 'number', min: 3.0, max: 18.0, step: 0.2, defaultValue: 7.1 },
    { key: 'focusRange', label: '景深/清晰区范围 (DoF/移轴/光圈)', type: 'number', min: 1.0, max: 8.0, step: 0.2, defaultValue: 3.2 },
    { key: 'blurAngleDeg', label: '方向角 (Directional Blur)', type: 'number', min: 0, max: 180, step: 5, defaultValue: 25 },
    { key: 'debugMask', label: 'CoC / 聚焦遮罩可视化', type: 'boolean', defaultValue: false },
  ];

  const disposeTargets = () => {
    sceneTarget?.depthTexture?.dispose();
    sceneTarget?.dispose();
    cocTarget?.dispose();
    pingTarget?.dispose();
    pongTarget?.dispose();
    pyramidTargets.forEach((t) => t.dispose());
    sceneTarget = null;
    cocTarget = null;
    pingTarget = null;
    pongTarget = null;
    pyramidTargets = [];
  };

  return {
    id: 'post-processing/image-blur',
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

      activeSamples = resolveSamples(constraints.qualityTier);
      const radius = Number(params.blurRadius);
      const focusRange = Number(params.focusRange);
      const debug = params.debugMask ? 1.0 : 0.0;

      cocPass.mat.uniforms.uFocusDistance.value = Number(params.focusDistance);
      cocPass.mat.uniforms.uFocusRange.value = focusRange;

      bokehDofPass.mat.uniforms.uMaxBlurRadius.value = radius;
      bokehDofPass.mat.uniforms.uSampleCount.value = activeSamples;
      bokehDofPass.mat.uniforms.uDebugMask.value = debug;

      resolvePass.mat.uniforms.uBlurRadius.value = radius;
      resolvePass.mat.uniforms.uSampleCount.value = activeSamples;
      resolvePass.mat.uniforms.uFocusArea.value = THREE.MathUtils.clamp((focusRange - 1.0) / 7.0, 0.08, 0.92);
      resolvePass.mat.uniforms.uBlurAngleRad.value = THREE.MathUtils.degToRad(Number(params.blurAngleDeg));
      resolvePass.mat.uniforms.uDebugMask.value = debug;
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect) => {
      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));

      if (!sceneTarget || rtW !== targetW || rtH !== targetH) {
        disposeTargets();
        const supportsFloat =
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float');
        sceneTarget = makeRt(targetW, targetH, supportsFloat, true);
        cocTarget = makeRt(targetW, targetH, supportsFloat, false);
        const halfW = Math.max(2, Math.floor(targetW / 2));
        const halfH = Math.max(2, Math.floor(targetH / 2));
        pingTarget = makeRt(halfW, halfH, supportsFloat, false);
        pongTarget = makeRt(halfW, halfH, supportsFloat, false);

        let mw = halfW;
        let mh = halfH;
        for (let i = 0; i < MAX_PYRAMID_LEVELS; i++) {
          pyramidTargets.push(makeRt(mw, mh, supportsFloat, false));
          mw = Math.max(2, Math.floor(mw / 2));
          mh = Math.max(2, Math.floor(mh / 2));
        }
        rtW = targetW;
        rtH = targetH;
      }

      for (const m of sceneMaterials) {
        m.uniforms.uCameraPos.value.copy(camera.position);
      }

      renderer.setScissorTest(false);

      // Pass 1: Linear HDR Scene + Depth
      renderer.setRenderTarget(sceneTarget);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      const algo = String(params.blurAlgorithm) as BlurAlgorithm;
      const iters = Math.max(1, Math.min(MAX_PYRAMID_LEVELS, Math.round(Number(params.iterations))));
      const radiusScale = Math.max(0.25, Number(params.blurRadius) / 8.0);

      const presentQuad = (passScene: THREE.Scene) => {
        renderer.setRenderTarget(null);
        renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
        renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
        renderer.setScissorTest(true);
        renderer.render(passScene, quadCam);
      };

      if (algo === 'bokeh-dof') {
        cocPass.mat.uniforms.uSceneColor.value = sceneTarget.texture;
        cocPass.mat.uniforms.uDepthTex.value = sceneTarget.depthTexture;
        cocPass.mat.uniforms.uNear.value = camera.near;
        cocPass.mat.uniforms.uFar.value = camera.far;
        renderer.setRenderTarget(cocTarget);
        renderer.render(cocPass.scene, quadCam);

        bokehDofPass.mat.uniforms.uColorCocTex.value = cocTarget!.texture;
        bokehDofPass.mat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
        presentQuad(bokehDofPass.scene);
        lastPassCount = 3;
        lastRtCount = 2;
        return;
      }

      if (algo === 'dual-kawase') {
        // Dual Kawase Downsample pyramid -> Upsample pyramid
        let src: THREE.WebGLRenderTarget = sceneTarget;
        for (let i = 0; i < iters; i++) {
          const dst = pyramidTargets[i];
          pyramidPass.mat.uniforms.uKernelMode.value = 3;
          pyramidPass.mat.uniforms.uSrcTex.value = src.texture;
          pyramidPass.mat.uniforms.uTexelSize.value.set(1 / src.width, 1 / src.height);
          pyramidPass.mat.uniforms.uOffset.value = 0.5 + radiusScale * 0.45;
          renderer.setRenderTarget(dst);
          renderer.render(pyramidPass.scene, quadCam);
          src = dst;
        }
        for (let i = iters - 2; i >= 0; i--) {
          const dst = pyramidTargets[i];
          pyramidPass.mat.uniforms.uKernelMode.value = 4;
          pyramidPass.mat.uniforms.uSrcTex.value = src.texture;
          pyramidPass.mat.uniforms.uTexelSize.value.set(1 / src.width, 1 / src.height);
          pyramidPass.mat.uniforms.uOffset.value = 0.5 + radiusScale * 0.45;
          renderer.setRenderTarget(dst);
          renderer.render(pyramidPass.scene, quadCam);
          src = dst;
        }
        resolvePass.mat.uniforms.uResolveMode.value = 0;
        resolvePass.mat.uniforms.uSrcTex.value = src.texture;
        resolvePass.mat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
        presentQuad(resolvePass.scene);
        lastPassCount = 1 + iters * 2;
        lastRtCount = 1 + iters;
        return;
      }

      if (algo === 'gaussian' || algo === 'box' || algo === 'kawase') {
        let src: THREE.WebGLRenderTarget = sceneTarget;
        let dst: THREE.WebGLRenderTarget = pingTarget!;
        let alt: THREE.WebGLRenderTarget = pongTarget!;
        let passes = 1;

        for (let i = 0; i < iters; i++) {
          if (algo === 'gaussian') {
            // Horizontal pass
            pyramidPass.mat.uniforms.uKernelMode.value = 0;
            pyramidPass.mat.uniforms.uSrcTex.value = src.texture;
            pyramidPass.mat.uniforms.uTexelSize.value.set(1 / src.width, 1 / src.height);
            pyramidPass.mat.uniforms.uDirection.value.set(1, 0);
            pyramidPass.mat.uniforms.uOffset.value = radiusScale * (1.0 + i * 0.45);
            renderer.setRenderTarget(dst);
            renderer.render(pyramidPass.scene, quadCam);

            // Vertical pass
            pyramidPass.mat.uniforms.uSrcTex.value = dst.texture;
            pyramidPass.mat.uniforms.uTexelSize.value.set(1 / dst.width, 1 / dst.height);
            pyramidPass.mat.uniforms.uDirection.value.set(0, 1);
            renderer.setRenderTarget(alt);
            renderer.render(pyramidPass.scene, quadCam);
            src = alt;
            passes += 2;
          } else {
            pyramidPass.mat.uniforms.uKernelMode.value = algo === 'box' ? 1 : 2;
            pyramidPass.mat.uniforms.uSrcTex.value = src.texture;
            pyramidPass.mat.uniforms.uTexelSize.value.set(1 / src.width, 1 / src.height);
            pyramidPass.mat.uniforms.uOffset.value = algo === 'kawase' ? (i + 1) * radiusScale : radiusScale * 1.15;
            renderer.setRenderTarget(dst);
            renderer.render(pyramidPass.scene, quadCam);
            src = dst;
            const swap = dst;
            dst = alt;
            alt = swap;
            passes += 1;
          }
        }

        resolvePass.mat.uniforms.uResolveMode.value = 0;
        resolvePass.mat.uniforms.uSrcTex.value = src.texture;
        resolvePass.mat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
        presentQuad(resolvePass.scene);
        lastPassCount = passes + 1;
        lastRtCount = 3;
        return;
      }

      // Single-pass analytical / stylistic blurs (Bokeh / Tilt Shift / Iris / Grainy / Radial / Directional)
      const modeMap: Record<string, number> = {
        bokeh: 1,
        'tilt-shift': 2,
        iris: 3,
        grainy: 4,
        radial: 5,
        directional: 6,
      };
      resolvePass.mat.uniforms.uResolveMode.value = modeMap[algo] ?? 1;
      resolvePass.mat.uniforms.uSrcTex.value = sceneTarget.texture;
      resolvePass.mat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
      presentQuad(resolvePass.scene);
      lastPassCount = 2;
      lastRtCount = 1;
    },
    getStats: (): RuntimeStats => {
      const bw = Number(((rtW * rtH * 8 * (1 + lastPassCount * 0.55)) / (1024 * 1024)).toFixed(2));
      return {
        passes: lastPassCount,
        drawCalls: stage.meshes.length + lastPassCount - 1,
        triangles: countGeometryTriangles(mainScene) + (lastPassCount - 1) * 2,
        activeRtCount: lastRtCount,
        estimatedRtBandwidthMb: bw,
        shadowMapRes: null,
        note: `当前子类：${String(params.blurAlgorithm)}（11 种实时模糊与景深统一对比；Unity 移植直接参考 X-PostProcessing-Library）`,
      };
    },
    dispose: () => {
      disposeTargets();
      stage.dispose();
      quadGeo.dispose();
      cocPass.mat.dispose();
      bokehDofPass.mat.dispose();
      pyramidPass.mat.dispose();
      resolvePass.mat.dispose();
    },
  };
}
