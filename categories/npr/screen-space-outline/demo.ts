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
import celVertRaw from '../cel-toon-ramp/core/cel-toon.vert.glsl?raw';
import celFragRaw from '../cel-toon-ramp/core/cel-toon.frag.glsl?raw';
import normVertRaw from './core/normal-pass.vert.glsl?raw';
import normFragRaw from './core/normal-pass.frag.glsl?raw';
import fsVertRaw from './core/fullscreen.vert.glsl?raw';
import outlineFragRaw from './core/screen-outline.frag.glsl?raw';

function createColorDepthTarget(w: number, h: number): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(w, h);
  depthTexture.format = THREE.DepthFormat;
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;
  return new THREE.WebGLRenderTarget(w, h, {
    depthTexture,
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
}

function createNormalTarget(w: number, h: number): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(w, h, {
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
}

export function createScreenSpaceOutlineRuntime(): TechniqueRuntime {
  const lightDir = new THREE.Vector3(0.5, 0.6, 0.6).normalize();
  const whiteTex = getSharedWhiteTexture();

  const celVert = stripGlslVersion(celVertRaw);
  const celFrag = stripGlslVersion(celFragRaw);
  const normVert = stripGlslVersion(normVertRaw);
  const normFrag = stripGlslVersion(normFragRaw);

  const normalScene = new THREE.Scene();
  const propNormalMaterials: THREE.RawShaderMaterial[] = [];
  let charNormalRoot: THREE.Group | null = null;
  let charNormalMaterials: THREE.RawShaderMaterial[] = [];

  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  let colorDepthTarget: THREE.WebGLRenderTarget | null = null;
  let normalTarget: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;

  const params: Record<string, number | boolean | string> = {
    outlineThickness: 1.5,
    depthThreshold: 0.045,
    normalThreshold: 0.42,
    grazingScale: 7.5,
    outlineOpacity: 0.9,
    debugView: '0',
  };

  const buildCharNormalClones = (character: LoadedHumanoidInstance) => {
    if (charNormalRoot) {
      normalScene.remove(charNormalRoot);
      for (const m of charNormalMaterials) m.dispose();
    }
    charNormalRoot = new THREE.Group();
    charNormalMaterials = [];
    for (const info of character.skinnedMeshes) {
      const mat = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: normVert,
        fragmentShader: normFrag,
        defines: { USE_SKINNING: '' },
        uniforms: { uMaterialId: { value: 0.95 } },
      });
      charNormalMaterials.push(mat);
      const clone = new THREE.SkinnedMesh(info.mesh.geometry, mat);
      clone.frustumCulled = false;
      clone.bind(info.mesh.skeleton, info.mesh.bindMatrix);
      clone.userData.__sourceMesh = info.mesh;
      charNormalRoot.add(clone);
    }
    normalScene.add(charNormalRoot);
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
          uBandCount: { value: 3 },
          uShadowThreshold: { value: 0.5 },
          uFeather: { value: 0.032 },
          uSpecSize: { value: 0.05 },
          uRimIntensity: { value: 0.35 },
        },
      }),
    onCharacterLoaded: buildCharNormalClones,
  });

  for (const prop of stage.courtyard.props) {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: normVert,
      fragmentShader: normFrag,
      uniforms: { uMaterialId: { value: prop.materialId / 6.0 } },
    });
    propNormalMaterials.push(mat);
    const mesh = new THREE.Mesh(prop.mesh.geometry, mat);
    mesh.position.copy(prop.mesh.position);
    mesh.rotation.copy(prop.mesh.rotation);
    mesh.scale.copy(prop.mesh.scale);
    normalScene.add(mesh);
  }

  const postGeo = new THREE.PlaneGeometry(2, 2);
  const postMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(fsVertRaw),
    fragmentShader: stripGlslVersion(outlineFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uSceneDepth: { value: null },
      uViewNormalMap: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
      uCameraNear: { value: 0.25 },
      uCameraFar: { value: 220.0 },
      uOutlineThickness: { value: 1.5 },
      uDepthThreshold: { value: 0.045 },
      uNormalThreshold: { value: 0.42 },
      uGrazingScale: { value: 7.5 },
      uOutlineOpacity: { value: 0.9 },
      uDebugView: { value: 0 },
    },
  });
  const postQuad = new THREE.Mesh(postGeo, postMat);
  postQuad.frustumCulled = false;
  postScene.add(postQuad);

  const controls: TechniqueControlDef[] = [
    {
      key: 'debugView',
      label: '视图模式 (解剖边缘来源)',
      type: 'select',
      options: [
        { label: '完整屏幕描边合成', value: '0' },
        { label: '白底纯线稿 (Ink-Only)', value: '1' },
        { label: '仅深度外轮廓 (Depth)', value: '2' },
        { label: '仅法线内折痕 (Normal)', value: '3' },
      ],
      defaultValue: '0',
    },
    { key: 'outlineThickness', label: '线宽跨度 (px)', type: 'number', min: 1.0, max: 4.0, step: 0.5, defaultValue: 1.5 },
    { key: 'depthThreshold', label: '深度边缘灵敏度', type: 'number', min: 0.01, max: 0.14, step: 0.005, defaultValue: 0.045 },
    { key: 'normalThreshold', label: '法线折痕灵敏度', type: 'number', min: 0.15, max: 0.9, step: 0.05, defaultValue: 0.42 },
    { key: 'grazingScale', label: '掠射角防地面误检 (拉0看Bug)', type: 'number', min: 0.0, max: 14.0, step: 0.5, defaultValue: 7.5 },
    { key: 'outlineOpacity', label: '墨线不透明度', type: 'number', min: 0.2, max: 1.0, step: 0.05, defaultValue: 0.9 },
  ];

  return {
    id: 'npr/screen-space-outline',
    auxiliary: stage.auxiliary,
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.update(elapsed, constraints, lightDir);

      if (charNormalRoot) {
        for (const child of charNormalRoot.children) {
          const src = child.userData.__sourceMesh as THREE.SkinnedMesh | undefined;
          if (src) {
            child.matrixAutoUpdate = false;
            child.matrix.copy(src.matrixWorld);
            child.matrixWorld.copy(src.matrixWorld);
          }
        }
      }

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

      postMat.uniforms.uOutlineThickness.value = Number(params.outlineThickness);
      postMat.uniforms.uDepthThreshold.value = Number(params.depthThreshold);
      postMat.uniforms.uNormalThreshold.value = Number(params.normalThreshold);
      postMat.uniforms.uGrazingScale.value = Number(params.grazingScale);
      postMat.uniforms.uOutlineOpacity.value = Number(params.outlineOpacity);
      postMat.uniforms.uDebugView.value = parseInt(String(params.debugView), 10);
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect, _constraints: GlobalConstraints) => {
      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));
      if (!colorDepthTarget || !normalTarget || rtW !== targetW || rtH !== targetH) {
        colorDepthTarget?.dispose();
        normalTarget?.dispose();
        colorDepthTarget = createColorDepthTarget(targetW, targetH);
        normalTarget = createNormalTarget(targetW, targetH);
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

      // Pass 1: Color + Depth
      renderer.setRenderTarget(colorDepthTarget);
      renderer.clear(true, true, false);
      renderer.render(stage.scene, camera);

      // Pass 2: View-Space Normal + MaterialID (clear to neutral view normal + sky id)
      const prevClear = renderer.getClearColor(new THREE.Color());
      const prevAlpha = renderer.getClearAlpha();
      renderer.setRenderTarget(normalTarget);
      renderer.setClearColor(new THREE.Color(0.5, 0.5, 1.0), 0.0);
      renderer.clear(true, true, false);
      renderer.render(normalScene, camera);
      renderer.setClearColor(prevClear, prevAlpha);

      // Pass 3: Fullscreen Roberts Cross Outline Composite
      postMat.uniforms.uSceneColor.value = colorDepthTarget.texture;
      postMat.uniforms.uSceneDepth.value = colorDepthTarget.depthTexture;
      postMat.uniforms.uViewNormalMap.value = normalTarget.texture;
      postMat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
      postMat.uniforms.uCameraNear.value = camera.near;
      postMat.uniforms.uCameraFar.value = camera.far;

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(postScene, postCam);
    },
    getStats: (): RuntimeStats => {
      const charCount = stage.getCharacter()?.skinnedMeshes.length ?? 0;
      const bw = Number(((rtW * rtH * 12 * 2) / (1024 * 1024)).toFixed(2));
      return {
        passes: 3,
        drawCalls: (stage.courtyard.props.length + charCount) * 2 + 3,
        triangles: countGeometryTriangles(stage.scene) * 2 + 2,
        activeRtCount: 2,
        estimatedRtBandwidthMb: bw,
        shadowMapRes: null,
        note: '切至“白底纯线稿”可看清 Soldier 制服褶皱与牌坊内折痕；把掠射角保护拉到 0 可复现地面变黑',
      };
    },
    dispose: () => {
      colorDepthTarget?.dispose();
      normalTarget?.dispose();
      stage.dispose();
      postGeo.dispose();
      postMat.dispose();
      for (const m of propNormalMaterials) m.dispose();
      for (const m of charNormalMaterials) m.dispose();
    },
  };
}
