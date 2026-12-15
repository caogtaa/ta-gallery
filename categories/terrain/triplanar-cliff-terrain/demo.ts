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
import fragRaw from './core/triplanar-terrain.frag.glsl?raw';

function resolveSegments(tier: GlobalConstraints['qualityTier']): number {
  if (tier === 'low') return 112;
  if (tier === 'high') return 224;
  return 168;
}

export function createTriplanarCliffTerrainRuntime(): TechniqueRuntime {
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
      uProjMode: { value: 0 },
      uUvScale: { value: 0.24 },
      uTriplanarSharpness: { value: 5.0 },
      uCliffThreshold: { value: 0.78 },
      uBlendDepth: { value: 0.11 },
      uNormalStrength: { value: 1.15 },
      uDebugAxes: { value: 0.0 },
    },
  });

  let currentSegs = 168;
  let terrainGeo = createTerrainMeshGeometry(currentSegs);
  const terrainMesh = new THREE.Mesh(terrainGeo, material);
  terrainMesh.name = 'terrain-ridge-mesh';
  scene.add(terrainMesh);

  const params: Record<string, number | boolean | string> = {
    projMode: '0',
    triplanarSharpness: 5.0,
    cliffThreshold: 0.78,
    uvScale: 0.24,
    debugAxes: false,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'projMode',
      label: '投影算法模式',
      type: 'select',
      options: [
        { label: '坡度自适应混合 (手游推荐 · 平地1×/陡崖3×)', value: '0' },
        { label: '全屏三平面 Triplanar (岩层全程3×)', value: '1' },
        { label: 'IQ Biplanar 双轴优选 (陡崖2× · 省33%采样)', value: '2' },
      ],
      defaultValue: '0',
    },
    { key: 'triplanarSharpness', label: '轴向混合锐度 (大=少重影)', type: 'number', min: 1.5, max: 12.0, step: 0.5, defaultValue: 5.0 },
    { key: 'cliffThreshold', label: '陡崖触发阈值 N.y (仅模式0)', type: 'number', min: 0.55, max: 0.92, step: 0.02, defaultValue: 0.78 },
    { key: 'uvScale', label: '平铺密度 (tiles / 米)', type: 'number', min: 0.1, max: 0.55, step: 0.02, defaultValue: 0.24 },
    { key: 'debugAxes', label: '投影轴热力图 (红=X壁 / 绿=Y平面 / 蓝=Z壁)', type: 'boolean', defaultValue: false },
  ];

  return {
    id: 'terrain/triplanar-cliff-terrain',
    auxiliary: [sky.mesh, props.group],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (_elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      material.uniforms.uLightDir.value.copy(lightDir);
      material.uniforms.uProjMode.value = parseInt(String(params.projMode), 10);
      material.uniforms.uTriplanarSharpness.value = Number(params.triplanarSharpness);
      material.uniforms.uCliffThreshold.value = Number(params.cliffThreshold);
      material.uniforms.uUvScale.value = Number(params.uvScale);
      material.uniforms.uDebugAxes.value = params.debugAxes ? 1.0 : 0.0;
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
      const m = String(params.projMode);
      const modeDesc = m === '0' ? '坡度自适应 (平地1×/陡崖3×)' : m === '2' ? 'IQ Biplanar (2×)' : '全三平面 (3×)';
      return {
        passes: 1,
        drawCalls: 2,
        triangles: countGeometryTriangles(scene),
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: `${modeDesc}；重点对比右侧 78° 悬崖沉积岩层理是否彻底消除竖向拉丝`,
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
