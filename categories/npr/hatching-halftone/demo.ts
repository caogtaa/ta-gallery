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
import hatchVertRaw from './core/hatching-halftone.vert.glsl?raw';
import hatchFragRaw from './core/hatching-halftone.frag.glsl?raw';

export function createHatchingHalftoneRuntime(): TechniqueRuntime {
  const lightDir = new THREE.Vector3(0.5, 0.6, 0.6).normalize();
  const whiteTex = getSharedWhiteTexture();
  const vertSrc = stripGlslVersion(hatchVertRaw);
  const fragSrc = stripGlslVersion(hatchFragRaw);

  const params: Record<string, number | boolean | string> = {
    patternMode: '2',
    mappingMode: '1',
    patternScale: 1.0,
    inkStrength: 0.76,
    paperWarmth: 0.28,
  };

  const stage = createNprStage({
    defaultCharacter: 'soldier',
    createMaterial: ({ color, map, isSkinned, isGround }) =>
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: vertSrc,
        fragmentShader: fragSrc,
        defines: isSkinned ? { USE_SKINNING: '' } : undefined,
        uniforms: {
          uBaseMap: { value: map ?? whiteTex },
          uAlbedo: { value: color.clone() },
          uIsGround: { value: isGround ? 1.0 : 0.0 },
          uIsSkinned: { value: isSkinned ? 1.0 : 0.0 },
          uLightDir: { value: lightDir.clone() },
          uCameraPos: { value: new THREE.Vector3() },
          uSunColor: { value: NPR_COLORS.sunColor.clone() },
          uPatternMode: { value: 2 },
          uMappingMode: { value: 1 },
          uPatternScale: { value: 1.0 },
          uInkStrength: { value: 0.76 },
          uPaperWarmth: { value: 0.28 },
        },
      }),
  });

  const controls: TechniqueControlDef[] = [
    {
      key: 'patternMode',
      label: '笔触样式',
      type: 'select',
      options: [
        { label: '手绘交叉排线 (Cross-Hatching)', value: '0' },
        { label: '美漫半调网点 (Ben-Day Halftone)', value: '1' },
        { label: '蜘蛛宇宙混合漫画风 (Combined)', value: '2' },
      ],
      defaultValue: '2',
    },
    {
      key: 'mappingMode',
      label: '映射空间 (对比纱窗效应)',
      type: 'select',
      options: [
        { label: '三平面 / 角色 UV 贴合', value: '1' },
        { label: '屏幕空间 (移动角色观察纱窗效应)', value: '0' },
      ],
      defaultValue: '1',
    },
    { key: 'patternScale', label: '排线/网点密度', type: 'number', min: 0.5, max: 2.2, step: 0.1, defaultValue: 1.0 },
    { key: 'inkStrength', label: '墨水笔触浓度', type: 'number', min: 0.2, max: 1.0, step: 0.05, defaultValue: 0.76 },
    { key: 'paperWarmth', label: '素描纸暖调倾向', type: 'number', min: 0.0, max: 0.9, step: 0.05, defaultValue: 0.28 },
  ];

  const syncMat = (mat: THREE.Material, wireframe: boolean) => {
    if (!(mat instanceof THREE.RawShaderMaterial)) return;
    mat.uniforms.uLightDir.value.copy(lightDir);
    mat.uniforms.uPatternMode.value = parseInt(String(params.patternMode), 10);
    mat.uniforms.uMappingMode.value = parseInt(String(params.mappingMode), 10);
    mat.uniforms.uPatternScale.value = Number(params.patternScale);
    mat.uniforms.uInkStrength.value = Number(params.inkStrength);
    mat.uniforms.uPaperWarmth.value = Number(params.paperWarmth);
    mat.wireframe = wireframe;
  };

  return {
    id: 'npr/hatching-halftone',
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
      note: '切至“屏幕空间”观察角色行走时的经典纱窗效应；对象模式对蒙皮角色自动走绑定 UV 防游泳',
    }),
    dispose: () => {
      stage.dispose();
    },
  };
}
