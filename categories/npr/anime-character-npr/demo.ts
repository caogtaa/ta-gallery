import * as THREE from 'three';
import { createNprStage } from '@shared/scenes/npr-stage';
import { NPR_COLORS } from '@shared/scenes/npr-courtyard';
import { getSharedWhiteTexture, type LoadedHumanoidInstance } from '@shared/scenes/humanoid-rig';
import { computeLightDirection, countGeometryTriangles, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import depthPreVertRaw from './core/depth-prepass.vert.glsl?raw';
import depthPreFragRaw from './core/depth-prepass.frag.glsl?raw';
import animeVertRaw from './core/anime-npr.vert.glsl?raw';
import animeFragRaw from './core/anime-npr.frag.glsl?raw';

function createDepthPrepassTarget(width: number, height: number): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(width, height);
  depthTexture.format = THREE.DepthFormat;
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;
  return new THREE.WebGLRenderTarget(width, height, {
    depthTexture,
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
}

export function createAnimeCharacterNprRuntime(): TechniqueRuntime {
  const lightDir = new THREE.Vector3(0.5, 0.6, 0.6).normalize();
  const whiteTex = getSharedWhiteTexture();

  const depthVert = stripGlslVersion(depthPreVertRaw);
  const depthFrag = stripGlslVersion(depthPreFragRaw);
  const animeVert = stripGlslVersion(animeVertRaw);
  const animeFrag = stripGlslVersion(animeFragRaw);

  const depthScene = new THREE.Scene();
  const propDepthMaterials: THREE.RawShaderMaterial[] = [];
  let charDepthRoot: THREE.Group | null = null;
  let charDepthMaterials: THREE.RawShaderMaterial[] = [];

  let depthTarget: THREE.WebGLRenderTarget | null = null;
  let depthW = 0;
  let depthH = 0;

  const params: Record<string, number | boolean | string> = {
    rimMode: '1',
    rimPixelWidth: 3.5,
    depthThreshold: 0.18,
    rimIntensity: 0.88,
    shadowThreshold: 0.48,
    hairSpecPower: 0.62,
  };

  const buildCharacterDepthClones = (character: LoadedHumanoidInstance) => {
    if (charDepthRoot) {
      depthScene.remove(charDepthRoot);
      for (const m of charDepthMaterials) m.dispose();
    }
    charDepthRoot = new THREE.Group();
    charDepthMaterials = [];
    for (const info of character.skinnedMeshes) {
      const mat = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: depthVert,
        fragmentShader: depthFrag,
        defines: { USE_SKINNING: '' },
      });
      charDepthMaterials.push(mat);
      const clone = new THREE.SkinnedMesh(info.mesh.geometry, mat);
      clone.frustumCulled = false;
      clone.bind(info.mesh.skeleton, info.mesh.bindMatrix);
      clone.userData.__sourceMesh = info.mesh;
      charDepthRoot.add(clone);
    }
    depthScene.add(charDepthRoot);
  };

  const stage = createNprStage({
    defaultCharacter: 'michelle',
    createMaterial: ({ color, map, isSkinned, isGround }) =>
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: animeVert,
        fragmentShader: animeFrag,
        defines: isSkinned ? { USE_SKINNING: '' } : {},
        uniforms: {
          uSceneDepth: { value: null },
          uBaseMap: { value: map ?? whiteTex },
          uAlbedo: { value: color.clone() },
          uIsGround: { value: isGround ? 1.0 : 0.0 },
          uIsCharacter: { value: isSkinned ? 1.0 : 0.0 },
          uLightDir: { value: lightDir.clone() },
          uCameraPos: { value: new THREE.Vector3() },
          uSunColor: { value: NPR_COLORS.sunColor.clone() },
          uViewportOrigin: { value: new THREE.Vector2(0, 0) },
          uViewportSize: { value: new THREE.Vector2(800, 600) },
          uPixelRatio: { value: 1.0 },
          uCameraNear: { value: 0.25 },
          uCameraFar: { value: 220.0 },
          uRimMode: { value: 1 },
          uRimPixelWidth: { value: 3.5 },
          uDepthThreshold: { value: 0.18 },
          uRimIntensity: { value: 0.88 },
          uShadowThreshold: { value: 0.48 },
          uHairSpecPower: { value: 0.62 },
        },
      }),
    onCharacterLoaded: buildCharacterDepthClones,
  });

  // Add courtyard props to depth prepass scene
  for (const prop of stage.courtyard.props) {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: depthVert,
      fragmentShader: depthFrag,
    });
    propDepthMaterials.push(mat);
    const mesh = new THREE.Mesh(prop.mesh.geometry, mat);
    mesh.position.copy(prop.mesh.position);
    mesh.rotation.copy(prop.mesh.rotation);
    mesh.scale.copy(prop.mesh.scale);
    depthScene.add(mesh);
  }

  const controls: TechniqueControlDef[] = [
    {
      key: 'rimMode',
      label: '边缘光算法 (对比痛点)',
      type: 'select',
      options: [
        { label: '深度偏移等宽 Rim (现代二次元)', value: '1' },
        { label: '传统 Fresnel Rim (对比平面泛白)', value: '0' },
      ],
      defaultValue: '1',
    },
    { key: 'rimPixelWidth', label: '边缘光像素宽度 (px)', type: 'number', min: 1.0, max: 8.0, step: 0.25, defaultValue: 3.5 },
    { key: 'depthThreshold', label: '轮廓深度差阈值 (m)', type: 'number', min: 0.05, max: 0.6, step: 0.02, defaultValue: 0.18 },
    { key: 'rimIntensity', label: '边缘光强度', type: 'number', min: 0.0, max: 1.5, step: 0.05, defaultValue: 0.88 },
    { key: 'shadowThreshold', label: '二次元明暗交界阈值', type: 'number', min: 0.25, max: 0.72, step: 0.02, defaultValue: 0.48 },
    { key: 'hairSpecPower', label: '头部天使环高光', type: 'number', min: 0.0, max: 1.2, step: 0.05, defaultValue: 0.62 },
  ];

  return {
    id: 'npr/anime-character-npr',
    auxiliary: stage.auxiliary,
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.update(elapsed, constraints, lightDir);

      // Keep depth-pass skinned clones synced with animated character transform
      if (charDepthRoot) {
        for (const child of charDepthRoot.children) {
          const src = child.userData.__sourceMesh as THREE.SkinnedMesh | undefined;
          if (src) {
            child.matrixAutoUpdate = false;
            child.matrix.copy(src.matrixWorld);
            child.matrixWorld.copy(src.matrixWorld);
          }
        }
      }

      const sync = (mat: THREE.Material) => {
        if (!(mat instanceof THREE.RawShaderMaterial)) return;
        mat.uniforms.uLightDir.value.copy(lightDir);
        mat.uniforms.uRimMode.value = parseInt(String(params.rimMode), 10);
        mat.uniforms.uRimPixelWidth.value = Number(params.rimPixelWidth);
        mat.uniforms.uDepthThreshold.value = Number(params.depthThreshold);
        mat.uniforms.uRimIntensity.value = Number(params.rimIntensity);
        mat.uniforms.uShadowThreshold.value = Number(params.shadowThreshold);
        mat.uniforms.uHairSpecPower.value = Number(params.hairSpecPower);
        mat.wireframe = constraints.showWireframe;
      };
      for (const p of stage.courtyard.props) sync(p.mesh.material as THREE.Material);
      const ch = stage.getCharacter();
      if (ch) {
        for (const sm of ch.skinnedMeshes) sync(sm.mesh.material as THREE.Material);
      }
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect, _constraints: GlobalConstraints) => {
      const dpr = renderer.getPixelRatio();
      const targetW = Math.max(1, Math.floor(viewport.width * dpr));
      const targetH = Math.max(1, Math.floor(viewport.height * dpr));
      if (!depthTarget || depthW !== targetW || depthH !== targetH) {
        depthTarget?.dispose();
        depthTarget = createDepthPrepassTarget(targetW, targetH);
        depthW = targetW;
        depthH = targetH;
      }

      // Pass 1: Depth Prepass into offscreen DepthTexture
      renderer.setScissorTest(false);
      renderer.setRenderTarget(depthTarget);
      renderer.clear(true, true, false);
      renderer.render(depthScene, camera);

      // Pass 2: Main Anime Forward Pass sampling SceneDepth for crisp rim
      stage.updateSky(camera, lightDir);
      const bindFrameUniforms = (mat: THREE.Material) => {
        if (!(mat instanceof THREE.RawShaderMaterial)) return;
        mat.uniforms.uSceneDepth.value = depthTarget!.depthTexture;
        mat.uniforms.uCameraPos.value.copy(camera.position);
        mat.uniforms.uViewportOrigin.value.set(viewport.x * dpr, viewport.y * dpr);
        mat.uniforms.uViewportSize.value.set(viewport.width * dpr, viewport.height * dpr);
        mat.uniforms.uPixelRatio.value = dpr;
        mat.uniforms.uCameraNear.value = camera.near;
        mat.uniforms.uCameraFar.value = camera.far;
      };
      for (const p of stage.courtyard.props) bindFrameUniforms(p.mesh.material as THREE.Material);
      const ch = stage.getCharacter();
      if (ch) {
        for (const sm of ch.skinnedMeshes) bindFrameUniforms(sm.mesh.material as THREE.Material);
      }

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(stage.scene, camera);
    },
    getStats: (): RuntimeStats => {
      const charCount = stage.getCharacter()?.skinnedMeshes.length ?? 0;
      const depthBw = Number(((depthW * depthH * 4 * 2) / (1024 * 1024)).toFixed(2));
      return {
        passes: 2,
        drawCalls: (stage.courtyard.props.length + charCount) * 2 + 2,
        triangles: countGeometryTriangles(stage.scene) * 2,
        activeRtCount: 1,
        estimatedRtBandwidthMb: depthBw,
        shadowMapRes: null,
        note: '默认匹配 Michelle（复用 Xbot 行走动作）；切换“边缘光算法”对比等宽深度 Rim 与 Fresnel 泛白',
      };
    },
    dispose: () => {
      depthTarget?.dispose();
      stage.dispose();
      for (const m of propDepthMaterials) m.dispose();
      for (const m of charDepthMaterials) m.dispose();
    },
  };
}
