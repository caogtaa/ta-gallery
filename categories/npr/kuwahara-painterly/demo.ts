import * as THREE from 'three';
import { createNprStage } from '@shared/scenes/npr-stage';
import { NPR_COLORS } from '@shared/scenes/npr-courtyard';
import { getSharedWhiteTexture } from '@shared/scenes/humanoid-rig';
import { computeLightDirection, countGeometryTriangles, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import celVertRaw from '../cel-toon-ramp/core/cel-toon.vert.glsl?raw';
import celFragRaw from '../cel-toon-ramp/core/cel-toon.frag.glsl?raw';
import fsVertRaw from './core/fullscreen.vert.glsl?raw';
import tensorFragRaw from './core/structure-tensor.frag.glsl?raw';
import kuwaharaFragRaw from './core/anisotropic-kuwahara.frag.glsl?raw';

function createColorTarget(w: number, h: number, withDepth: boolean): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(w, h, {
    depthBuffer: withDepth,
    stencilBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
}

function resolveRadius(tier: GlobalConstraints['qualityTier'], override: string): number {
  if (override !== 'auto') return parseInt(override, 10);
  if (tier === 'low') return 3;
  if (tier === 'high') return 6;
  return 5;
}

export function createKuwaharaPainterlyRuntime(): TechniqueRuntime {
  const lightDir = new THREE.Vector3(0.5, 0.6, 0.6).normalize();
  const whiteTex = getSharedWhiteTexture();

  const celVert = stripGlslVersion(celVertRaw);
  const celFrag = stripGlslVersion(celFragRaw);
  const fsVert = stripGlslVersion(fsVertRaw);

  const tensorScene = new THREE.Scene();
  const kuwaharaScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  let sceneTarget: THREE.WebGLRenderTarget | null = null;
  let tensorTarget: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;

  const params: Record<string, number | boolean | string> = {
    radiusPreset: 'auto',
    sharpness: 8.5,
    anisotropyScale: 1.15,
    watercolorEdge: 0.35,
    paperGrain: 0.22,
  };

  const stage = createNprStage({
    defaultCharacter: 'soldier',
    createMaterial: ({ color, map, isSkinned, isGround }) =>
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: celVert,
        fragmentShader: celFrag,
        defines: isSkinned ? { USE_SKINNING: '' } : undefined,
        uniforms: {
          uBaseMap: { value: map ?? whiteTex },
          uAlbedo: { value: color.clone() },
          uIsGround: { value: isGround ? 1.0 : 0.0 },
          uLightDir: { value: lightDir.clone() },
          uCameraPos: { value: new THREE.Vector3() },
          uSunColor: { value: NPR_COLORS.sunColor.clone() },
          uShadowTint: { value: NPR_COLORS.shadowCoolTint.clone() },
          uBandCount: { value: 4 },
          uShadowThreshold: { value: 0.48 },
          uFeather: { value: 0.1 }, // Slightly richer base shading gives Kuwahara better painterly variance
          uSpecSize: { value: 0.08 },
          uRimIntensity: { value: 0.45 },
        },
      }),
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const tensorMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: fsVert,
    fragmentShader: stripGlslVersion(tensorFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
    },
  });
  const tensorQuad = new THREE.Mesh(quadGeo, tensorMat);
  tensorQuad.frustumCulled = false;
  tensorScene.add(tensorQuad);

  const kuwaharaMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: fsVert,
    fragmentShader: stripGlslVersion(kuwaharaFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uTensorMap: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
      uRadius: { value: 5 },
      uSharpness: { value: 8.5 },
      uAnisotropyScale: { value: 1.15 },
      uWatercolorEdge: { value: 0.35 },
      uPaperGrain: { value: 0.22 },
    },
  });
  const kuwaharaQuad = new THREE.Mesh(quadGeo, kuwaharaMat);
  kuwaharaQuad.frustumCulled = false;
  kuwaharaScene.add(kuwaharaQuad);

  let activeRadius = 5;

  const controls: TechniqueControlDef[] = [
    {
      key: 'radiusPreset',
      label: '笔触滤波半径 (taps/px)',
      type: 'select',
      options: [
        { label: '跟随全局档位 (3/5/6)', value: 'auto' },
        { label: '半径 3 (49 taps · 细节较清)', value: '3' },
        { label: '半径 5 (121 taps · 标准油画)', value: '5' },
        { label: '半径 7 (225 taps · 厚涂糊脸)', value: '7' },
      ],
      defaultValue: 'auto',
    },
    { key: 'sharpness', label: '色块方差锐度 q', type: 'number', min: 2.0, max: 16.0, step: 0.5, defaultValue: 8.5 },
    { key: 'anisotropyScale', label: '沿边缘拉伸各向异性', type: 'number', min: 0.0, max: 1.6, step: 0.05, defaultValue: 1.15 },
    { key: 'watercolorEdge', label: '水彩颜料边缘沉淀', type: 'number', min: 0.0, max: 0.9, step: 0.05, defaultValue: 0.35 },
    { key: 'paperGrain', label: '冷压画布纸纹', type: 'number', min: 0.0, max: 0.5, step: 0.02, defaultValue: 0.22 },
  ];

  return {
    id: 'npr/kuwahara-painterly',
    auxiliary: stage.auxiliary,
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.update(elapsed, constraints, lightDir);

      const syncBase = (mat: THREE.Material) => {
        if (mat instanceof THREE.RawShaderMaterial) {
          mat.uniforms.uLightDir.value.copy(lightDir);
          mat.wireframe = constraints.showWireframe;
        }
      };
      for (const p of stage.courtyard.props) syncBase(p.mesh.material as THREE.Material);
      const ch = stage.getCharacter();
      if (ch) {
        for (const sm of ch.skinnedMeshes) syncBase(sm.mesh.material as THREE.Material);
      }

      activeRadius = resolveRadius(constraints.qualityTier, String(params.radiusPreset));
      kuwaharaMat.uniforms.uRadius.value = activeRadius;
      kuwaharaMat.uniforms.uSharpness.value = Number(params.sharpness);
      kuwaharaMat.uniforms.uAnisotropyScale.value = Number(params.anisotropyScale);
      kuwaharaMat.uniforms.uWatercolorEdge.value = Number(params.watercolorEdge);
      kuwaharaMat.uniforms.uPaperGrain.value = Number(params.paperGrain);
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect, _constraints: GlobalConstraints) => {
      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));
      if (!sceneTarget || !tensorTarget || rtW !== targetW || rtH !== targetH) {
        sceneTarget?.dispose();
        tensorTarget?.dispose();
        sceneTarget = createColorTarget(targetW, targetH, true);
        tensorTarget = createColorTarget(targetW, targetH, false);
        rtW = targetW;
        rtH = targetH;
      }

      stage.updateSky(camera, lightDir);
      const setCam = (mat: THREE.Material) => {
        if (mat instanceof THREE.RawShaderMaterial) mat.uniforms.uCameraPos.value.copy(camera.position);
      };
      for (const p of stage.courtyard.props) setCam(p.mesh.material as THREE.Material);
      const ch = stage.getCharacter();
      if (ch) {
        for (const sm of ch.skinnedMeshes) setCam(sm.mesh.material as THREE.Material);
      }

      renderer.setScissorTest(false);

      // Pass 1: Base stylized scene capture
      renderer.setRenderTarget(sceneTarget);
      renderer.clear(true, true, false);
      renderer.render(stage.scene, camera);

      // Pass 2: Smoothed Structure Tensor
      tensorMat.uniforms.uSceneColor.value = sceneTarget.texture;
      tensorMat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
      renderer.setRenderTarget(tensorTarget);
      renderer.clear(true, false, false);
      renderer.render(tensorScene, postCam);

      // Pass 3: Anisotropic Kuwahara Oil/Watercolor Composite
      kuwaharaMat.uniforms.uSceneColor.value = sceneTarget.texture;
      kuwaharaMat.uniforms.uTensorMap.value = tensorTarget.texture;
      kuwaharaMat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(kuwaharaScene, postCam);
    },
    getStats: (): RuntimeStats => {
      const charCount = stage.getCharacter()?.skinnedMeshes.length ?? 0;
      const bw = Number(((rtW * rtH * 8 * 2) / (1024 * 1024)).toFixed(2));
      const taps = (activeRadius * 2 + 1) * (activeRadius * 2 + 1);
      return {
        passes: 3,
        drawCalls: stage.courtyard.props.length + charCount + 4,
        triangles: countGeometryTriangles(stage.scene) + 4,
        activeRtCount: 2,
        estimatedRtBandwidthMb: bw,
        shadowMapRes: null,
        note: `当前半径 r=${activeRadius}（约 ${taps} taps/px）；拉至 r=7 观察浓郁油画感与人物脸部糊平取舍`,
      };
    },
    dispose: () => {
      sceneTarget?.dispose();
      tensorTarget?.dispose();
      stage.dispose();
      quadGeo.dispose();
      tensorMat.dispose();
      kuwaharaMat.dispose();
    },
  };
}
