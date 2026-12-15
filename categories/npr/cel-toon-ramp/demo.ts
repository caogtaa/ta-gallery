import * as THREE from 'three';
import { createNprStage, type NprStageOptions } from '@shared/scenes/npr-stage';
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
import celVertRaw from './core/cel-toon.vert.glsl?raw';
import celFragRaw from './core/cel-toon.frag.glsl?raw';

export function createCelMaterialFactory(lightDir: THREE.Vector3): NprStageOptions['createMaterial'] {
  const whiteTex = getSharedWhiteTexture();
  const vertSrc = stripGlslVersion(celVertRaw);
  const fragSrc = stripGlslVersion(celFragRaw);

  return ({ color, map, isSkinned, isGround }) =>
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vertSrc,
      fragmentShader: fragSrc,
      defines: isSkinned ? { USE_SKINNING: '' } : {},
      uniforms: {
        uBaseMap: { value: map ?? whiteTex },
        uAlbedo: { value: color.clone() },
        uIsGround: { value: isGround ? 1.0 : 0.0 },
        uLightDir: { value: lightDir },
        uCameraPos: { value: new THREE.Vector3() },
        uSunColor: { value: NPR_COLORS.sunColor.clone() },
        uShadowTint: { value: NPR_COLORS.shadowCoolTint.clone() },
        uBandCount: { value: 3 },
        uShadowThreshold: { value: 0.52 },
        uFeather: { value: 0.032 },
        uSpecSize: { value: 0.06 },
        uRimIntensity: { value: 0.55 },
      },
    });
}

export function createCelToonRampRuntime(): TechniqueRuntime {
  const lightDir = new THREE.Vector3(0.5, 0.6, 0.6).normalize();
  const params: Record<string, number | boolean | string> = {
    bandCount: '3',
    shadowThreshold: 0.52,
    feather: 0.032,
    specSize: 0.06,
    rimIntensity: 0.55,
  };

  const stage = createNprStage({
    defaultCharacter: 'xbot',
    createMaterial: createCelMaterialFactory(lightDir),
  });

  const controls: TechniqueControlDef[] = [
    {
      key: 'bandCount',
      label: '色阶分层数',
      type: 'select',
      options: [
        { label: '2 阶 (经典硬赛璐璐)', value: '2' },
        { label: '3 阶 (标准二次元)', value: '3' },
        { label: '4 阶 (柔和插画)', value: '4' },
      ],
      defaultValue: '3',
    },
    { key: 'shadowThreshold', label: '明暗交界阈值', type: 'number', min: 0.25, max: 0.75, step: 0.02, defaultValue: 0.52 },
    { key: 'feather', label: '交界羽化柔度', type: 'number', min: 0.005, max: 0.16, step: 0.005, defaultValue: 0.032 },
    { key: 'specSize', label: '风格化高光大小', type: 'number', min: 0.01, max: 0.2, step: 0.01, defaultValue: 0.06 },
    { key: 'rimIntensity', label: 'Fresnel 边缘光强度', type: 'number', min: 0.0, max: 1.2, step: 0.05, defaultValue: 0.55 },
  ];

  const syncMat = (mat: THREE.Material, wireframe: boolean) => {
    if (!(mat instanceof THREE.RawShaderMaterial)) return;
    mat.uniforms.uBandCount.value = parseInt(String(params.bandCount), 10);
    mat.uniforms.uShadowThreshold.value = Number(params.shadowThreshold);
    mat.uniforms.uFeather.value = Number(params.feather);
    mat.uniforms.uSpecSize.value = Number(params.specSize);
    mat.uniforms.uRimIntensity.value = Number(params.rimIntensity);
    mat.wireframe = wireframe;
  };

  return {
    id: 'npr/cel-toon-ramp',
    auxiliary: stage.auxiliary,
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.update(elapsed, constraints, lightDir);

      for (const p of stage.courtyard.props) syncMat(p.mesh.material as THREE.Material, constraints.showWireframe);
      const ch = stage.getCharacter();
      if (ch) {
        for (const sm of ch.skinnedMeshes) syncMat(sm.mesh.material as THREE.Material, constraints.showWireframe);
      }
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, _viewport: ViewportRect, _constraints: GlobalConstraints) => {
      stage.updateSky(camera, lightDir);
      const setCam = (mat: THREE.Material) => {
        if (mat instanceof THREE.RawShaderMaterial) mat.uniforms.uCameraPos.value.copy(camera.position);
      };
      for (const p of stage.courtyard.props) setCam(p.mesh.material as THREE.Material);
      const ch = stage.getCharacter();
      if (ch) {
        for (const sm of ch.skinnedMeshes) setCam(sm.mesh.material as THREE.Material);
      }
      renderer.render(stage.scene, camera);
    },
    getStats: (): RuntimeStats => ({
      passes: 1,
      drawCalls: stage.courtyard.props.length + (stage.getCharacter()?.skinnedMeshes.length ?? 0) + 2,
      triangles: countGeometryTriangles(stage.scene),
      activeRtCount: 0,
      estimatedRtBandwidthMb: 0,
      shadowMapRes: null,
      note: '对比 MatCap：实时响应主光转动；注意左侧木箱在掠射角下 Fresnel 边缘光发白问题',
    }),
    dispose: () => {
      stage.dispose();
    },
  };
}
