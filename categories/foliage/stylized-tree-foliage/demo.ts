import * as THREE from 'three';
import { createProceduralTreeGeometry, getSharedFoliageTextures } from '@shared/scenes/foliage-meadow';
import { createTreeStage } from '../tree-stage';
import { computeLightDirection, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import canopyVertRaw from './core/tree-canopy.vert.glsl?raw';
import canopyFragRaw from './core/tree-canopy.frag.glsl?raw';

export function createStylizedTreeFoliageRuntime(): TechniqueRuntime {
  const treeParts = createProceduralTreeGeometry(0);
  const stage = createTreeStage(treeParts.trunkGeo);
  const { scene, lightDir, trees } = stage;
  const { leafClusterTex } = getSharedFoliageTextures();
  const canopyMats: THREE.RawShaderMaterial[] = [];
  for (const { group, phase } of trees) {
    const canopyMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: stripGlslVersion(canopyVertRaw),
      fragmentShader: stripGlslVersion(canopyFragRaw),
      side: THREE.DoubleSide,
      uniforms: {
        uLeafClusterTex: { value: leafClusterTex },
        uLightDir: { value: lightDir.clone() },
        uCameraPos: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uWindStrength: { value: 0.65 },
        uBillboardFluff: { value: 0.65 },
        uTreePhase: { value: phase },
        uNormalTransfer: { value: 0.9 },
        uSssStrength: { value: 0.85 },
        uAlphaCutoff: { value: 0.46 },
        uDebugNormals: { value: 0.0 },
      },
    });
    canopyMats.push(canopyMat);

    group.add(new THREE.Mesh(treeParts.canopyGeo, canopyMat));
  }

  const params: Record<string, number | boolean | string> = {
    normalTransfer: 0.9,
    sssStrength: 0.85,
    billboardFluff: 0.65,
    windStrength: 0.65,
    debugNormals: false,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'normalTransfer',
      label: '球形法线迁移 (0=碎纸片黑斑 / 1=蓬松体积云)',
      type: 'number',
      min: 0.0,
      max: 1.0,
      step: 0.05,
      defaultValue: 0.9,
    },
    {
      key: 'sssStrength',
      label: '逆光次表面透光 (SSS)',
      type: 'number',
      min: 0.0,
      max: 1.6,
      step: 0.05,
      defaultValue: 0.85,
    },
    {
      key: 'billboardFluff',
      label: '相机蓬松展开 (消除侧视薄片)',
      type: 'number',
      min: 0.0,
      max: 1.0,
      step: 0.05,
      defaultValue: 0.65,
    },
    {
      key: 'windStrength',
      label: '三级层级风动强度',
      type: 'number',
      min: 0.0,
      max: 1.5,
      step: 0.05,
      defaultValue: 0.65,
    },
    {
      key: 'debugNormals',
      label: '法线调试视图 (拖动法线迁移滑块对比!)',
      type: 'boolean',
      defaultValue: false,
    },
  ];

  let elapsedSaved = 0;
  let drawCalls = 0,
    triangles = 0;

  return {
    id: 'foliage/stylized-tree-foliage',
    auxiliary: stage.auxiliary,
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      if (constraints.animate) elapsedSaved = elapsed;

      stage.update(elapsedSaved, Number(params.windStrength), constraints.showWireframe);
      for (const m of canopyMats) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.uniforms.uTime.value = elapsedSaved;
        m.uniforms.uWindStrength.value = Number(params.windStrength);
        m.uniforms.uBillboardFluff.value = Number(params.billboardFluff);
        m.uniforms.uNormalTransfer.value = Number(params.normalTransfer);
        m.uniforms.uSssStrength.value = Number(params.sssStrength);
        m.uniforms.uDebugNormals.value = params.debugNormals ? 1.0 : 0.0;
        m.wireframe = constraints.showWireframe;
      }
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect) => {
      stage.updateCamera(camera);
      for (const m of canopyMats) m.uniforms.uCameraPos.value.copy(camera.position);

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(
        viewport.scissorX,
        viewport.scissorY,
        viewport.scissorWidth,
        viewport.scissorHeight,
      );
      renderer.setScissorTest(true);
      renderer.clear(true, true, false);
      const info = renderer.info;
      const beforeCalls = info.autoReset ? 0 : info.render.calls;
      const beforeTris = info.autoReset ? 0 : info.render.triangles;
      renderer.render(scene, camera);
      drawCalls = info.render.calls - beforeCalls;
      triangles = info.render.triangles - beforeTris;
    },
    getStats: (): RuntimeStats => ({
      passes: 1,
      drawCalls,
      triangles,
      activeRtCount: 0,
      estimatedRtBandwidthMb: 0,
      shadowMapRes: null,
      note: '把“球形法线迁移”从 0 拉到 1，瞬间见证杂乱碎纸片黑斑化作吉卜力蓬松体积云！',
    }),
    dispose: () => {
      stage.dispose();
      treeParts.canopyGeo.dispose();
      canopyMats.forEach((m) => m.dispose());
    },
  };
}
