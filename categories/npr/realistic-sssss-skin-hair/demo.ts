import * as THREE from 'three';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { stats } from '@shared/harness/lab-controls';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import { buildPortraitBustGeometry } from './core/portrait-bust';
import fullVertSrc from './core/fullscreen.vert.glsl?raw';
import bustVertSrc from './core/bust.vert.glsl?raw';
import bustFragSrc from './core/bust.frag.glsl?raw';
import sssssBlurFragSrc from './core/sssss-blur.frag.glsl?raw';
import compFragSrc from './core/composite.frag.glsl?raw';

const ID = 'npr/realistic-sssss-skin-hair';

export function createRealisticSssssSkinHairRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    sssWidth: 1.45,
    poreStrength: 1.0,
    skinRoughness: 0.40,
    hairSpecGain: 1.25,
    hairShift1: -0.10,
    hairShift2: 0.20,
    turntable: true,
  };

  // Offscreen MRT G-Buffer (att0 = Diffuse+SkinMask, att1 = Sharp GGX Pores + Kajiya-Kay Hair) + 5S H/V Ping-Pong!
  let mrtRT: THREE.WebGLRenderTarget | null = null;
  let sssTempRT: THREE.WebGLRenderTarget | null = null;
  let sssOutRT: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;

  function ensureRTs(w: number, h: number) {
    if (mrtRT && rtW === w && rtH === h) return;
    mrtRT?.dispose();
    sssTempRT?.dispose();
    sssOutRT?.dispose();

    const depthTex = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    depthTex.minFilter = THREE.NearestFilter;
    depthTex.magFilter = THREE.NearestFilter;

    mrtRT = new THREE.WebGLRenderTarget(w, h, {
      count: 2,
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: true,
      depthTexture: depthTex,
    });

    const blurOpts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: false,
      stencilBuffer: false,
    };
    sssTempRT = new THREE.WebGLRenderTarget(w, h, blurOpts);
    sssOutRT = new THREE.WebGLRenderTarget(w, h, blurOpts);
    rtW = w;
    rtH = h;
  }

  const bustGeo = buildPortraitBustGeometry();
  const triCount = Math.round(bustGeo.getAttribute('position').count / 3);

  const bustMat = createRawGLSL3Material({
    vertexShader: bustVertSrc,
    fragmentShader: bustFragSrc,
    uniforms: {
      uCamPos: { value: new THREE.Vector3() },
      uKeyLightDir: { value: new THREE.Vector3(-0.68, 0.36, 0.64).normalize() },
      uRimLightDir: { value: new THREE.Vector3(0.76, 0.28, -0.58).normalize() },
      uPoreStrength: { value: 1.0 },
      uSkinRoughness: { value: 0.40 },
      uHairShift1: { value: -0.10 },
      uHairShift2: { value: 0.20 },
      uHairSpecGain: { value: 1.25 },
      uViewMode: { value: 0 },
    },
  });

  const blurMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: sssssBlurFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uColorTex: { value: null },
      uDepthTex: { value: null },
      uDir: { value: new THREE.Vector2(1 / 800, 0) },
      uSssWidth: { value: 1.45 },
      uNear: { value: 0.1 },
      uFar: { value: 100.0 },
      uFovScale: { value: 2.414 },
    },
  });

  const compMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: compFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSssTex: { value: null },
      uRawDiffTex: { value: null },
      uSpecHairTex: { value: null },
      uDepthTex: { value: null },
      uRes: { value: new THREE.Vector2(800, 600) },
      uVpOrigin: { value: new THREE.Vector2(0, 0) },
      uTime: { value: 0 },
      uViewMode: { value: 0 },
    },
  });

  const bustScene = new THREE.Scene();
  const bustPivot = new THREE.Group();
  bustPivot.add(new THREE.Mesh(bustGeo, bustMat));
  bustScene.add(bustPivot);

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, blurMat);
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  // Interactive LMB Key-Light Orbit around the sculpted portrait bust via Agent.md surfacePointer!
  let keyAzimuth = -0.82; // Dramatic warm front-left split light showcasing 5S nose/cheek shadow terminator!
  let keyElev = 0.34;
  const pointer = surfacePointer(
    () => true,
    (_raycaster, _first, ndc) => {
      keyAzimuth = THREE.MathUtils.clamp(ndc.x * 2.2, -2.5, 2.5);
      keyElev = THREE.MathUtils.clamp(ndc.y * 1.1 + 0.25, -0.45, 1.15);
      return true;
    },
  );

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: '5S 皮肤与发丝诊断 / View',
          type: 'select',
          options: [
            { label: '完整 5S 分离次表面皮肤 + Kajiya-Kay 双高光发丝 / Full 5S Skin & Hair', value: '0' },
            { label: '分屏：5S 次表面开（左）vs 关普通光照（右） / 5S ON vs Plain OFF', value: '1' },
            { label: '纯次表面红移散射差分热图（SSSSS − Diffuse） / 5S Delta Heatmap', value: '2' },
            { label: '发丝各向异性切线流与 R/TRT 双高光分离 / Hair Tangent & Dual Lobes', value: '3' },
            { label: '皮肤微毛孔双波瓣 GGX 镜面反射层 / Skin Pore Dual-GGX Specular', value: '4' },
          ],
          defaultValue: '0',
        },
        { key: 'sssWidth', label: '5S 次表面散射宽度 (mm) / SSSSS Width', type: 'number', min: 0.0, max: 3.0, step: 0.05, defaultValue: 1.45 },
        { key: 'poreStrength', label: '皮肤微毛孔法线细节 / Skin Micro-Pores', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.0 },
        { key: 'skinRoughness', label: '皮肤双波瓣 GGX 粗糙度 / Skin Roughness', type: 'number', min: 0.18, max: 0.85, step: 0.02, defaultValue: 0.40 },
        { key: 'hairSpecGain', label: '发丝双高光强度 / Hair Dual-Lobe Gain', type: 'number', min: 0.0, max: 2.2, step: 0.05, defaultValue: 1.25 },
        { key: 'hairShift1', label: '发丝主高光 R 切线偏移 / Primary R Shift', type: 'number', min: -0.35, max: 0.35, step: 0.01, defaultValue: -0.10 },
        { key: 'hairShift2', label: '发丝次高光 TRT 切线偏移 / Secondary TRT Shift', type: 'number', min: -0.35, max: 0.45, step: 0.01, defaultValue: 0.20 },
        { key: 'turntable', label: '缓慢转台展示明暗交界线 / Turntable', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const t = constraints.animate ? elapsedSeconds : 0;
      bustPivot.rotation.y = params.turntable ? (-0.22 + Math.sin(t * 0.45) * 0.34) : -0.22;

      const cosE = Math.cos(keyElev);
      bustMat.uniforms.uKeyLightDir.value.set(Math.sin(keyAzimuth) * cosE, Math.sin(keyElev), Math.cos(keyAzimuth) * cosE).normalize();
      bustMat.uniforms.uRimLightDir.value.set(-Math.sin(keyAzimuth) * 0.9, 0.30, -Math.cos(keyAzimuth) * 0.7).normalize();
      bustMat.uniforms.uPoreStrength.value = Number(params.poreStrength ?? 1.0);
      bustMat.uniforms.uSkinRoughness.value = Number(params.skinRoughness ?? 0.40);
      bustMat.uniforms.uHairShift1.value = Number(params.hairShift1 ?? -0.10);
      bustMat.uniforms.uHairShift2.value = Number(params.hairShift2 ?? 0.20);
      bustMat.uniforms.uHairSpecGain.value = Number(params.hairSpecGain ?? 1.25);
      bustMat.uniforms.uViewMode.value = Number(params.view ?? 0);

      blurMat.uniforms.uSssWidth.value = Number(params.sssWidth ?? 1.45);
      compMat.uniforms.uTime.value = t;
      compMat.uniforms.uViewMode.value = Number(params.view ?? 0);
    },

    prepareFrame() {},

    renderViewport(
      renderer: THREE.WebGLRenderer,
      camera: THREE.PerspectiveCamera,
      vp: ViewportRect,
    ) {
      pointer.bind(renderer.domElement, camera, vp);
      const dpr = renderer.getPixelRatio();
      const fullW = Math.max(8, Math.round(vp.width * dpr));
      const fullH = Math.max(8, Math.round(vp.height * dpr));
      ensureRTs(fullW, fullH);

      const prevTarget = renderer.getRenderTarget();
      const prevScissor = renderer.getScissorTest();
      const prevClearColor = renderer.getClearColor(new THREE.Color());
      const prevClearAlpha = renderer.getClearAlpha();

      camera.updateMatrixWorld();
      bustMat.uniforms.uCamPos.value.copy(camera.position);

      // Pass 1: WebGL2 MRT Bust G-Buffer (att0 = Diffuse+SkinMask, att1 = Sharp GGX Pores + Kajiya-Kay Hair + Depth)
      // CRITICAL: NEVER call renderer.setViewport() after setRenderTarget(rt)!
      renderer.setScissorTest(false);
      renderer.setRenderTarget(mrtRT!);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.render(bustScene, camera);

      const viewMode = Number(params.view ?? 0);
      const fovScale = 1.0 / Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
      blurMat.uniforms.uNear.value = camera.near;
      blurMat.uniforms.uFar.value = camera.far;
      blurMat.uniforms.uFovScale.value = fovScale;
      blurMat.uniforms.uDepthTex.value = mrtRT!.depthTexture;

      // Pass 2 & 3: Jimenez 2015 2-Pass Separable Depth-Aware Subsurface Scattering (Horizontal X -> Vertical Y)
      // Aspect-normalized UV direction (1/aspect, 0) & (0, 1) so millimeter kernel width is resolution/DPR invariant!
      const aspect = fullW / Math.max(1, fullH);
      if (viewMode < 3) {
        quadMesh.material = blurMat;
        blurMat.uniforms.uColorTex.value = mrtRT!.textures[0];
        blurMat.uniforms.uDir.value.set(1.0 / aspect, 0);
        renderer.setRenderTarget(sssTempRT!);
        renderer.render(quadScene, orthoCam);

        blurMat.uniforms.uColorTex.value = sssTempRT!.texture;
        blurMat.uniforms.uDir.value.set(0, 1.0);
        renderer.setRenderTarget(sssOutRT!);
        renderer.render(quadScene, orthoCam);
      }

      // Pass 4: Final Composite (SSSSS Blurred Skin Diffuse + Unblurred GGX Pores + Kajiya-Kay Hair + Bokeh Studio)
      compMat.uniforms.uSssTex.value = sssOutRT!.texture;
      compMat.uniforms.uRawDiffTex.value = mrtRT!.textures[0];
      compMat.uniforms.uSpecHairTex.value = mrtRT!.textures[1];
      compMat.uniforms.uDepthTex.value = mrtRT!.depthTexture;
      compMat.uniforms.uRes.value.set(fullW, fullH);
      compMat.uniforms.uVpOrigin.value.set(Math.round(vp.x * dpr), Math.round(vp.y * dpr));

      quadMesh.material = compMat;
      renderer.setRenderTarget(prevTarget);
      renderer.setScissorTest(prevScissor);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.setClearColor(prevClearColor, prevClearAlpha);
      renderer.render(quadScene, orthoCam);
    },

    getStats(): RuntimeStats {
      const rtMb = rtW && rtH ? (rtW * rtH * (8 * 4 + 4)) / 1048576 : 0;
      return {
        ...stats(4, 4, triCount + 6, 3, rtMb),
        note: 'WebGL2 MRT 漫反射/高光解耦 + Jimenez 2015 11-Tap 深度双边 5S 次表面散射 + Kajiya-Kay R/TRT 发丝双高光 · 左键拖动主光方位',
      };
    },

    dispose() {
      pointer.dispose();
      mrtRT?.dispose();
      sssTempRT?.dispose();
      sssOutRT?.dispose();
      bustGeo.dispose();
      quadGeo.dispose();
      bustMat.dispose();
      blurMat.dispose();
      compMat.dispose();
    },
  };
}
