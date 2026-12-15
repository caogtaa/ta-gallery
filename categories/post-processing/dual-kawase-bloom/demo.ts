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
import prefilterFragRaw from './core/bloom-prefilter.frag.glsl?raw';
import downFragRaw from './core/bloom-downsample.frag.glsl?raw';
import upFragRaw from './core/bloom-upsample.frag.glsl?raw';
import compFragRaw from './core/bloom-composite.frag.glsl?raw';

const MAX_MIPS = 5;

function makeRt(w: number, h: number, useFloat: boolean, withDepth = false): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    depthBuffer: withDepth,
    stencilBuffer: false,
    type: useFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
}

function resolveMips(tier: GlobalConstraints['qualityTier'], override: string): number {
  if (override !== 'auto') return parseInt(override, 10);
  if (tier === 'low') return 3;
  if (tier === 'high') return 5;
  return 4;
}

export function createDualKawaseBloomRuntime(): TechniqueRuntime {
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

  const prefilterPass = makePass(prefilterFragRaw, {
    uSrcTex: { value: null },
    uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
    uThreshold: { value: 1.15 },
    uSoftKnee: { value: 0.55 },
    uUseKaris: { value: 1.0 },
  });

  const downPass = makePass(downFragRaw, {
    uSrcTex: { value: null },
    uTexelSize: { value: new THREE.Vector2(1 / 400, 1 / 300) },
  });

  const upPass = makePass(upFragRaw, {
    uLowMipTex: { value: null },
    uHighMipTex: { value: null },
    uLowTexelSize: { value: new THREE.Vector2(1 / 200, 1 / 150) },
    uScatter: { value: 0.72 },
  });

  const compPass = makePass(compFragRaw, {
    uSceneColor: { value: null },
    uBloomTex: { value: null },
    uIntensity: { value: 0.75 },
    uBloomOnly: { value: 0.0 },
  });

  let sceneTarget: THREE.WebGLRenderTarget | null = null;
  let downTargets: THREE.WebGLRenderTarget[] = [];
  let upTargets: THREE.WebGLRenderTarget[] = [];
  let rtW = 0;
  let rtH = 0;
  let activeMips = 4;

  const params: Record<string, number | boolean | string> = {
    mipLevels: 'auto',
    threshold: 1.15,
    softKnee: 0.55,
    intensity: 0.75,
    scatter: 0.72,
    useKaris: true,
    bloomOnly: false,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'mipLevels',
      label: '金字塔级联层数 (扩散半径)',
      type: 'select',
      options: [
        { label: '跟随全局档位 (3/4/5)', value: 'auto' },
        { label: '3 层 (紧凑光晕)', value: '3' },
        { label: '4 层 (移动端推荐)', value: '4' },
        { label: '5 层 (宽广电影辉光)', value: '5' },
      ],
      defaultValue: 'auto',
    },
    { key: 'threshold', label: '起辉 HDR 阈值', type: 'number', min: 0.4, max: 3.5, step: 0.1, defaultValue: 1.15 },
    { key: 'softKnee', label: 'Soft Knee 软拐点', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.55 },
    { key: 'intensity', label: '辉光强度', type: 'number', min: 0.0, max: 1.8, step: 0.05, defaultValue: 0.75 },
    { key: 'scatter', label: '级联扩散系数 (Scatter)', type: 'number', min: 0.2, max: 0.94, step: 0.04, defaultValue: 0.72 },
    { key: 'useKaris', label: '开启 Karis Average (防高光闪烁)', type: 'boolean', defaultValue: true },
    { key: 'bloomOnly', label: '仅查看提取的辉光金字塔', type: 'boolean', defaultValue: false },
  ];

  const disposePyramid = () => {
    sceneTarget?.dispose();
    downTargets.forEach((t) => t.dispose());
    upTargets.forEach((t) => t.dispose());
    sceneTarget = null;
    downTargets = [];
    upTargets = [];
  };

  return {
    id: 'post-processing/dual-kawase-bloom',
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

      activeMips = resolveMips(constraints.qualityTier, String(params.mipLevels));
      prefilterPass.mat.uniforms.uThreshold.value = Number(params.threshold);
      prefilterPass.mat.uniforms.uSoftKnee.value = Number(params.softKnee);
      prefilterPass.mat.uniforms.uUseKaris.value = params.useKaris ? 1.0 : 0.0;
      upPass.mat.uniforms.uScatter.value = Number(params.scatter);
      compPass.mat.uniforms.uIntensity.value = Number(params.intensity);
      compPass.mat.uniforms.uBloomOnly.value = params.bloomOnly ? 1.0 : 0.0;
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect, _constraints: GlobalConstraints) => {
      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));
      if (!sceneTarget || rtW !== targetW || rtH !== targetH) {
        disposePyramid();
        const supportsFloat =
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float');
        sceneTarget = makeRt(targetW, targetH, supportsFloat, true);
        let mw = Math.max(2, Math.floor(targetW / 2));
        let mh = Math.max(2, Math.floor(targetH / 2));
        for (let i = 0; i < MAX_MIPS; i++) {
          downTargets.push(makeRt(mw, mh, supportsFloat, false));
          if (i < MAX_MIPS - 1) {
            upTargets.push(makeRt(mw, mh, supportsFloat, false));
          }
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

      // Pass 1: HDR Scene Capture
      renderer.setRenderTarget(sceneTarget);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      // Pass 2: Prefilter -> downTargets[0] (1/2 res)
      prefilterPass.mat.uniforms.uSrcTex.value = sceneTarget.texture;
      prefilterPass.mat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
      renderer.setRenderTarget(downTargets[0]);
      renderer.render(prefilterPass.scene, quadCam);

      // Passes 3..M: Progressive Dual Kawase Downsample
      const mips = Math.min(activeMips, MAX_MIPS);
      for (let i = 1; i < mips; i++) {
        const src = downTargets[i - 1];
        downPass.mat.uniforms.uSrcTex.value = src.texture;
        downPass.mat.uniforms.uTexelSize.value.set(1 / src.width, 1 / src.height);
        renderer.setRenderTarget(downTargets[i]);
        renderer.render(downPass.scene, quadCam);
      }

      // Passes M+1..2M-1: Progressive Tent Upsample (no feedback loop!)
      let currentLow: THREE.WebGLRenderTarget = downTargets[mips - 1];
      for (let i = mips - 2; i >= 0; i--) {
        const high = downTargets[i];
        const dst = upTargets[i];
        upPass.mat.uniforms.uLowMipTex.value = currentLow.texture;
        upPass.mat.uniforms.uHighMipTex.value = high.texture;
        upPass.mat.uniforms.uLowTexelSize.value.set(1 / currentLow.width, 1 / currentLow.height);
        renderer.setRenderTarget(dst);
        renderer.render(upPass.scene, quadCam);
        currentLow = dst;
      }

      // Final Uber-Post Composite + AgX Tonemapping
      compPass.mat.uniforms.uSceneColor.value = sceneTarget.texture;
      compPass.mat.uniforms.uBloomTex.value = currentLow.texture;
      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(compPass.scene, quadCam);
    },
    getStats: (): RuntimeStats => {
      // Geometric sum of mip pyramid (assuming mobile R11G11B10F 4 BPP for pyramid + 8 BPP full HDR)
      const fullHdrBw = (rtW * rtH * 8 * 2) / (1024 * 1024);
      const pyramidBw = (rtW * rtH * 0.33 * 4 * 4) / (1024 * 1024);
      return {
        passes: 2 + activeMips * 2 - 1,
        drawCalls: stage.meshes.length + activeMips * 2,
        triangles: countGeometryTriangles(mainScene) + activeMips * 4,
        activeRtCount: 1 + activeMips,
        estimatedRtBandwidthMb: Number((fullHdrBw + pyramidBw).toFixed(2)),
        shadowMapRes: null,
        note: `${activeMips} 级金字塔总像素面积 < 1/3 屏；切至“仅查看辉光”直观观察 Karis 防闪烁效果`,
      };
    },
    dispose: () => {
      disposePyramid();
      stage.dispose();
      quadGeo.dispose();
      prefilterPass.mat.dispose();
      downPass.mat.dispose();
      upPass.mat.dispose();
      compPass.mat.dispose();
    },
  };
}
