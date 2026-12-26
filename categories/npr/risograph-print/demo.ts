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
import risoFragSrc from './core/risograph.frag.glsl?raw';

const ID = 'npr/risograph-print';

export function createRisographPrintRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    palette: '0',
    debugMode: '0',
    dotCell: 7.5,
    misregister: 4.0,
    knockout: 0.9,
    paperGrain: 0.85,
    sunRadius: 215,
    turntable: true,
  };

  // Offscreen G-Buffer scene (Teapot hero + small companion ceramic orb for richer overprint overlap)
  const scene = new THREE.Scene();
  const lightDirWorld = new THREE.Vector3(-0.48, 0.66, 0.58).normalize();
  const lightDirView = new THREE.Vector3(-0.48, 0.66, 0.58).normalize();

  const gbufMat = createRawGLSL3Material({
    vertexShader: gbufVertSrc,
    fragmentShader: gbufFragSrc,
    uniforms: {
      uLightDir: { value: lightDirWorld },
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
      uShadowPass: { value: 1 },
    },
  });

  const teapotGeo = new TeapotGeometry(1.18, 16, true, true, true, false, true);
  teapotGeo.computeBoundingBox();
  const potMinY = teapotGeo.boundingBox ? teapotGeo.boundingBox.min.y : -0.9;
  teapotGeo.translate(0, -potMinY, 0);

  const cupGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.36, 0.0),
      new THREE.Vector2(0.42, 0.14),
      new THREE.Vector2(0.46, 0.62),
      new THREE.Vector2(0.42, 0.64),
      new THREE.Vector2(0.36, 0.12),
      new THREE.Vector2(0.0, 0.12),
    ],
    28,
  );

  const teapotMesh = new THREE.Mesh(teapotGeo, gbufMat);
  teapotMesh.rotation.y = -0.32;
  const cupMesh = new THREE.Mesh(cupGeo, gbufMat);
  cupMesh.position.set(-2.65, 0.0, 0.45);
  scene.add(teapotMesh, cupMesh);

  const triCount = countGeometryTriangles(scene);

  // Fullscreen Risograph composite pass
  const manualShift = new THREE.Vector2(0, 0);
  const compMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: risoFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uGbuf: { value: null },
      uShadowTex: { value: null },
      uRes: { value: new THREE.Vector2(800, 600) },
      uUnit: { value: 1.0 },
      uViewLightDir: { value: lightDirView },
      uDotCell: { value: 7.5 },
      uMisregister: { value: 4.0 },
      uManualShift: { value: manualShift },
      uPaperGrain: { value: 0.85 },
      uKnockout: { value: 0.9 },
      uSunRadius: { value: 215 },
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

  // LMB interaction via shared surfacePointer (Agent.md compliant):
  // Dragging shifts the fluorescent pink & federal blue stencil drums interactively
  let startNdcX = 0;
  let startNdcY = 0;
  let startShiftX = 0;
  let startShiftY = 0;
  const pointer = surfacePointer(
    () => true,
    (_ray, first, ndc) => {
      if (first) {
        startNdcX = ndc.x;
        startNdcY = ndc.y;
        startShiftX = manualShift.x;
        startShiftY = manualShift.y;
      } else {
        manualShift.set(
          THREE.MathUtils.clamp(startShiftX + (ndc.x - startNdcX) * 28.0, -24.0, 24.0),
          THREE.MathUtils.clamp(startShiftY + (ndc.y - startNdcY) * 28.0, -24.0, 24.0),
        );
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
          label: '孔版油墨配色 / Riso Inks',
          type: 'select',
          options: [
            { label: '经典三色 · 日光黄 + 荧光粉 + 联邦蓝', value: '0' },
            { label: '复古海报 · 向日葵 + 朱红 + 靛青', value: '1' },
            { label: '植物版画 · 薄荷青 + 珊瑚橙 + 墨绿', value: '2' },
            { label: '标准 CMYK 三原色网点', value: '3' },
          ],
          defaultValue: '0',
        },
        {
          key: 'debugMode',
          label: '分色板诊断 / Separation View',
          type: 'select',
          options: [
            { label: '完整三色减色叠印 / Full 3-Ink Overprint', value: '0' },
            { label: '仅第一版 · 荧光粉分色网点 / Pink Plate', value: '1' },
            { label: '仅第二版 · 联邦蓝与投影 / Blue + Shadow', value: '2' },
            { label: '仅底版 · 暖黄圆盘与纸纹 / Base Plate', value: '3' },
            { label: '套印错位边界叠加检查 / Misregistration Map', value: '4' },
          ],
          defaultValue: '0',
        },
        { key: 'misregister', label: '套印错位距离 / Misregistration (du)', type: 'number', min: 0.0, max: 14.0, step: 0.5, defaultValue: 4.0 },
        { key: 'dotCell', label: '半调网点间距 / Halftone Pitch', type: 'number', min: 3.5, max: 16.0, step: 0.5, defaultValue: 7.5 },
        { key: 'knockout', label: '底色镂空比例 / Under-Color Knockout', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.9 },
        { key: 'paperGrain', label: '纸纹与油墨颗粒 / Paper & Ink Grain', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.85 },
        { key: 'sunRadius', label: '背景色盘半径 / Sun Disc Radius', type: 'number', min: 0, max: 300, step: 5, defaultValue: 215 },
        { key: 'turntable', label: '茶壶缓慢旋转 / Slow Turntable', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
      if (key === 'misregister' && Number(value) === 0) {
        manualShift.set(0, 0);
      }
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDirWorld);
      if (constraints.animate && params.turntable) {
        teapotMesh.rotation.y = -0.32 + elapsedSeconds * 0.28;
      }
      compMat.uniforms.uDotCell.value = Number(params.dotCell);
      compMat.uniforms.uMisregister.value = Number(params.misregister);
      compMat.uniforms.uPaperGrain.value = Number(params.paperGrain);
      compMat.uniforms.uKnockout.value = Number(params.knockout);
      compMat.uniforms.uSunRadius.value = Number(params.sunRadius);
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

      // Transform directional light into camera view space for normal buffer lighting
      camera.updateMatrixWorld();
      viewRot.setFromMatrix4(camera.matrixWorldInverse);
      lightDirView.copy(lightDirWorld).applyMatrix3(viewRot).normalize();

      const prevTarget = renderer.getRenderTarget();
      const prevScissor = renderer.getScissorTest();
      const prevClearColor = renderer.getClearColor(new THREE.Color());
      const prevClearAlpha = renderer.getClearAlpha();

      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 0);

      // Pass 1a: Planar cast shadow into mipmapped shadow buffer
      teapotMesh.material = shadowMat;
      cupMesh.material = shadowMat;
      renderer.setRenderTarget(shadowRT);
      renderer.setViewport(0, 0, w, h);
      renderer.clear(true, false, false);
      renderer.render(scene, camera);

      // Pass 1b: 3D view-space normal + silhouette mask G-Buffer (4x MSAA)
      teapotMesh.material = gbufMat;
      cupMesh.material = gbufMat;
      renderer.setRenderTarget(gbufRT);
      renderer.setViewport(0, 0, w, h);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);

      // Pass 2: Multi-plate Risograph halftone & misregistration composite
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
      return {
        ...stats(3, 5, triCount * 2 + 2, 2, memMiB),
        note: '三色减色叠印 + 15°/75° 防摩尔纹独立网角 + 滚筒套印错位 · 左键拖动可实时偏移分色版',
      };
    },

    dispose() {
      pointer.dispose();
      gbufRT?.dispose();
      shadowRT?.dispose();
      teapotGeo.dispose();
      cupGeo.dispose();
      quadGeo.dispose();
      gbufMat.dispose();
      shadowMat.dispose();
      compMat.dispose();
    },
  };
}
