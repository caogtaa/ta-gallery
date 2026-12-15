import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  bakeGalleryEnvironmentCube,
  buildGiGalleryScene,
  computeGallerySH9Coefficients,
  GI_PROBE_POS,
  GI_ROOM_MAX,
  GI_ROOM_MIN,
} from '@shared/scenes/gi-gallery';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import fullscreenVertSrc from './core/fullscreen.vert.glsl?raw';
import gbufVertSrc from './core/gbuffer.vert.glsl?raw';
import gbufFragSrc from './core/gbuffer.frag.glsl?raw';
import hizDownsampleFragSrc from './core/hiz-downsample.frag.glsl?raw';
import ssrTraceFragSrc from './core/ssr-trace.frag.glsl?raw';

// 5-level Power-of-Two Min-Z Hi-Z pyramid sizes (eliminates odd-size coverage leaks & WebGL2 feedback loops)
const HIZ_LEVELS: ReadonlyArray<[number, number]> = [
  [512, 256],
  [256, 128],
  [128, 64],
  [64, 32],
  [32, 16],
];

export function createScreenSpaceReflectionsRuntime(): TechniqueRuntime {
  const gbufScene = new THREE.Scene();
  gbufScene.background = new THREE.Color('#0c1018');

  const params: Record<string, number | boolean | string> = {
    traceMode: '1', // 1 = Hi-Z Cell-Skipping, 0 = Linear Raymarch
    maxSteps: 36,
    thickness: 0.55,
    maxRoughness: 0.58,
    ssrStrength: 1.05,
    debugView: '0',
  };

  let envCubeRT: THREE.WebGLCubeRenderTarget | null = null;
  let lastBakedAz = 9999;
  let lastBakedEl = 9999;

  // Offscreen MRT G-Buffer (resized dynamically to match active viewport pixel dimensions)
  let gbufRT: THREE.WebGLRenderTarget | null = null;
  let gbufW = 0;
  let gbufH = 0;

  // 5-level Hi-Z Linear Min-Z Pyramid RTs (created lazily once float extensions are activated)
  let hizRTs: THREE.WebGLRenderTarget[] = [];

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const hizMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: hizDownsampleFragSrc,
    uniforms: {
      uSrcDepthTex: { value: null },
      uSrcTexelSize: { value: new THREE.Vector2(1 / 1024, 1 / 512) },
      uIsBasePass: { value: 1 },
      uNear: { value: 0.1 },
      uFar: { value: 100.0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const hizScene = new THREE.Scene();
  hizScene.add(new THREE.Mesh(quadGeo, hizMat));

  const ssrMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: ssrTraceFragSrc,
    uniforms: {
      uLitColorTex: { value: null },
      uNormalRoughTex: { value: null },
      uAlbedoTex: { value: null },
      uDepthTex: { value: null },
      uEnvCube: { value: null },
      uHiZ0: { value: null },
      uHiZ1: { value: null },
      uHiZ2: { value: null },
      uHiZ3: { value: null },
      uHiZ4: { value: null },
      uProjMatrix: { value: new THREE.Matrix4() },
      uInvProjMatrix: { value: new THREE.Matrix4() },
      uInvViewMatrix: { value: new THREE.Matrix4() },
      uHiZBaseSize: { value: new THREE.Vector2(HIZ_LEVELS[0][0], HIZ_LEVELS[0][1]) },
      uFullTexelSize: { value: new THREE.Vector2(1 / 1024, 1 / 512) },
      uNear: { value: 0.1 },
      uFar: { value: 100.0 },
      uProbePos: { value: GI_PROBE_POS.clone() },
      uBoxMin: { value: GI_ROOM_MIN.clone() },
      uBoxMax: { value: GI_ROOM_MAX.clone() },
      uMaxCubeMip: { value: 6.0 },
      uTraceMode: { value: 1 },
      uMaxSteps: { value: 36 },
      uThickness: { value: 0.55 },
      uMaxRoughness: { value: 0.58 },
      uSsrStrength: { value: 1.05 },
      uDebugView: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const ssrScene = new THREE.Scene();
  ssrScene.add(new THREE.Mesh(quadGeo, ssrMat));

  const initSH = () => Array.from({ length: 9 }, () => new THREE.Vector3());
  const shLeft = initSH();
  const shRight = initSH();

  const gbufMats: THREE.RawShaderMaterial[] = [];

  const gallery = buildGiGalleryScene(({ baseColor, roughness, metalness, emissive, isFloor }) => {
    const mat = createRawGLSL3Material({
      vertexShader: gbufVertSrc,
      fragmentShader: gbufFragSrc,
      uniforms: {
        uFloorTex: { value: null },
        uCameraPos: { value: new THREE.Vector3() },
        uLightDir: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
        uBaseColor: { value: baseColor.clone() },
        uEmissive: { value: emissive.clone() },
        uRoughness: { value: roughness },
        uMetalness: { value: metalness },
        uIsFloor: { value: isFloor ? 1 : 0 },
        uSHLeft: { value: shLeft },
        uSHRight: { value: shRight },
      },
    });
    gbufMats.push(mat);
    return mat;
  });

  for (const m of gbufMats) {
    m.uniforms.uFloorTex.value = gallery.floorTileTex;
  }
  gbufScene.add(gallery.group);

  const probeLeftPos = new THREE.Vector3(-4.2, 2.2, -0.5);
  const probeRightPos = new THREE.Vector3(4.2, 2.2, -0.5);
  const latestLightDir = new THREE.Vector3(0.5, 0.7, 0.5).normalize();

  const savedViewport = new THREE.Vector4();
  const savedScissor = new THREE.Vector4();

  function ensureOffscreenTargets(renderer: THREE.WebGLRenderer, width: number, height: number) {
    renderer.extensions.get('EXT_color_buffer_float');
    renderer.extensions.get('OES_texture_float_linear');

    const w = Math.max(64, Math.min(1440, Math.round(width)));
    const h = Math.max(64, Math.min(900, Math.round(height)));

    if (!gbufRT || gbufW !== w || gbufH !== h) {
      gbufRT?.dispose();
      const depthTex = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      depthTex.minFilter = THREE.NearestFilter;
      depthTex.magFilter = THREE.NearestFilter;
      depthTex.wrapS = THREE.ClampToEdgeWrapping;
      depthTex.wrapT = THREE.ClampToEdgeWrapping;

      gbufRT = new THREE.WebGLRenderTarget(w, h, {
        count: 3, // MRT: 0=LitColor+Metal, 1=ViewNormal+Roughness, 2=Albedo
        format: THREE.RGBAFormat,
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: false,
        depthBuffer: true,
        stencilBuffer: false,
        depthTexture: depthTex,
      });
      gbufW = w;
      gbufH = h;
    }

    if (hizRTs.length === 0) {
      hizRTs = HIZ_LEVELS.map(
        ([lw, lh]) =>
          new THREE.WebGLRenderTarget(lw, lh, {
            format: THREE.RGBAFormat,
            type: THREE.HalfFloatType,
            minFilter: THREE.NearestFilter,
            magFilter: THREE.NearestFilter,
            wrapS: THREE.ClampToEdgeWrapping,
            wrapT: THREE.ClampToEdgeWrapping,
            generateMipmaps: false,
            depthBuffer: false,
            stencilBuffer: false,
          })
      );
      ssrMat.uniforms.uHiZ0.value = hizRTs[0].texture;
      ssrMat.uniforms.uHiZ1.value = hizRTs[1].texture;
      ssrMat.uniforms.uHiZ2.value = hizRTs[2].texture;
      ssrMat.uniforms.uHiZ3.value = hizRTs[3].texture;
      ssrMat.uniforms.uHiZ4.value = hizRTs[4].texture;
    }
  }

  return {
    id: 'gi-reflections/screen-space-reflections',
    inputScenes: [gbufScene],

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'traceMode',
          label: '光线步进模式',
          type: 'select',
          options: [
            { label: 'Hi-Z 深度金字塔跳步加速 (推荐)', value: '1' },
            { label: '均匀线性步进 (Linear Raymarch 对照)', value: '0' },
          ],
          defaultValue: '1',
        },
        {
          key: 'debugView',
          label: '视图诊断',
          type: 'select',
          options: [
            { label: '完整合成 (SSR + 盒投影兜底)', value: '0' },
            { label: '仅屏幕空间反射层 (验证动态球倒影)', value: '1' },
            { label: '步进次数热力图 (蓝=少步 红=满步)', value: '2' },
          ],
          defaultValue: '0',
        },
        { key: 'maxSteps', label: '最大步进次数', type: 'number', min: 12, max: 56, step: 4, defaultValue: 36 },
        { key: 'thickness', label: '深度命中厚度阈值 (m)', type: 'number', min: 0.15, max: 1.4, step: 0.05, defaultValue: 0.55 },
        { key: 'maxRoughness', label: 'SSR 粗糙度淡出上限', type: 'number', min: 0.2, max: 0.85, step: 0.05, defaultValue: 0.58 },
        { key: 'ssrStrength', label: '反射强度', type: 'number', min: 0.3, max: 1.8, step: 0.05, defaultValue: 1.05 },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const { lightDir, orbPos, orbColor } = gallery.updateDynamicObjects(elapsedSeconds, constraints);
      latestLightDir.copy(lightDir);

      const leftCoeffs = computeGallerySH9Coefficients(probeLeftPos, lightDir, orbPos, orbColor, true);
      const rightCoeffs = computeGallerySH9Coefficients(probeRightPos, lightDir, orbPos, orbColor, true);
      for (let i = 0; i < 9; i++) {
        shLeft[i].copy(leftCoeffs[i]);
        shRight[i].copy(rightCoeffs[i]);
      }

      for (const m of gbufMats) {
        m.uniforms.uLightDir.value.copy(lightDir);
      }

      ssrMat.uniforms.uTraceMode.value = Number(params.traceMode);
      ssrMat.uniforms.uMaxSteps.value = Number(params.maxSteps);
      ssrMat.uniforms.uThickness.value = Number(params.thickness);
      ssrMat.uniforms.uMaxRoughness.value = Number(params.maxRoughness);
      ssrMat.uniforms.uSsrStrength.value = Number(params.ssrStrength);
      ssrMat.uniforms.uDebugView.value = Number(params.debugView);
    },

    prepareFrame(renderer: THREE.WebGLRenderer, constraints: GlobalConstraints) {
      if (!envCubeRT || lastBakedAz !== constraints.lightAzimuthDeg || lastBakedEl !== constraints.lightElevationDeg) {
        envCubeRT?.dispose();
        envCubeRT = bakeGalleryEnvironmentCube(renderer, latestLightDir, 128);
        lastBakedAz = constraints.lightAzimuthDeg;
        lastBakedEl = constraints.lightElevationDeg;
        ssrMat.uniforms.uEnvCube.value = envCubeRT.texture;
      }
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const dpr = renderer.getPixelRatio();
      ensureOffscreenTargets(renderer, vp.width * dpr, vp.height * dpr);
      if (!gbufRT || hizRTs.length < 5) return;

      // Save parent viewport & scissor (crucial for Split-Curtain & Side-by-Side modes!)
      const prevScissorTest = renderer.getScissorTest();
      renderer.getViewport(savedViewport);
      renderer.getScissor(savedScissor);

      for (const m of gbufMats) {
        m.uniforms.uCameraPos.value.copy(camera.position);
      }

      // Pass 1: Render WebGL2 MRT G-Buffer (NOTE: NEVER call setViewport after setRenderTarget!)
      renderer.setScissorTest(false);
      renderer.setRenderTarget(gbufRT);
      renderer.clear(true, true, false);
      renderer.render(gbufScene, camera);

      // Pass 2: Build 5-level Conservative Min-Z Hi-Z Linear Depth Pyramid (only needed when Hi-Z mode active)
      if (Number(params.traceMode) === 1) {
        hizMat.uniforms.uNear.value = camera.near;
        hizMat.uniforms.uFar.value = camera.far;

        // Level 0 (512x256): linearize + conservative 2x2 min from full-res DepthTexture
        hizMat.uniforms.uIsBasePass.value = 1;
        hizMat.uniforms.uSrcDepthTex.value = gbufRT.depthTexture;
        hizMat.uniforms.uSrcTexelSize.value.set(1 / gbufW, 1 / gbufH);
        renderer.setRenderTarget(hizRTs[0]);
        renderer.render(hizScene, orthoCam);

        // Levels 1..4 (256x128 -> 32x16): strict 2:1 POT min reduction
        hizMat.uniforms.uIsBasePass.value = 0;
        for (let lvl = 1; lvl < hizRTs.length; lvl++) {
          hizMat.uniforms.uSrcDepthTex.value = hizRTs[lvl - 1].texture;
          hizMat.uniforms.uSrcTexelSize.value.set(1 / HIZ_LEVELS[lvl - 1][0], 1 / HIZ_LEVELS[lvl - 1][1]);
          renderer.setRenderTarget(hizRTs[lvl]);
          renderer.render(hizScene, orthoCam);
        }
      }

      // Pass 3: Screen-Space Raymarch + Box-Projected Cubemap Fallback Composite directly to screen viewport
      renderer.setRenderTarget(null);
      renderer.setViewport(savedViewport);
      renderer.setScissor(savedScissor);
      renderer.setScissorTest(prevScissorTest);

      ssrMat.uniforms.uLitColorTex.value = gbufRT.textures[0];
      ssrMat.uniforms.uNormalRoughTex.value = gbufRT.textures[1];
      ssrMat.uniforms.uAlbedoTex.value = gbufRT.textures[2];
      ssrMat.uniforms.uDepthTex.value = gbufRT.depthTexture;
      ssrMat.uniforms.uProjMatrix.value.copy(camera.projectionMatrix);
      ssrMat.uniforms.uInvProjMatrix.value.copy(camera.projectionMatrixInverse);
      ssrMat.uniforms.uInvViewMatrix.value.copy(camera.matrixWorld);
      ssrMat.uniforms.uFullTexelSize.value.set(1 / gbufW, 1 / gbufH);
      ssrMat.uniforms.uNear.value = camera.near;
      ssrMat.uniforms.uFar.value = camera.far;

      renderer.render(ssrScene, orthoCam);
    },

    getStats(): RuntimeStats {
      const isHiZ = Number(params.traceMode) === 1;
      const gbufMb = (gbufW * gbufH * (8 * 3 + 4)) / (1024 * 1024); // 3x RGBA16F + D32
      const hizMb = isHiZ ? ((512 * 256 * 1.33 * 8) / (1024 * 1024)) : 0;
      return {
        passes: isHiZ ? 7 : 2, // G-Buffer + 5 Hi-Z mips + SSR composite
        drawCalls: gallery.objects.length + (isHiZ ? 6 : 1),
        triangles: 14800,
        activeRtCount: isHiZ ? 8 : 3,
        estimatedRtBandwidthMb: Number((gbufMb * 1.8 + hizMb).toFixed(1)),
        shadowMapRes: null,
        note: isHiZ
          ? `Hi-Z 5级 Min-Z 跳步加速 (${params.maxSteps}步) + 盒投影兜底 · 动态反射移动发光球与雕塑`
          : `Linear 均匀步进对照组 (${params.maxSteps}步) · 切换热力图对比步进开销`,
      };
    },

    dispose() {
      envCubeRT?.dispose();
      gbufRT?.dispose();
      for (const rt of hizRTs) rt.dispose();
      quadGeo.dispose();
      hizMat.dispose();
      ssrMat.dispose();
      gallery.dispose();
    },
  };
}
