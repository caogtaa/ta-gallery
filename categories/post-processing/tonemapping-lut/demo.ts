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
import tonemapFragRaw from './core/tonemapping-lut.frag.glsl?raw';

type LutPreset = 'neutral' | 'teal-orange' | 'warm-film' | 'bleach-bypass';

function buildProceduralStripLut(preset: LutPreset): THREE.DataTexture {
  const N = 16;
  const width = N * N;
  const height = N;
  const data = new Uint8Array(width * height * 4);

  for (let b = 0; b < N; b++) {
    for (let g = 0; g < N; g++) {
      for (let r = 0; r < N; r++) {
        let cr = r / (N - 1);
        let cg = g / (N - 1);
        let cb = b / (N - 1);
        const luma = cr * 0.299 + cg * 0.587 + cb * 0.114;

        if (preset === 'teal-orange') {
          // Push shadows toward deep cyan-teal and highlights toward warm cinematic amber
          const shadowW = Math.pow(1.0 - luma, 1.6);
          const hiW = Math.pow(luma, 1.4);
          cr = cr * (1.0 - shadowW * 0.22) + hiW * 0.12;
          cg = cg + shadowW * 0.05 + hiW * 0.03;
          cb = cb + shadowW * 0.16 - hiW * 0.11;
          // Gentle S-curve contrast
          cr = cr * cr * (3.0 - 2.0 * cr) * 0.25 + cr * 0.75;
          cg = cg * cg * (3.0 - 2.0 * cg) * 0.25 + cg * 0.75;
          cb = cb * cb * (3.0 - 2.0 * cb) * 0.25 + cb * 0.75;
        } else if (preset === 'warm-film') {
          // Lifted faded warm shadows + soft golden highlights (Kodak Portra vibe)
          cr = 0.03 + cr * 0.99;
          cg = 0.025 + cg * 0.96;
          cb = 0.02 + cb * 0.88;
        } else if (preset === 'bleach-bypass') {
          // High contrast desaturated silver-retention look
          cr = THREE.MathUtils.lerp(cr, luma, 0.48);
          cg = THREE.MathUtils.lerp(cg, luma, 0.48);
          cb = THREE.MathUtils.lerp(cb, luma, 0.42);
          const s = (x: number) => THREE.MathUtils.clamp((x - 0.5) * 1.28 + 0.5, 0, 1);
          cr = s(cr);
          cg = s(cg);
          cb = s(cb);
        }

        const x = b * N + r;
        const y = g;
        const idx = (y * width + x) * 4;
        data[idx] = Math.min(255, Math.max(0, Math.round(cr * 255)));
        data[idx + 1] = Math.min(255, Math.max(0, Math.round(cg * 255)));
        data[idx + 2] = Math.min(255, Math.max(0, Math.round(cb * 255)));
        data[idx + 3] = 255;
      }
    }
  }

  const tex = new THREE.DataTexture(data, width, height);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createTonemappingLutRuntime(): TechniqueRuntime {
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

  const luts: Record<LutPreset, THREE.DataTexture> = {
    neutral: buildProceduralStripLut('neutral'),
    'teal-orange': buildProceduralStripLut('teal-orange'),
    'warm-film': buildProceduralStripLut('warm-film'),
    'bleach-bypass': buildProceduralStripLut('bleach-bypass'),
  };

  const params: Record<string, number | boolean | string> = {
    tonemapMode: '3',
    colorAdjMode: '0',
    exposureEV: 0.0,
    lutPreset: 'neutral',
    lutStrength: 0.85,
    contrast: 1.0,
    saturation: 1.0,
    hueShift: 0.0,
    adjIntensity: 0.75,
  };

  const postGeo = new THREE.PlaneGeometry(2, 2);
  const postMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(fsVertRaw),
    fragmentShader: stripGlslVersion(tonemapFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uLutTex: { value: luts.neutral },
      uTonemapMode: { value: 3 },
      uColorAdjMode: { value: 0 },
      uExposureEV: { value: 0.0 },
      uContrast: { value: 1.0 },
      uSaturation: { value: 1.0 },
      uHueShift: { value: 0.0 },
      uAdjIntensity: { value: 0.75 },
      uLutStrength: { value: 0.85 },
    },
  });
  const postQuad = new THREE.Mesh(postGeo, postMat);
  postQuad.frustumCulled = false;
  postScene.add(postQuad);

  let hdrTarget: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;

  const controls: TechniqueControlDef[] = [
    {
      key: 'tonemapMode',
      label: '色调映射曲线 (观察橙色霓虹!)',
      type: 'select',
      options: [
        { label: 'AgX (现代推荐·保高光色相)', value: '3' },
        { label: 'ACES Filmic (经典电影·橙偏黄)', value: '2' },
        { label: 'Khronos PBR Neutral (真实还原)', value: '4' },
        { label: 'Reinhard (经典低耗·略发灰)', value: '1' },
        { label: 'None / Linear 裁切 (暴露爆白)', value: '0' },
      ],
      defaultValue: '3',
    },
    {
      key: 'colorAdjMode',
      label: '色彩调整子类 (X-PostProcessing-Library)',
      type: 'select',
      options: [
        { label: '标准调色 (Exposure / Contrast / Saturation / Hue)', value: '0' },
        { label: '漂白滤镜 (Bleach Bypass · 银盐高反差)', value: '1' },
        { label: '暖色镜头滤镜 (Lens Filter)', value: '2' },
        { label: '白平衡冷暖分离 (White Balance)', value: '3' },
        { label: '复古双色电影 (Technicolor)', value: '4' },
        { label: '怀旧棕褐胶片 (Grayscale / Sepia)', value: '5' },
      ],
      defaultValue: '0',
    },
    { key: 'exposureEV', label: '曝光补偿 (EV)', type: 'number', min: -2.5, max: 2.5, step: 0.1, defaultValue: 0.0 },
    {
      key: 'lutPreset',
      label: '3D 调色 LUT (16³)',
      type: 'select',
      options: [
        { label: '无调色 (Identity LUT)', value: 'neutral' },
        { label: '青橙电影感 (Teal & Orange)', value: 'teal-orange' },
        { label: '暖调胶片 (Warm Film)', value: 'warm-film' },
        { label: '高反差漂白 (Bleach Bypass)', value: 'bleach-bypass' },
      ],
      defaultValue: 'neutral',
    },
    { key: 'lutStrength', label: 'LUT 混合权重', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.85 },
    { key: 'contrast', label: '对比度 (Contrast)', type: 'number', min: 0.5, max: 1.8, step: 0.05, defaultValue: 1.0 },
    { key: 'saturation', label: '饱和度 (Saturation)', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.0 },
    { key: 'hueShift', label: '色相偏移 (Hue Shift)', type: 'number', min: -0.5, max: 0.5, step: 0.02, defaultValue: 0.0 },
    { key: 'adjIntensity', label: '色彩滤镜子类强度', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.75 },
  ];

  return {
    id: 'post-processing/tonemapping-lut',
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

      const preset = String(params.lutPreset) as LutPreset;
      postMat.uniforms.uLutTex.value = luts[preset] ?? luts.neutral;
      postMat.uniforms.uTonemapMode.value = parseInt(String(params.tonemapMode), 10);
      postMat.uniforms.uColorAdjMode.value = parseInt(String(params.colorAdjMode), 10);
      postMat.uniforms.uExposureEV.value = Number(params.exposureEV);
      postMat.uniforms.uContrast.value = Number(params.contrast);
      postMat.uniforms.uSaturation.value = Number(params.saturation);
      postMat.uniforms.uHueShift.value = Number(params.hueShift);
      postMat.uniforms.uAdjIntensity.value = Number(params.adjIntensity);
      postMat.uniforms.uLutStrength.value = Number(params.lutStrength);
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect, _constraints: GlobalConstraints) => {
      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));
      if (!hdrTarget || rtW !== targetW || rtH !== targetH) {
        hdrTarget?.dispose();
        const supportsFloat =
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float');
        hdrTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
          depthBuffer: true,
          stencilBuffer: false,
          type: supportsFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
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
      renderer.setRenderTarget(hdrTarget);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      postMat.uniforms.uSceneColor.value = hdrTarget.texture;
      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(postScene, postCam);
    },
    getStats: (): RuntimeStats => {
      const bw = Number(((rtW * rtH * 8 * 2) / (1024 * 1024)).toFixed(2));
      return {
        passes: 2,
        drawCalls: stage.meshes.length + 1,
        triangles: countGeometryTriangles(mainScene) + 2,
        activeRtCount: 1,
        estimatedRtBandwidthMb: bw,
        shadowMapRes: null,
        note: '对比左侧橙色高亮度霓虹：ACES 会偏黄，AgX 在高亮处保持纯正橙白过渡',
      };
    },
    dispose: () => {
      hdrTarget?.dispose();
      stage.dispose();
      postGeo.dispose();
      postMat.dispose();
      Object.values(luts).forEach((t) => t.dispose());
    },
  };
}
