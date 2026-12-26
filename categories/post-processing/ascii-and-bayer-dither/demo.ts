import * as THREE from 'three';
import {
  createPostStage,
  POST_STAGE_SCENE_FRAG,
  POST_STAGE_SCENE_VERT,
} from '@shared/scenes/post-stage';
import {
  computeLightDirection,
  countGeometryTriangles,
  createRawGLSL3Material,
} from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import fsVertSrc from './core/fullscreen.vert.glsl?raw';
import asciiFragSrc from './core/ascii-dither.frag.glsl?raw';

const ID = 'post-processing/ascii-and-bayer-dither';

/**
 * Bake procedural 14-slot ASCII glyph atlas on startup (zero external assets):
 * Slots 0..9  = 10-step luminance ramp (' .:-=+*#%@')
 * Slots 10..13 = crisp directional edge strokes ('|', '-', '/', '\')
 */
function bakeAsciiAtlasTexture(): THREE.CanvasTexture {
  const slot = 64;
  const count = 14;
  const canvas = document.createElement('canvas');
  canvas.width = slot * count;
  canvas.height = slot;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 46px "JetBrains Mono", Consolas, "Courier New", monospace';

  const ramp = [' ', '.', ':', '-', '=', '+', '*', '#', '%', '@'];
  for (let i = 0; i < ramp.length; i++) {
    ctx.fillText(ramp[i], i * slot + slot * 0.5, slot * 0.53);
  }

  // Crisp vector edge glyphs (slots 10='|', 11='-', 12='/', 13='\')
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 7.5;
  ctx.lineCap = 'round';
  const drawLine = (idx: number, x0: number, y0: number, x1: number, y1: number) => {
    const ox = idx * slot;
    ctx.beginPath();
    ctx.moveTo(ox + x0 * slot, y0 * slot);
    ctx.lineTo(ox + x1 * slot, y1 * slot);
    ctx.stroke();
  };
  drawLine(10, 0.5, 0.14, 0.5, 0.86);   // '|'
  drawLine(11, 0.14, 0.5, 0.86, 0.5);   // '-'
  drawLine(12, 0.20, 0.82, 0.80, 0.18); // '/'
  drawLine(13, 0.20, 0.18, 0.80, 0.82); // '\'

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Bake bold geometric editorial uppercase letters for Scaled Typography mode. */
function bakeEditorialAtlasTexture(): THREE.CanvasTexture {
  const slot = 64;
  const letters = ['T', 'A', 'G', 'A', 'L', 'L', 'E', 'R'];
  const canvas = document.createElement('canvas');
  canvas.width = slot * letters.length;
  canvas.height = slot;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 54px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  for (let i = 0; i < letters.length; i++) {
    ctx.fillText(letters[i], i * slot + slot * 0.5, slot * 0.54);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function createAsciiAndBayerDitherRuntime(): TechniqueRuntime {
  const mainScene = new THREE.Scene();
  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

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

  const asciiAtlas = bakeAsciiAtlasTexture();
  const editorialAtlas = bakeEditorialAtlasTexture();
  const cursor = new THREE.Vector3(0.5, 0.5, 0.0);

  const postGeo = new THREE.PlaneGeometry(2, 2);
  const postMat = createRawGLSL3Material({
    vertexShader: fsVertSrc,
    fragmentShader: asciiFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uDepthTex: { value: null },
      uAsciiAtlas: { value: asciiAtlas },
      uEditorialAtlas: { value: editorialAtlas },
      uRes: { value: new THREE.Vector2(800, 600) },
      uTime: { value: 0 },
      uMode: { value: 0 },
      uPalette: { value: 0 },
      uBayerOrder: { value: 2 },
      uCellSize: { value: 9.0 },
      uEdgeThresh: { value: 0.42 },
      uContrast: { value: 0.95 },
      uScanline: { value: 0.25 },
      uCursor: { value: cursor },
    },
  });
  const postQuad = new THREE.Mesh(postGeo, postMat);
  postQuad.frustumCulled = false;
  postScene.add(postQuad);

  let hdrTarget: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;

  const params: Record<string, number | boolean | string> = {
    mode: '0',
    palette: '0',
    bayerOrder: '2',
    cellSize: 9.0,
    edgeThresh: 0.42,
    contrast: 0.95,
    scanline: 0.25,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'mode',
      label: '字符 / 抖动模式 / Stylize Mode',
      type: 'select',
      options: [
        { label: '边缘感知 ASCII 终端 (Sobel 方向字形 | - / \\)', value: '0' },
        { label: '经典明度 ASCII 字符矩阵 (无边缘字形对比)', value: '1' },
        { label: '编辑风变字号排版 (awesome-ai-art · Built from letters)', value: '2' },
        { label: '1-bit Bayer 有序抖动桌面 (awesome-ai-art · 1984 Mac)', value: '3' },
      ],
      defaultValue: '0',
    },
    {
      key: 'palette',
      label: '显示配色 / Color Palette',
      type: 'select',
      options: [
        { label: '场景原色着色 / Scene Color Tinted', value: '0' },
        { label: '荧光绿 CRT 终端 / Phosphor Green', value: '1' },
        { label: '复古琥珀终端 / Retro Amber CRT', value: '2' },
        { label: '瑞士编辑红白 / Swiss Editorial Crimson', value: '3' },
        { label: '1984 1-bit 黑白桌面 / Classic Mac B&W', value: '4' },
      ],
      defaultValue: '0',
    },
    {
      key: 'bayerOrder',
      label: 'Bayer 矩阵阶数 (1-bit 模式)',
      type: 'select',
      options: [
        { label: '2×2 Bayer (4 阶粗网)', value: '0' },
        { label: '4×4 Bayer (16 阶复古)', value: '1' },
        { label: '8×8 Bayer (64 阶精细 · 原版)', value: '2' },
      ],
      defaultValue: '2',
    },
    { key: 'cellSize', label: '字符/像素晶格尺寸 (px)', type: 'number', min: 5.0, max: 20.0, step: 1.0, defaultValue: 9.0 },
    { key: 'edgeThresh', label: '边缘字形/轮廓阈值 / Edge Threshold', type: 'number', min: 0.15, max: 1.2, step: 0.05, defaultValue: 0.42 },
    { key: 'contrast', label: '明暗反差 / Tone Gamma', type: 'number', min: 0.55, max: 1.6, step: 0.05, defaultValue: 0.95 },
    { key: 'scanline', label: 'CRT 扫描线强度 / Scanlines', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.25 },
  ];

  // LMB interaction via shared surfacePointer (Agent.md compliant):
  // Dragging projects an interactive ASCII/Bayer magnetic ripple & decode spotlight
  let cursorTarget = 0;
  const pointer = surfacePointer(
    () => true,
    (_ray, _first, ndc) => {
      cursor.x = ndc.x * 0.5 + 0.5;
      cursor.y = ndc.y * 0.5 + 0.5;
      cursorTarget = 1.0;
      return true;
    },
  );

  const disposeTargets = () => {
    hdrTarget?.depthTexture?.dispose();
    hdrTarget?.dispose();
    hdrTarget = null;
  };

  let lastTime = -1;

  return {
    id: ID,
    inputScenes: [mainScene],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed: number, constraints: GlobalConstraints) => {
      const dt = lastTime >= 0 ? Math.min(Math.max(elapsed - lastTime, 0), 0.1) : 0.016;
      lastTime = elapsed;
      if (!pointer.active) cursorTarget = 0;
      cursor.z = THREE.MathUtils.lerp(cursor.z, cursorTarget, 1.0 - Math.exp(-dt * 14.0));

      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.updateAnimation(elapsed, constraints.animate);

      for (const m of sceneMaterials) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.wireframe = constraints.showWireframe;
      }

      postMat.uniforms.uTime.value = constraints.animate ? elapsed : 1.0;
      postMat.uniforms.uMode.value = parseInt(String(params.mode), 10);
      postMat.uniforms.uPalette.value = parseInt(String(params.palette), 10);
      postMat.uniforms.uBayerOrder.value = parseInt(String(params.bayerOrder), 10);
      postMat.uniforms.uCellSize.value = Number(params.cellSize);
      postMat.uniforms.uEdgeThresh.value = Number(params.edgeThresh);
      postMat.uniforms.uContrast.value = Number(params.contrast);
      postMat.uniforms.uScanline.value = Number(params.scanline);
    },
    prepareFrame: () => {},
    renderViewport: (renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, viewport: ViewportRect) => {
      pointer.bind(renderer.domElement, camera, viewport);
      const w = Math.max(2, Math.floor(viewport.width));
      const h = Math.max(2, Math.floor(viewport.height));

      if (!hdrTarget || rtW !== w || rtH !== h) {
        disposeTargets();
        const supportsFloat =
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float');
        const depthTex = new THREE.DepthTexture(w, h);
        depthTex.format = THREE.DepthFormat;
        depthTex.type = THREE.UnsignedIntType;
        depthTex.minFilter = THREE.NearestFilter;
        depthTex.magFilter = THREE.NearestFilter;

        hdrTarget = new THREE.WebGLRenderTarget(w, h, {
          depthBuffer: true,
          stencilBuffer: false,
          depthTexture: depthTex,
          type: supportsFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
        });
        rtW = w;
        rtH = h;
      }

      for (const m of sceneMaterials) {
        m.uniforms.uCameraPos.value.copy(camera.position);
      }

      const prevScissor = renderer.getScissorTest();
      renderer.setScissorTest(false);
      renderer.setRenderTarget(hdrTarget);
      renderer.setViewport(0, 0, w, h);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      postMat.uniforms.uSceneColor.value = hdrTarget.texture;
      postMat.uniforms.uDepthTex.value = hdrTarget.depthTexture;
      postMat.uniforms.uRes.value.set(w, h);

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(postScene, postCam);
      renderer.setScissorTest(prevScissor);
    },
    getStats: (): RuntimeStats => {
      const bw = Number(((rtW * rtH * 16) / (1024 * 1024)).toFixed(2));
      return {
        passes: 2,
        drawCalls: stage.meshes.length + 1,
        triangles: countGeometryTriangles(mainScene) + 2,
        activeRtCount: 1,
        estimatedRtBandwidthMb: bw,
        shadowMapRes: null,
        note: '程序化 ASCII 字形图集 + Sobel 方向边字符替换 + 8×8 Bayer 位运算抖动 · 左键按住拖动激起涟漪并透视原画面',
      };
    },
    dispose: () => {
      pointer.dispose();
      disposeTargets();
      stage.dispose();
      asciiAtlas.dispose();
      editorialAtlas.dispose();
      postGeo.dispose();
      postMat.dispose();
    },
  };
}
