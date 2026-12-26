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
import copperFragSrc from './core/copperplate.frag.glsl?raw';

const ID = 'npr/copperplate-engraving';
const BOIL_FPS_VALUES = [0, 6, 8, 12, 24, 60] as const;

export function createCopperplateEngravingRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    palette: '0',
    debugMode: '0',
    boilFps: '2', // index 2 => 8 fps (classic shoot-on-threes)
    boilAmp: 2.0,
    linePitch: 4.6,
    normalBend: 34.0,
    crossHatch: 1.0,
    rimWidth: 1.8,
    turntable: true,
  };

  const scene = new THREE.Scene();
  const lightDirWorld = new THREE.Vector3(-0.48, 0.66, 0.58).normalize();
  const lightDirView = new THREE.Vector3(-0.48, 0.66, 0.58).normalize();

  const gbufMat = createRawGLSL3Material({
    vertexShader: gbufVertSrc,
    fragmentShader: gbufFragSrc,
    uniforms: {
      uLightDir: { value: lightDirWorld },
      uCamDist: { value: 7.2 },
      uShadowPass: { value: 0 },
    },
  });

  const shadowMat = createRawGLSL3Material({
    vertexShader: gbufVertSrc,
    fragmentShader: gbufFragSrc,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uLightDir: { value: lightDirWorld },
      uCamDist: { value: 7.2 },
      uShadowPass: { value: 1 },
    },
  });

  // Hero 1975 Utah Teapot + classical engraved sphere prop on the left
  const teapotGeo = new TeapotGeometry(1.18, 16, true, true, true, false, true);
  teapotGeo.computeBoundingBox();
  const potMinY = teapotGeo.boundingBox ? teapotGeo.boundingBox.min.y : -0.9;
  teapotGeo.translate(0, -potMinY, 0);

  const gobletGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.42, 0.0),
      new THREE.Vector2(0.36, 0.08),
      new THREE.Vector2(0.10, 0.18),
      new THREE.Vector2(0.09, 0.54),
      new THREE.Vector2(0.46, 0.78),
      new THREE.Vector2(0.52, 1.18),
      new THREE.Vector2(0.47, 1.20),
      new THREE.Vector2(0.40, 0.80),
      new THREE.Vector2(0.0, 0.64),
    ],
    32,
  );

  const teapotMesh = new THREE.Mesh(teapotGeo, gbufMat);
  teapotMesh.rotation.y = -0.32;
  const gobletMesh = new THREE.Mesh(gobletGeo, gbufMat);
  gobletMesh.position.set(-2.65, 0.0, 0.45);
  scene.add(teapotMesh, gobletMesh);

  const triCount = countGeometryTriangles(scene);

  const loupe = new THREE.Vector3(0, 0, 0);
  const compMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: copperFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uGbuf: { value: null },
      uShadowTex: { value: null },
      uRes: { value: new THREE.Vector2(800, 600) },
      uUnit: { value: 1.0 },
      uTime: { value: 0 },
      uViewLightDir: { value: lightDirView },
      uLinePitch: { value: 4.6 },
      uNormalBend: { value: 34.0 },
      uCrossHatch: { value: 1.0 },
      uBoilFps: { value: 8.0 },
      uBoilAmp: { value: 2.0 },
      uRimWidth: { value: 1.8 },
      uLoupe: { value: loupe },
      uPalette: { value: 0 },
      uDebugMode: { value: 0 },
    },
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadScene = new THREE.Scene();
  quadScene.add(new THREE.Mesh(quadGeo, compMat));
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  let gbufRT: THREE.WebGLRenderTarget | null = null;
  let shadowRT: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;
  let loupeTargetStrength = 0;

  // LMB interaction via shared surfacePointer (Agent.md compliant):
  // Holding/dragging moves an engraver's loupe across the copperplate
  const pointer = surfacePointer(
    () => true,
    (_ray, _first, ndc) => {
      const unit = Math.max(rtH / 600.0, 0.5);
      const px = ((ndc.x * 0.5 + 0.5) * rtW) / unit;
      const py = ((ndc.y * 0.5 + 0.5) * rtH) / unit;
      loupe.x = px;
      loupe.y = py;
      loupeTargetStrength = 1.0;
      return true;
    },
  );

  const viewRot = new THREE.Matrix3();
  let lastTime = -1;

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'palette',
          label: '雕版印色 / Engraving Palette',
          type: 'select',
          options: [
            { label: '钴蓝铜版 · 奶油刻线 (Cobalt & Cream)', value: '0' },
            { label: '古典雕版 · 羊皮纸墨线 (Dürer Parchment)', value: '1' },
            { label: '深翠版画 · 象牙刻线 (Prussian Pine)', value: '2' },
            { label: '暗红木刻 · 米白刻线 (Venetian Oxblood)', value: '3' },
          ],
          defaultValue: '0',
        },
        {
          key: 'debugMode',
          label: '雕版分层诊断 / Layer View',
          type: 'select',
          options: [
            { label: '完整铜版雕刻 / Full Engraving', value: '0' },
            { label: '仅主方向变宽刻线 / Primary Burin Lines', value: '1' },
            { label: '仅暗部交叉刻线 / Shadow Cross-Hatch', value: '2' },
            { label: '8 邻域剪影与折痕轮廓 / 8-Tap Contour', value: '3' },
            { label: '量化线抖动位移场 / Line Boil Warp Field', value: '4' },
          ],
          defaultValue: '0',
        },
        {
          key: 'boilFps',
          label: '线抖动抽帧率 / Line Boil Cadence',
          type: 'select',
          options: [
            { label: '关闭 (0 FPS · 静止铜版)', value: '0' },
            { label: '6 FPS (慢手绘拍四)', value: '1' },
            { label: '8 FPS (原版拍三 · 推荐)', value: '2' },
            { label: '12 FPS (动画拍二)', value: '3' },
            { label: '24 FPS (电影帧率)', value: '4' },
            { label: '60 FPS (连续噪声对比)', value: '5' },
          ],
          defaultValue: '2',
        },
        { key: 'boilAmp', label: '手绘抖动幅度 / Boil Amplitude', type: 'number', min: 0.0, max: 5.0, step: 0.2, defaultValue: 2.0 },
        { key: 'linePitch', label: '刻线间距 / Burin Line Pitch', type: 'number', min: 2.6, max: 9.0, step: 0.2, defaultValue: 4.6 },
        { key: 'normalBend', label: '法线曲率弯曲 / Normal Curvature Bend', type: 'number', min: 0.0, max: 60.0, step: 2.0, defaultValue: 34.0 },
        { key: 'crossHatch', label: '暗部交叉排线强度 / Shadow Cross-Hatch', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 1.0 },
        { key: 'rimWidth', label: '轮廓刻线宽度 / Contour Width', type: 'number', min: 0.0, max: 4.0, step: 0.2, defaultValue: 1.8 },
        { key: 'turntable', label: '茶壶缓慢旋转 / Slow Turntable', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const dt = lastTime >= 0 ? Math.min(Math.max(elapsedSeconds - lastTime, 0), 0.1) : 0.016;
      lastTime = elapsedSeconds;
      if (!pointer.active) loupeTargetStrength = 0.0;
      loupe.z = THREE.MathUtils.lerp(loupe.z, loupeTargetStrength, 1.0 - Math.exp(-dt * 14.0));

      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDirWorld);
      const t = constraints.animate ? elapsedSeconds : 1.4;
      if (constraints.animate && params.turntable) {
        teapotMesh.rotation.y = -0.32 + t * 0.28;
      }

      const fpsIdx = Math.min(BOIL_FPS_VALUES.length - 1, Math.max(0, Number(params.boilFps)));
      compMat.uniforms.uTime.value = t;
      compMat.uniforms.uLinePitch.value = Number(params.linePitch);
      compMat.uniforms.uNormalBend.value = Number(params.normalBend);
      compMat.uniforms.uCrossHatch.value = Number(params.crossHatch);
      compMat.uniforms.uBoilFps.value = BOIL_FPS_VALUES[fpsIdx];
      compMat.uniforms.uBoilAmp.value = Number(params.boilAmp);
      compMat.uniforms.uRimWidth.value = Number(params.rimWidth);
      compMat.uniforms.uPalette.value = Number(params.palette);
      compMat.uniforms.uDebugMode.value = Number(params.debugMode);
    },

    prepareFrame() {},

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      pointer.bind(renderer.domElement, camera, vp);
      const dpr = Math.min(renderer.getPixelRatio(), 2);
      const w = Math.max(2, Math.round(vp.width * dpr));
      const h = Math.max(2, Math.round(vp.height * dpr));

      if (!gbufRT || !shadowRT || rtW !== w || rtH !== h) {
        gbufRT?.dispose();
        shadowRT?.dispose();
        rtW = w;
        rtH = h;
        gbufRT = new THREE.WebGLRenderTarget(w, h, {
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          generateMipmaps: false,
          samples: 4,
        });
        shadowRT = new THREE.WebGLRenderTarget(w, h, {
          minFilter: THREE.LinearMipmapLinearFilter,
          magFilter: THREE.LinearFilter,
          generateMipmaps: true,
          depthBuffer: false,
          stencilBuffer: false,
        });
        compMat.uniforms.uGbuf.value = gbufRT.texture;
        compMat.uniforms.uShadowTex.value = shadowRT.texture;
      }

      camera.updateMatrixWorld();
      viewRot.setFromMatrix4(camera.matrixWorldInverse);
      lightDirView.copy(lightDirWorld).applyMatrix3(viewRot).normalize();
      gbufMat.uniforms.uCamDist.value = camera.position.length();

      const prevTarget = renderer.getRenderTarget();
      const prevScissor = renderer.getScissorTest();
      const prevClearColor = renderer.getClearColor(new THREE.Color());
      const prevClearAlpha = renderer.getClearAlpha();

      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 0);

      // Pass 1a: Planar ground shadow into mipmapped shadow buffer
      teapotMesh.material = shadowMat;
      gobletMesh.material = shadowMat;
      renderer.setRenderTarget(shadowRT);
      renderer.setViewport(0, 0, w, h);
      renderer.clear(true, false, false);
      renderer.render(scene, camera);

      // Pass 1b: 3D view-space normal + linear depth + silhouette mask G-Buffer (4x MSAA)
      teapotMesh.material = gbufMat;
      gobletMesh.material = gbufMat;
      renderer.setRenderTarget(gbufRT);
      renderer.setViewport(0, 0, w, h);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);

      // Pass 2: Copperplate variable-width engraving + quantized line boil composite
      renderer.setRenderTarget(prevTarget);
      renderer.setClearColor(prevClearColor, prevClearAlpha);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissorTest(true);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);

      compMat.uniforms.uRes.value.set(w, h);
      compMat.uniforms.uUnit.value = h / 600.0;
      renderer.render(quadScene, orthoCam);
      renderer.setScissorTest(prevScissor);
    },

    getStats(): RuntimeStats {
      const memMiB = (rtW * rtH * 9.33) / 1048576;
      const fps = BOIL_FPS_VALUES[Math.min(BOIL_FPS_VALUES.length - 1, Math.max(0, Number(params.boilFps)))];
      return {
        ...stats(3, 5, triCount * 2 + 2, 2, memMiB),
        note: `变宽雕刻线纹 + ${fps ? fps + ' FPS 量化线抖动' : '静止铜版'} + 8 邻域轮廓 · 左键按住拖动启用雕版放大镜`,
      };
    },

    dispose() {
      pointer.dispose();
      gbufRT?.dispose();
      shadowRT?.dispose();
      teapotGeo.dispose();
      gobletGeo.dispose();
      quadGeo.dispose();
      gbufMat.dispose();
      shadowMat.dispose();
      compMat.dispose();
    },
  };
}
