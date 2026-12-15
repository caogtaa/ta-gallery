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
import fragRaw from './core/linear-splat.frag.glsl?raw';

function resolveSegments(tier: GlobalConstraints['qualityTier']): number {
  if (tier === 'low') return 112;
  if (tier === 'high') return 224;
  return 168;
}

export function createLinearSplatmapRuntime(): TechniqueRuntime {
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
      uUvScale: { value: 0.24 },
      uNormalStrength: { value: 1.0 },
      uDebugMode: { value: 0 },
    },
  });

  let currentSegs = 168;
  let terrainGeo = createTerrainMeshGeometry(currentSegs);
  const terrainMesh = new THREE.Mesh(terrainGeo, material);
  terrainMesh.name = 'terrain-ridge-mesh';
  scene.add(terrainMesh);

  const params: Record<string, number | boolean | string> = {
    uvScale: 0.24,
    normalStrength: 1.0,
    debugMode: '0',
  };

  const controls: TechniqueControlDef[] = [
    { key: 'uvScale', label: '平铺密度 (tiles / 米)', type: 'number', min: 0.1, max: 0.55, step: 0.02, defaultValue: 0.24 },
    { key: 'normalStrength', label: '法线起伏强度', type: 'number', min: 0.0, max: 1.8, step: 0.1, defaultValue: 1.0 },
    {
      key: 'debugMode',
      label: '诊断视图',
      type: 'select',
      options: [
        { label: '完整 PBR 光照 (基线对照)', value: '0' },
        { label: 'RGBA Splatmap 权重分布', value: '1' },
        { label: '陡崖 UV 拉伸热力图 (红=严重拉丝)', value: '2' },
      ],
      defaultValue: '0',
    },
  ];

  return {
    id: 'terrain/linear-splatmap',
    auxiliary: [sky.mesh, props.group],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (_elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      material.uniforms.uLightDir.value.copy(lightDir);
      material.uniforms.uUvScale.value = Number(params.uvScale);
      material.uniforms.uNormalStrength.value = Number(params.normalStrength);
      material.uniforms.uDebugMode.value = parseInt(String(params.debugMode), 10);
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
    getStats: (): RuntimeStats => ({
      passes: 1,
      drawCalls: 2,
      triangles: countGeometryTriangles(scene),
      activeRtCount: 0,
      estimatedRtBandwidthMb: 0,
      shadowMapRes: null,
      note: '基线对照：观察中前景鹅卵石路边缘的“半透明糊泥感”与右侧陡崖纵向拉丝条纹',
    }),
    dispose: () => {
      props.dispose();
      terrainGeo.dispose();
      material.dispose();
      sky.dispose();
    },
  };
}
