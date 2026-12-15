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
import hullVertRaw from './core/inverted-hull.vert.glsl?raw';
import hullFragRaw from './core/inverted-hull.frag.glsl?raw';

export function createInvertedHullOutlineRuntime(): TechniqueRuntime {
  const lightDir = new THREE.Vector3(0.5, 0.6, 0.6).normalize();
  const whiteTex = getSharedWhiteTexture();

  const celVert = stripGlslVersion(celVertRaw);
  const celFrag = stripGlslVersion(celFragRaw);
  const hullVert = stripGlslVersion(hullVertRaw);
  const hullFrag = stripGlslVersion(hullFragRaw);

  const params: Record<string, number | boolean | string> = {
    outlineWidth: 0.017,
    useSmoothNormal: true,
    distanceAdaptive: true,
    colorTintMix: 0.55,
    outlineProps: true,
  };

  const propOutlineGroup = new THREE.Group();
  const propOutlineMeshes: THREE.Mesh[] = [];
  const propOutlineMaterials: THREE.RawShaderMaterial[] = [];

  let charOutlineGroup: THREE.Group | null = null;
  let charOutlineMaterials: THREE.RawShaderMaterial[] = [];

  const createOutlineMaterial = (color: THREE.Color, map: THREE.Texture | null, isSkinned: boolean) =>
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: hullVert,
      fragmentShader: hullFrag,
      defines: isSkinned ? { USE_SKINNING: '' } : undefined,
      side: THREE.BackSide, // Cull Front!
      depthWrite: true,
      depthTest: true,
      uniforms: {
        uBaseMap: { value: map ?? whiteTex },
        uAlbedo: { value: color.clone() },
        uOutlineColor: { value: new THREE.Color('#14121d') },
        uOutlineWidth: { value: 0.017 },
        uUseSmoothNormal: { value: 1.0 },
        uDistanceAdaptive: { value: 1.0 },
        uColorTintMix: { value: 0.55 },
      },
    });

  const attachCharacterOutlines = (character: LoadedHumanoidInstance) => {
    if (charOutlineGroup) {
      charOutlineGroup.parent?.remove(charOutlineGroup);
      for (const m of charOutlineMaterials) m.dispose();
    }
    charOutlineGroup = new THREE.Group();
    charOutlineGroup.name = 'character-outline-clones';
    charOutlineMaterials = [];

    for (const info of character.skinnedMeshes) {
      const mat = createOutlineMaterial(info.color, info.map, true);
      charOutlineMaterials.push(mat);

      const clone = new THREE.SkinnedMesh(info.mesh.geometry, mat);
      clone.frustumCulled = false;
      clone.bind(info.mesh.skeleton, info.mesh.bindMatrix);
      // Attach directly to the same parent node as the source SkinnedMesh so transforms stay identical
      info.mesh.parent?.add(clone);
      clone.userData.__isOutlineClone = true;
      charOutlineGroup.userData.clones = [...(charOutlineGroup.userData.clones ?? []), clone];
    }
  };

  const stage = createNprStage({
    defaultCharacter: 'xbot',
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
          uShadowThreshold: { value: 0.52 },
          uFeather: { value: 0.03 },
          uSpecSize: { value: 0.055 },
          uRimIntensity: { value: 0.42 },
        },
      }),
    onCharacterLoaded: attachCharacterOutlines,
  });

  // Create backface outline clones for all non-ground courtyard props
  for (const prop of stage.courtyard.props) {
    if (prop.isGround) continue;
    const mat = createOutlineMaterial(prop.baseColor, null, false);
    propOutlineMaterials.push(mat);

    const mesh = new THREE.Mesh(prop.mesh.geometry, mat);
    mesh.position.copy(prop.mesh.position);
    mesh.rotation.copy(prop.mesh.rotation);
    mesh.scale.copy(prop.mesh.scale);
    propOutlineGroup.add(mesh);
    propOutlineMeshes.push(mesh);
  }
  stage.scene.add(propOutlineGroup);

  const controls: TechniqueControlDef[] = [
    { key: 'outlineWidth', label: '外扩描边宽度 (m)', type: 'number', min: 0.004, max: 0.042, step: 0.002, defaultValue: 0.017 },
    { key: 'useSmoothNormal', label: '开启平滑法线 (关看硬边裂开)', type: 'boolean', defaultValue: true },
    { key: 'distanceAdaptive', label: '视距自适应线宽', type: 'boolean', defaultValue: true },
    { key: 'colorTintMix', label: '墨线混入固有深色', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.55 },
    { key: 'outlineProps', label: '场景建筑/木箱同步描边', type: 'boolean', defaultValue: true },
  ];

  const syncOutlineMat = (mat: THREE.RawShaderMaterial, wireframe: boolean) => {
    mat.uniforms.uOutlineWidth.value = Number(params.outlineWidth);
    mat.uniforms.uUseSmoothNormal.value = params.useSmoothNormal ? 1.0 : 0.0;
    mat.uniforms.uDistanceAdaptive.value = params.distanceAdaptive ? 1.0 : 0.0;
    mat.uniforms.uColorTintMix.value = Number(params.colorTintMix);
    mat.wireframe = wireframe;
  };

  return {
    id: 'npr/inverted-hull-outline',
    auxiliary: stage.auxiliary,
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.update(elapsed, constraints, lightDir);

      propOutlineGroup.visible = Boolean(params.outlineProps);
      for (const m of propOutlineMaterials) syncOutlineMat(m, constraints.showWireframe);
      for (const m of charOutlineMaterials) syncOutlineMat(m, constraints.showWireframe);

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
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, _viewport: ViewportRect, _constraints: GlobalConstraints) => {
      stage.updateSky(camera, lightDir);
      const setCam = (mat: THREE.Material) => {
        if (mat instanceof THREE.RawShaderMaterial && mat.uniforms.uCameraPos) {
          mat.uniforms.uCameraPos.value.copy(camera.position);
        }
      };
      for (const p of stage.courtyard.props) setCam(p.mesh.material as THREE.Material);
      const ch = stage.getCharacter();
      if (ch) {
        for (const sm of ch.skinnedMeshes) setCam(sm.mesh.material as THREE.Material);
      }
      renderer.render(stage.scene, camera);
    },
    getStats: (): RuntimeStats => {
      const charCount = stage.getCharacter()?.skinnedMeshes.length ?? 0;
      const outlineDC = charCount + (params.outlineProps ? propOutlineMeshes.length : 0);
      return {
        passes: 2,
        drawCalls: stage.courtyard.props.length + charCount + outlineDC + 2,
        triangles: countGeometryTriangles(stage.scene),
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: '关闭“开启平滑法线”可立刻观察左侧木箱与牌坊 90° 硬边裂开；顶点量翻倍但零 RT 带宽',
      };
    },
    dispose: () => {
      stage.dispose();
      for (const m of propOutlineMaterials) m.dispose();
      for (const m of charOutlineMaterials) m.dispose();
    },
  };
}
