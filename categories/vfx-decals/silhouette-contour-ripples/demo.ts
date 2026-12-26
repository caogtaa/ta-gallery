import * as THREE from 'three';
import { TeapotGeometry } from 'three/examples/jsm/geometries/TeapotGeometry.js';
import {
  computeLightDirection,
  countGeometryTriangles,
  createRawGLSL3Material,
} from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { stats } from '@shared/harness/lab-controls';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import gbufVertSrc from './core/gbuf.vert.glsl?raw';
import gbufFragSrc from './core/gbuf.frag.glsl?raw';
import fullVertSrc from './core/fullscreen.vert.glsl?raw';
import copyMaskFragSrc from './core/copy-mask.frag.glsl?raw';
import contourFragSrc from './core/contour-ripples.frag.glsl?raw';

const ID = 'vfx-decals/silhouette-contour-ripples';

export function createSilhouetteContourRipplesRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    palette: '0',
    debugMode: '0',
    contourFreq: 15.0,
    rippleSpeed: 0.38,
    rippleSpread: 0.7,
    interiorFreq: 8.0,
    lineWidth: 0.30,
    outlineStrength: 0.65,
    orbitCompanions: true,
  };

  // Sculptural 3D subject scene: Utah Teapot + orbiting companion vessel & floating charm
  // Multiple bodies demonstrate how the mip-blurred 2D SDF organically fuses nearby silhouettes!
  const scene = new THREE.Scene();

  const makeGbufMat = (partBase: number, useTeapotParts: boolean) =>
    createRawGLSL3Material({
      vertexShader: gbufVertSrc,
      fragmentShader: gbufFragSrc,
      side: THREE.DoubleSide,
      uniforms: {
        uPartBase: { value: partBase },
        uUseTeapotParts: { value: useTeapotParts ? 1 : 0 },
      },
    });

  const teapotMat = makeGbufMat(0.0, true);
  const orbMat = makeGbufMat(0.35, false);
  const ringMat = makeGbufMat(0.82, false);

  const teapotGeo = new TeapotGeometry(1.16, 16, true, true, true, false, true);
  teapotGeo.computeBoundingBox();
  const potMinY = teapotGeo.boundingBox ? teapotGeo.boundingBox.min.y : -0.9;
  teapotGeo.translate(0, -potMinY, 0);

  const teapotMesh = new THREE.Mesh(teapotGeo, teapotMat);
  teapotMesh.position.set(0.1, 0.12, 0.0);
  teapotMesh.rotation.y = -0.35;

  // Companion sculpted ceramic vessel / orb to show metaball-like SDF contour merging
  const vesselGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.34, 0.02),
      new THREE.Vector2(0.52, 0.36),
      new THREE.Vector2(0.48, 0.78),
      new THREE.Vector2(0.28, 1.05),
      new THREE.Vector2(0.32, 1.22),
      new THREE.Vector2(0.0, 1.22),
    ],
    28,
  );
  const vesselMesh = new THREE.Mesh(vesselGeo, orbMat);
  vesselMesh.position.set(-2.78, 0.24, 0.25);

  // Floating sculptural torus accent on the upper-right
  const torusGeo = new THREE.TorusGeometry(0.42, 0.145, 18, 36);
  const torusMesh = new THREE.Mesh(torusGeo, ringMat);
  torusMesh.position.set(2.75, 1.88, -0.2);

  scene.add(teapotMesh, vesselMesh, torusMesh);
  const triCount = countGeometryTriangles(scene);

  // Pass 2: Downsample resolved MSAA coverage into half-res mipmapped pyramid target
  const copyMaskMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: copyMaskFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uGbuf: { value: null },
    },
  });

  // Pass 3: Fullscreen multi-octave 9-tap mip approximate SDF + iso-contour ripples
  const lightDirWorld = new THREE.Vector3(-0.48, 0.66, 0.58).normalize();
  const lightDirView = new THREE.Vector3(-0.48, 0.66, 0.58).normalize();
  const pulseUv = new THREE.Vector2(0.5, 0.5);

  const compMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: contourFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uGbuf: { value: null },
      uSilMip: { value: null },
      uRes: { value: new THREE.Vector2(800, 600) },
      uMipRes: { value: new THREE.Vector2(400, 300) },
      uUnit: { value: 1.0 },
      uTime: { value: 0.0 },
      uViewLightDir: { value: lightDirView },
      uContourFreq: { value: 15.0 },
      uRippleSpeed: { value: 0.38 },
      uRippleSpread: { value: 0.7 },
      uInteriorFreq: { value: 8.0 },
      uLineWidth: { value: 0.30 },
      uOutlineStrength: { value: 0.65 },
      uPalette: { value: 0 },
      uDebugMode: { value: 0 },
      uPulseUv: { value: pulseUv },
      uPulseAge: { value: -1.0 },
      uPointerDown: { value: 0.0 },
    },
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const copyMesh = new THREE.Mesh(quadGeo, copyMaskMat);
  const copyScene = new THREE.Scene();
  copyScene.add(copyMesh);

  const compMesh = new THREE.Mesh(quadGeo, compMat);
  const compScene = new THREE.Scene();
  compScene.add(compMesh);

  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  let gbufRT: THREE.WebGLRenderTarget | null = null;
  let silMipRT: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;
  let mipW = 0;
  let mipH = 0;

  let elapsedNow = 0;
  let pulseStartTime = -10.0;
  let pointerActive = false;

  // LMB interaction via shared surfacePointer (Agent.md compliant):
  // Click spawns an expanding sonar contour pulse; dragging creates a live SDF beacon that merges with hero silhouettes
  const pointer = surfacePointer(
    () => true,
    (_ray, first, ndc) => {
      pulseUv.set(ndc.x * 0.5 + 0.5, ndc.y * 0.5 + 0.5);
      pointerActive = true;
      if (first) {
        pulseStartTime = elapsedNow;
      }
      return true;
    },
  );

  const viewRot = new THREE.Matrix3();

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'palette',
          label: '视觉配色 / Palette',
          type: 'select',
          options: [
            { label: '经典创意编程 · 焦橙 + 深梅 + 暖米', value: '0' },
            { label: '战术声呐扫描 · 深海 + 霓虹青', value: '1' },
            { label: '秘法共鸣脉冲 · 幽紫 + 琥珀金', value: '2' },
            { label: '瑞士平面海报 · 宣纸 + 朱砂墨', value: '3' },
          ],
          defaultValue: '0',
        },
        {
          key: 'debugMode',
          label: '诊断视图 / Diagnostic View',
          type: 'select',
          options: [
            { label: '完整等高线波纹合成 / Full Contours', value: '0' },
            { label: '近似 2D SDF 场热图 / Mip Approx-SDF', value: '1' },
            { label: '9-Tap 滤波 vs 1-Tap Mip 对比 / 9-Tap vs 1-Tap', value: '2' },
            { label: '仅外部扩散波纹 / Outer Ripples Only', value: '3' },
            { label: 'G-Buffer 法线与部件 ID / G-Buffer', value: '4' },
          ],
          defaultValue: '0',
        },
        { key: 'contourFreq', label: '等高线密度 / Contour Frequency', type: 'number', min: 6.0, max: 30.0, step: 0.5, defaultValue: 15.0 },
        { key: 'rippleSpeed', label: '波纹扩散速度 / Ripple Speed', type: 'number', min: -1.5, max: 1.5, step: 0.02, defaultValue: 0.38 },
        { key: 'rippleSpread', label: 'Mip 模糊扩散范围 / SDF Spread', type: 'number', min: 0.0, max: 1.5, step: 0.05, defaultValue: 0.7 },
        { key: 'lineWidth', label: '等高线线宽 / Contour Duty', type: 'number', min: 0.08, max: 0.42, step: 0.02, defaultValue: 0.30 },
        { key: 'interiorFreq', label: '内部法线条纹频率 / Interior Stripes', type: 'number', min: 3.0, max: 16.0, step: 0.5, defaultValue: 8.0 },
        { key: 'outlineStrength', label: '剪影描边强度 / Rim Outline', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.65 },
        { key: 'orbitCompanions', label: '物体慢速游移融合 / Orbit & Merge', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      elapsedNow = elapsedSeconds;
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDirWorld);

      if (constraints.animate && params.orbitCompanions) {
        teapotMesh.rotation.y = -0.35 + elapsedSeconds * 0.24;
        vesselMesh.position.set(
          -2.78 + Math.sin(elapsedSeconds * 0.55) * 0.34,
          0.24 + Math.sin(elapsedSeconds * 1.1) * 0.16,
          0.25 + Math.cos(elapsedSeconds * 0.45) * 0.28,
        );
        vesselMesh.rotation.y = elapsedSeconds * 0.45;
        torusMesh.position.set(
          2.75 + Math.cos(elapsedSeconds * 0.62) * 0.28,
          1.88 + Math.sin(elapsedSeconds * 0.95) * 0.22,
          -0.2 + Math.sin(elapsedSeconds * 0.5) * 0.25,
        );
        torusMesh.rotation.set(elapsedSeconds * 0.42, elapsedSeconds * 0.58, 0.3);
      }

      compMat.uniforms.uTime.value = elapsedSeconds;
      compMat.uniforms.uContourFreq.value = Number(params.contourFreq);
      compMat.uniforms.uRippleSpeed.value = Number(params.rippleSpeed);
      compMat.uniforms.uRippleSpread.value = Number(params.rippleSpread);
      compMat.uniforms.uInteriorFreq.value = Number(params.interiorFreq);
      compMat.uniforms.uLineWidth.value = Number(params.lineWidth);
      compMat.uniforms.uOutlineStrength.value = Number(params.outlineStrength);
      compMat.uniforms.uPalette.value = Number(params.palette);
      compMat.uniforms.uDebugMode.value = Number(params.debugMode);

      const pulseAge = pulseStartTime >= 0 ? elapsedSeconds - pulseStartTime : -1.0;
      compMat.uniforms.uPulseAge.value = pulseAge >= 0 && pulseAge < 2.8 ? pulseAge : -1.0;
      compMat.uniforms.uPointerDown.value = pointerActive ? 1.0 : 0.0;
      // Decay live drag flag next frame unless surfacePointer refreshes it during active drag
      pointerActive = false;
    },

    prepareFrame() {},

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      pointer.bind(renderer.domElement, camera, vp);
      const dpr = Math.min(renderer.getPixelRatio(), 2);
      const w = Math.max(4, Math.round(vp.width * dpr));
      const h = Math.max(4, Math.round(vp.height * dpr));
      // Half-res mip pyramid base cuts mipgen bandwidth by 75% while retaining smooth coarse LODs
      const mw = Math.max(4, Math.floor(w * 0.5));
      const mh = Math.max(4, Math.floor(h * 0.5));

      if (!gbufRT || !silMipRT || rtW !== w || rtH !== h) {
        gbufRT?.dispose();
        silMipRT?.dispose();
        rtW = w;
        rtH = h;
        mipW = mw;
        mipH = mh;
        gbufRT = new THREE.WebGLRenderTarget(w, h, {
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          generateMipmaps: false,
          samples: 4,
        });
        silMipRT = new THREE.WebGLRenderTarget(mw, mh, {
          minFilter: THREE.LinearMipmapLinearFilter,
          magFilter: THREE.LinearFilter,
          generateMipmaps: true,
          depthBuffer: false,
          stencilBuffer: false,
        });
        copyMaskMat.uniforms.uGbuf.value = gbufRT.texture;
        compMat.uniforms.uGbuf.value = gbufRT.texture;
        compMat.uniforms.uSilMip.value = silMipRT.texture;
      }

      camera.updateMatrixWorld();
      viewRot.setFromMatrix4(camera.matrixWorldInverse);
      lightDirView.copy(lightDirWorld).applyMatrix3(viewRot).normalize();

      const prevTarget = renderer.getRenderTarget();
      const prevScissor = renderer.getScissorTest();
      const prevClearColor = renderer.getClearColor(new THREE.Color());
      const prevClearAlpha = renderer.getClearAlpha();

      // Pass 1: 4x MSAA G-Buffer (view normal XY + part ID + silhouette coverage)
      renderer.setScissorTest(false);
      renderer.setRenderTarget(gbufRT);
      renderer.setViewport(0, 0, w, h);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);

      // Pass 2: Downsample coverage to half-res RGBA8 target & trigger hardware generateMipmap
      renderer.setRenderTarget(silMipRT);
      renderer.setViewport(0, 0, mw, mh);
      renderer.clear(true, false, false);
      renderer.render(copyScene, orthoCam);

      // Pass 3: Multi-octave 9-tap mip approximate SDF & outward-rippling iso-contours
      compMat.uniforms.uRes.value.set(w, h);
      compMat.uniforms.uMipRes.value.set(mipW, mipH);
      compMat.uniforms.uUnit.value = h / 600.0;

      renderer.setRenderTarget(prevTarget);
      renderer.setScissorTest(prevScissor);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.setClearColor(prevClearColor, prevClearAlpha);
      renderer.render(compScene, orthoCam);
    },

    getStats(): RuntimeStats {
      const rtMb = rtW && rtH ? (rtW * rtH * 4 + mipW * mipH * 4 * 1.333) / 1048576 : 0;
      return {
        ...stats(3, 5, triCount + 4, 2, rtMb),
        note: '硬件 Mipmap 金字塔 + 4 级 9-Tap 二项滤波零 JFA 近似 2D SDF · 左键点击释放声呐脉冲或拖动融合波纹',
      };
    },

    dispose() {
      pointer.dispose();
      gbufRT?.dispose();
      silMipRT?.dispose();
      teapotGeo.dispose();
      vesselGeo.dispose();
      torusGeo.dispose();
      quadGeo.dispose();
      teapotMat.dispose();
      orbMat.dispose();
      ringMat.dispose();
      copyMaskMat.dispose();
      compMat.dispose();
    },
  };
}
