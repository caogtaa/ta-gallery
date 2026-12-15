import * as THREE from 'three';
import {
  createTerrainMeshGeometry,
  createTerrainSkyBackdrop,
  getSharedTerrainAssets, createTerrainProps } from '@shared/scenes/terrain-ridge';
import { computeLightDirection, countGeometryTriangles, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import vertRaw from './core/terrain-surface.vert.glsl?raw';
import fragRaw from './core/stochastic-terrain.frag.glsl?raw';

function resolveSegments(tier: GlobalConstraints['qualityTier']): number {
  if (tier === 'low') return 112;
  if (tier === 'high') return 224;
  return 168;
}

export function createStochasticAntitilingRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  const sky = createTerrainSkyBackdrop();
  scene.add(sky.mesh);

  const assets = getSharedTerrainAssets();
  const lightDir = new THREE.Vector3(-0.6, 0.56, 0.55).normalize();
  // Forma-authored hard-surface props (watchtower / cabin / signpost / fences / boulders)
  const props = createTerrainProps(lightDir);
  scene.add(props.group);

  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(vertRaw),
    fragmentShader: stripGlslVersion(fragRaw),
    uniforms: {
      uSplatMap: { value: assets.splatTex },
      uAlbedo0: { value: assets.albedoHeight[0] },
      uAlbedo1: { value: assets.albedoHeight[1] },
      uAlbedo2: { value: assets.albedoHeight[2] },
      uAlbedo3: { value: assets.albedoHeight[3] },
      uNormal0: { value: assets.normalRough[0] },
      uNormal1: { value: assets.normalRough[1] },
      uNormal2: { value: assets.normalRough[2] },
      uNormal3: { value: assets.normalRough[3] },
      uLightDir: { value: lightDir.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uAntiTileMode: { value: 0 },
      uUvScale: { value: 0.24 },
      uHexScale: { value: 1.35 },
      uHexContrast: { value: 5.0 },
      uRotateAmount: { value: 1.0 },
      uUseExplicitGrad: { value: 1.0 },
      uDebugLattice: { value: 0.0 },
    },
  });

  let currentSegs = 168;
  let terrainGeo = createTerrainMeshGeometry(currentSegs);
  const terrainMesh = new THREE.Mesh(terrainGeo, material);
  terrainMesh.name = 'terrain-ridge-mesh';
  scene.add(terrainMesh);

  const params: Record<string, number | boolean | string> = {
    antiTileMode: '0',
    uvScale: 0.24,
    hexScale: 1.35,
    hexContrast: 5.0,
    rotateAmount: 1.0,
    useExplicitGrad: true,
    debugLattice: false,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'antiTileMode',
      label: '反平铺策略',
      type: 'select',
      options: [
        { label: 'Hex/Simplex 3-Tap 随机反平铺 (推荐)', value: '0' },
        { label: '双尺度远近交叉混叠 (手游 2× 轻版)', value: '1' },
        { label: '原始周期平铺对照 (明显重复网格)', value: '2' },
      ],
      defaultValue: '0',
    },
    { key: 'uvScale', label: '平铺密度 (调大放大网格对比)', type: 'number', min: 0.12, max: 0.55, step: 0.02, defaultValue: 0.24 },
    { key: 'hexScale', label: 'Simplex 晶格密度', type: 'number', min: 0.6, max: 3.0, step: 0.1, defaultValue: 1.35 },
    { key: 'hexContrast', label: '对比度锐化 (低=糊 / 高=锐)', type: 'number', min: 1.0, max: 10.0, step: 0.5, defaultValue: 5.0 },
    { key: 'rotateAmount', label: '随机旋转幅度 (0=平移 / 1=360°)', type: 'number', min: 0.0, max: 1.0, step: 0.1, defaultValue: 1.0 },
    { key: 'useExplicitGrad', label: '显式 textureGrad (关=复现Mip裂纹Bug)', type: 'boolean', defaultValue: true },
    { key: 'debugLattice', label: '显示 Simplex 随机晶格边界', type: 'boolean', defaultValue: false },
  ];

  return {
    id: 'terrain/stochastic-antitiling',
    auxiliary: [sky.mesh, props.group],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (_elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      material.uniforms.uLightDir.value.copy(lightDir);
      material.uniforms.uAntiTileMode.value = parseInt(String(params.antiTileMode), 10);
      material.uniforms.uUvScale.value = Number(params.uvScale);
      material.uniforms.uHexScale.value = Number(params.hexScale);
      material.uniforms.uHexContrast.value = Number(params.hexContrast);
      material.uniforms.uRotateAmount.value = Number(params.rotateAmount);
      material.uniforms.uUseExplicitGrad.value = params.useExplicitGrad ? 1.0 : 0.0;
      material.uniforms.uDebugLattice.value = params.debugLattice ? 1.0 : 0.0;
      material.wireframe = constraints.showWireframe;

      const wantSegs = resolveSegments(constraints.qualityTier);
      if (wantSegs !== currentSegs) {
        terrainGeo.dispose();
        terrainGeo = createTerrainMeshGeometry(wantSegs);
        terrainMesh.geometry = terrainGeo;
        currentSegs = wantSegs;
      }
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect) => {
      sky.update(camera, lightDir);
      material.uniforms.uCameraPos.value.copy(camera.position);

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
    },
    getStats: (): RuntimeStats => {
      const m = String(params.antiTileMode);
      const label = m === '0' ? '3-Tap Hex-Tiling' : m === '1' ? '2-Tap 双尺度混叠' : '原始周期平铺';
      return {
        passes: 1,
        drawCalls: 2,
        triangles: countGeometryTriangles(scene),
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: `${label}；试着关闭“显式 textureGrad”直观观察三角形边界的 1px Mipmap 接缝！`,
      };
    },
    dispose: () => {
      props.dispose();
      terrainGeo.dispose();
      material.dispose();
      sky.dispose();
    },
  };
}
