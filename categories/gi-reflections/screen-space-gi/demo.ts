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
import ssgiTraceFragSrc from './core/ssgi-trace.frag.glsl?raw';
import ssgiDenoiseFragSrc from './core/ssgi-denoise.frag.glsl?raw';
import ssgiCompositeFragSrc from './core/ssgi-composite.frag.glsl?raw';

export function createScreenSpaceGiRuntime(): TechniqueRuntime {
  const gbufScene = new THREE.Scene();
  gbufScene.background = new THREE.Color('#0c1018');

  const params: Record<string, number | boolean | string> = {
    debugMode: '0',
    rayCount: 6,
    stepsPerRay: 8,
    radius: 4.4,
    bounceIntensity: 1.85,
    fallbackMix: 0.28,
  };

  let envCubeRT: THREE.WebGLCubeRenderTarget | null = null;
  let lastBakedAz = 9999;
  let lastBakedEl = 9999;

  // Full-res MRT G-Buffer + Half-res SSGI Trace & Ping-Pong Bilateral Denoise RTs
  let gbufRT: THREE.WebGLRenderTarget | null = null;
  let ssgiRawRT: THREE.WebGLRenderTarget | null = null;
  let ssgiTempRT: THREE.WebGLRenderTarget | null = null;
  let ssgiDenoisedRT: THREE.WebGLRenderTarget | null = null;
  let gbufW = 0;
  let gbufH = 0;
  let halfW = 0;
  let halfH = 0;

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const traceMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: ssgiTraceFragSrc,
    uniforms: {
      uDirectLitTex: { value: null },
      uNormalRoughTex: { value: null },
      uDepthTex: { value: null },
      uProjMatrix: { value: new THREE.Matrix4() },
      uInvProjMatrix: { value: new THREE.Matrix4() },
      uNear: { value: 0.1 },
      uFar: { value: 100.0 },
      uRayCount: { value: 6 },
      uStepsPerRay: { value: 8 },
      uRadius: { value: 4.4 },
      uThickness: { value: 0.95 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const traceScene = new THREE.Scene();
  traceScene.add(new THREE.Mesh(quadGeo, traceMat));

  const denoiseMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: ssgiDenoiseFragSrc,
    uniforms: {
      uSsgiTex: { value: null },
      uNormalRoughTex: { value: null },
      uDepthTex: { value: null },
      uTexelStep: { value: new THREE.Vector2(1 / 512, 0) },
      uNear: { value: 0.1 },
      uFar: { value: 100.0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const denoiseScene = new THREE.Scene();
  denoiseScene.add(new THREE.Mesh(quadGeo, denoiseMat));

  const initSH = () => Array.from({ length: 9 }, () => new THREE.Vector3());
  const shLeft = initSH();
  const shRight = initSH();

  const compositeMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: ssgiCompositeFragSrc,
    uniforms: {
      uDirectLitTex: { value: null },
      uNormalRoughTex: { value: null },
      uAlbedoTex: { value: null },
      uDepthTex: { value: null },
      uSsgiDenoisedTex: { value: null },
      uEnvCube: { value: null },
      uInvProjMatrix: { value: new THREE.Matrix4() },
      uInvViewMatrix: { value: new THREE.Matrix4() },
      uHalfTexelSize: { value: new THREE.Vector2(1 / 512, 1 / 256) },
      uNear: { value: 0.1 },
      uFar: { value: 100.0 },
      uProbePos: { value: GI_PROBE_POS.clone() },
      uBoxMin: { value: GI_ROOM_MIN.clone() },
      uBoxMax: { value: GI_ROOM_MAX.clone() },
      uMaxCubeMip: { value: 6.0 },
      uSHLeft: { value: shLeft },
      uSHRight: { value: shRight },
      uBounceIntensity: { value: 1.85 },
      uFallbackMix: { value: 0.28 },
      uDebugMode: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const compositeScene = new THREE.Scene();
  compositeScene.add(new THREE.Mesh(quadGeo, compositeMat));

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

  function ensureRenderTargets(renderer: THREE.WebGLRenderer, width: number, height: number) {
    renderer.extensions.get('EXT_color_buffer_float');
    renderer.extensions.get('OES_texture_float_linear');

    const w = Math.max(64, Math.min(1440, Math.round(width)));
    const h = Math.max(64, Math.min(900, Math.round(height)));
    const hw = Math.max(32, Math.floor(w * 0.5));
    const hh = Math.max(32, Math.floor(h * 0.5));

    if (!gbufRT || gbufW !== w || gbufH !== h) {
      gbufRT?.dispose();
      ssgiRawRT?.dispose();
      ssgiTempRT?.dispose();
      ssgiDenoisedRT?.dispose();

      const depthTex = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      depthTex.minFilter = THREE.NearestFilter;
      depthTex.magFilter = THREE.NearestFilter;
      depthTex.wrapS = THREE.ClampToEdgeWrapping;
      depthTex.wrapT = THREE.ClampToEdgeWrapping;

      gbufRT = new THREE.WebGLRenderTarget(w, h, {
        count: 3, // MRT: 0=DirectLit+Emissive+Metal, 1=ViewNormal+Roughness, 2=Albedo
        format: THREE.RGBAFormat,
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: false,
        depthBuffer: true,
        stencilBuffer: false,
        depthTexture: depthTex,
      });

      const halfOpts: THREE.RenderTargetOptions = {
        format: THREE.RGBAFormat,
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        generateMipmaps: false,
        depthBuffer: false,
        stencilBuffer: false,
      };
      ssgiRawRT = new THREE.WebGLRenderTarget(hw, hh, halfOpts);
      ssgiTempRT = new THREE.WebGLRenderTarget(hw, hh, halfOpts);
      ssgiDenoisedRT = new THREE.WebGLRenderTarget(hw, hh, halfOpts);

      gbufW = w;
      gbufH = h;
      halfW = hw;
      halfH = hh;
    }
  }

  return {
    id: 'gi-reflections/screen-space-gi',
    inputScenes: [gbufScene],

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'debugMode',
          label: '视图诊断',
          type: 'select',
          options: [
            { label: '完整合成 (Direct + SSGI 漫反射反弹 + Contact AO)', value: '0' },
            { label: '仅间接光反弹通道 (观察红蓝溢色与动态橙球辉光)', value: '1' },
            { label: '对照组：仅直接光 (关闭 SSGI 对比)', value: '2' },
            { label: '仅统一接触环境光遮蔽 (Contact AO)', value: '3' },
          ],
          defaultValue: '0',
        },
        { key: 'rayCount', label: '半分辨率射线数 (Rays/px)', type: 'number', min: 4, max: 8, step: 1, defaultValue: 6 },
        { key: 'stepsPerRay', label: '每射线步数', type: 'number', min: 5, max: 10, step: 1, defaultValue: 8 },
        { key: 'radius', label: '间接光采样半径 (m)', type: 'number', min: 2.0, max: 6.5, step: 0.25, defaultValue: 4.4 },
        { key: 'bounceIntensity', label: '间接反弹强度', type: 'number', min: 0.4, max: 3.0, step: 0.05, defaultValue: 1.85 },
        { key: 'fallbackMix', label: 'L2 SH 屏幕外兜底比例', type: 'number', min: 0.0, max: 0.8, step: 0.05, defaultValue: 0.28 },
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

      // Static walls SH fallback (exclude dynamic orb so dynamic bounce comes strictly from real-time SSGI!)
      const leftCoeffs = computeGallerySH9Coefficients(probeLeftPos, lightDir, orbPos, orbColor, false);
      const rightCoeffs = computeGallerySH9Coefficients(probeRightPos, lightDir, orbPos, orbColor, false);
      for (let i = 0; i < 9; i++) {
        shLeft[i].copy(leftCoeffs[i]);
        shRight[i].copy(rightCoeffs[i]);
      }

      for (const m of gbufMats) {
        m.uniforms.uLightDir.value.copy(lightDir);
      }

      traceMat.uniforms.uRayCount.value = Number(params.rayCount);
      traceMat.uniforms.uStepsPerRay.value = Number(params.stepsPerRay);
      traceMat.uniforms.uRadius.value = Number(params.radius);

      compositeMat.uniforms.uBounceIntensity.value = Number(params.bounceIntensity);
      compositeMat.uniforms.uFallbackMix.value = Number(params.fallbackMix);
      compositeMat.uniforms.uDebugMode.value = Number(params.debugMode);
    },

    prepareFrame(renderer: THREE.WebGLRenderer, constraints: GlobalConstraints) {
      if (!envCubeRT || lastBakedAz !== constraints.lightAzimuthDeg || lastBakedEl !== constraints.lightElevationDeg) {
        envCubeRT?.dispose();
        envCubeRT = bakeGalleryEnvironmentCube(renderer, latestLightDir, 128);
        lastBakedAz = constraints.lightAzimuthDeg;
        lastBakedEl = constraints.lightElevationDeg;
        compositeMat.uniforms.uEnvCube.value = envCubeRT.texture;
      }
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const dpr = renderer.getPixelRatio();
      ensureRenderTargets(renderer, vp.width * dpr, vp.height * dpr);
      if (!gbufRT || !ssgiRawRT || !ssgiTempRT || !ssgiDenoisedRT) return;

      const prevScissorTest = renderer.getScissorTest();
      renderer.getViewport(savedViewport);
      renderer.getScissor(savedScissor);

      for (const m of gbufMats) {
        m.uniforms.uCameraPos.value.copy(camera.position);
      }

      // Pass 1: Direct-Only MRT G-Buffer (NOTE: NEVER call setViewport after setRenderTarget!)
      renderer.setScissorTest(false);
      renderer.setRenderTarget(gbufRT);
      renderer.clear(true, true, false);
      renderer.render(gbufScene, camera);

      // Pass 2: Half-Res Multi-Ray Cosine Hemisphere SSGI + Unified Contact AO
      traceMat.uniforms.uDirectLitTex.value = gbufRT.textures[0];
      traceMat.uniforms.uNormalRoughTex.value = gbufRT.textures[1];
      traceMat.uniforms.uDepthTex.value = gbufRT.depthTexture;
      traceMat.uniforms.uProjMatrix.value.copy(camera.projectionMatrix);
      traceMat.uniforms.uInvProjMatrix.value.copy(camera.projectionMatrixInverse);
      traceMat.uniforms.uNear.value = camera.near;
      traceMat.uniforms.uFar.value = camera.far;

      renderer.setRenderTarget(ssgiRawRT);
      renderer.render(traceScene, orthoCam);

      // Pass 3a & 3b: Separable Depth+Normal Edge-Aware Cross-Bilateral Spatial Denoiser (H then V)
      denoiseMat.uniforms.uNormalRoughTex.value = gbufRT.textures[1];
      denoiseMat.uniforms.uDepthTex.value = gbufRT.depthTexture;
      denoiseMat.uniforms.uNear.value = camera.near;
      denoiseMat.uniforms.uFar.value = camera.far;

      denoiseMat.uniforms.uSsgiTex.value = ssgiRawRT.texture;
      denoiseMat.uniforms.uTexelStep.value.set(1.5 / halfW, 0.0);
      renderer.setRenderTarget(ssgiTempRT);
      renderer.render(denoiseScene, orthoCam);

      denoiseMat.uniforms.uSsgiTex.value = ssgiTempRT.texture;
      denoiseMat.uniforms.uTexelStep.value.set(0.0, 1.5 / halfH);
      renderer.setRenderTarget(ssgiDenoisedRT);
      renderer.render(denoiseScene, orthoCam);

      // Pass 4: Full-Res Joint-Bilateral Upsample + SH Offscreen Fallback + Screen Composite
      renderer.setRenderTarget(null);
      renderer.setViewport(savedViewport);
      renderer.setScissor(savedScissor);
      renderer.setScissorTest(prevScissorTest);

      compositeMat.uniforms.uDirectLitTex.value = gbufRT.textures[0];
      compositeMat.uniforms.uNormalRoughTex.value = gbufRT.textures[1];
      compositeMat.uniforms.uAlbedoTex.value = gbufRT.textures[2];
      compositeMat.uniforms.uDepthTex.value = gbufRT.depthTexture;
      compositeMat.uniforms.uSsgiDenoisedTex.value = ssgiDenoisedRT.texture;
      compositeMat.uniforms.uInvProjMatrix.value.copy(camera.projectionMatrixInverse);
      compositeMat.uniforms.uInvViewMatrix.value.copy(camera.matrixWorld);
      compositeMat.uniforms.uHalfTexelSize.value.set(1 / halfW, 1 / halfH);
      compositeMat.uniforms.uNear.value = camera.near;
      compositeMat.uniforms.uFar.value = camera.far;

      renderer.render(compositeScene, orthoCam);
    },

    getStats(): RuntimeStats {
      const gbufMb = (gbufW * gbufH * (8 * 3 + 4)) / (1024 * 1024);
      const halfMb = (halfW * halfH * 8 * 3) / (1024 * 1024);
      return {
        passes: 5, // G-Buffer + Half-Res Trace + Bilateral H + Bilateral V + Full-Res Bilateral Upsample Composite
        drawCalls: gallery.objects.length + 4,
        triangles: 14800,
        activeRtCount: 6,
        estimatedRtBandwidthMb: Number((gbufMb * 1.9 + halfMb * 2.2).toFixed(1)),
        shadowMapRes: null,
        note: `半分辨率 ${params.rayCount}×${params.stepsPerRay} 射线实时 SSGI + 双边降噪 + Contact AO（捕获动态发光球与红蓝溢色）`,
      };
    },

    dispose() {
      envCubeRT?.dispose();
      gbufRT?.dispose();
      ssgiRawRT?.dispose();
      ssgiTempRT?.dispose();
      ssgiDenoisedRT?.dispose();
      quadGeo.dispose();
      traceMat.dispose();
      denoiseMat.dispose();
      compositeMat.dispose();
      gallery.dispose();
    },
  };
}
