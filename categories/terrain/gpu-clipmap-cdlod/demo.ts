import * as THREE from 'three';
import {
  createTerrainSkyBackdrop,
  getSharedTerrainAssets,
  HEIGHTMAP_RES,
  TERRAIN_HALF_SIZE,
  TERRAIN_MAX_HEIGHT,
  TERRAIN_SIZE, createTerrainProps } from '@shared/scenes/terrain-ridge';
import { computeLightDirection, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import vertRaw from './core/clipmap-cdlod.vert.glsl?raw';
import fragRaw from './core/clipmap-cdlod.frag.glsl?raw';

const MAX_INSTANCES = 512;
const MAX_LOD_DEPTH = 4; // 64m -> 32m -> 16m -> 8m -> 4m leaf patches

function resolvePatchGrid(tier: GlobalConstraints['qualityTier']): number {
  // MUST be an even integer for zero-crack odd-to-even CDLOD vertex morphing!
  if (tier === 'low') return 12;
  if (tier === 'high') return 20;
  return 16;
}

/**
 * Builds ONE reusable M x M static grid geometry with quad diagonal (x,z) -> (x+1,z+1)
 * matching the bottom-left odd-vertex morph contraction (zero flipped winding!).
 */
function createCdlodPatchGeometry(gridSize: number): {
  geo: THREE.InstancedBufferGeometry;
  nodeRectAttr: THREE.InstancedBufferAttribute;
  trisPerPatch: number;
} {
  const vertsPerSide = gridSize + 1;
  const gridCoords = new Float32Array(vertsPerSide * vertsPerSide * 2);
  let ptr = 0;
  for (let z = 0; z <= gridSize; z++) {
    for (let x = 0; x <= gridSize; x++) {
      gridCoords[ptr++] = x;
      gridCoords[ptr++] = z;
    }
  }

  const indices: number[] = [];
  for (let z = 0; z < gridSize; z++) {
    for (let x = 0; x < gridSize; x++) {
      const i00 = z * vertsPerSide + x;
      const i10 = i00 + 1;
      const i01 = (z + 1) * vertsPerSide + x;
      const i11 = i01 + 1;
      // Diagonal (x,z) -> (x+1,z+1) in CCW (+Y up) order so morphing (1,1)->(0,0) keeps positive area
      indices.push(i00, i01, i11);
      indices.push(i00, i11, i10);
    }
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('aGridCoord', new THREE.BufferAttribute(gridCoords, 2));
  geo.setIndex(indices);

  const nodeData = new Float32Array(MAX_INSTANCES * 4);
  const nodeRectAttr = new THREE.InstancedBufferAttribute(nodeData, 4);
  nodeRectAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aNodeRect', nodeRectAttr);

  // Conservative bounding sphere covering the entire 64x64x16 terrain
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, TERRAIN_MAX_HEIGHT * 0.5, 0), TERRAIN_SIZE);
  return { geo, nodeRectAttr, trisPerPatch: gridSize * gridSize * 2 };
}

/**
 * Recursive Strugar CDLOD Quadtree node selection (2D XZ distance to node AABB).
 * Guarantees at most 1-LOD difference across any shared edge whenever lodFactor >= 1.55!
 */
function selectCdlodNodes(
  originX: number,
  originZ: number,
  size: number,
  depth: number,
  focusX: number,
  focusZ: number,
  lodFactor: number,
  outBuf: Float32Array,
  countRef: { n: number }
): void {
  const lodLevel = MAX_LOD_DEPTH - depth; // 0 = finest (4m), 4 = coarsest (64m)
  const closestX = Math.max(originX, Math.min(focusX, originX + size));
  const closestZ = Math.max(originZ, Math.min(focusZ, originZ + size));
  const dist = Math.hypot(focusX - closestX, focusZ - closestZ);

  const splitDist = size * lodFactor;
  if (depth < MAX_LOD_DEPTH && dist < splitDist && countRef.n + 4 <= MAX_INSTANCES) {
    const half = size * 0.5;
    selectCdlodNodes(originX, originZ, half, depth + 1, focusX, focusZ, lodFactor, outBuf, countRef);
    selectCdlodNodes(originX + half, originZ, half, depth + 1, focusX, focusZ, lodFactor, outBuf, countRef);
    selectCdlodNodes(originX, originZ + half, half, depth + 1, focusX, focusZ, lodFactor, outBuf, countRef);
    selectCdlodNodes(originX + half, originZ + half, half, depth + 1, focusX, focusZ, lodFactor, outBuf, countRef);
    return;
  }

  if (countRef.n < MAX_INSTANCES) {
    const off = countRef.n * 4;
    outBuf[off + 0] = originX;
    outBuf[off + 1] = originZ;
    outBuf[off + 2] = size;
    outBuf[off + 3] = lodLevel;
    countRef.n += 1;
  }
}

export function createGpuClipmapCdlodRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  const sky = createTerrainSkyBackdrop();
  scene.add(sky.mesh);

  const assets = getSharedTerrainAssets();
  const lightDir = new THREE.Vector3(-0.6, 0.56, 0.55).normalize();
  // Forma-authored hard-surface props (watchtower / cabin / signpost / fences / boulders)
  const props = createTerrainProps(lightDir);
  scene.add(props.group);
  const focusPos = new THREE.Vector3(-2.0, 2.0, 9.0);

  let currentGridSize = 16;
  let patch = createCdlodPatchGeometry(currentGridSize);
  let activeNodeCount = 1;

  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(vertRaw),
    fragmentShader: stripGlslVersion(fragRaw),
    uniforms: {
      uHeightNormalMap: { value: assets.heightNormalTex },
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
      uFocusPos: { value: focusPos.clone() },
      uGridSize: { value: currentGridSize },
      uTerrainSize: { value: TERRAIN_SIZE },
      uMaxHeight: { value: TERRAIN_MAX_HEIGHT },
      uHeightMapRes: { value: HEIGHTMAP_RES },
      uMaxLodLevel: { value: MAX_LOD_DEPTH },
      uLodFactor: { value: 2.1 },
      uEnableMorph: { value: 1.0 },
      uShowGridWire: { value: 1.0 },
      uUvScale: { value: 0.24 },
      uVizMode: { value: 1 },
    },
  });

  const terrainMesh = new THREE.Mesh(patch.geo, material);
  terrainMesh.name = 'cdlod-instanced-terrain';
  terrainMesh.frustumCulled = false;
  scene.add(terrainMesh);

  const params: Record<string, number | boolean | string> = {
    vizMode: '1',
    showGridWire: true,
    enableMorph: true,
    lodFactor: 2.1,
    autoMoveFocus: true,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'vizMode',
      label: 'LOD 可视化模式',
      type: 'select',
      options: [
        { label: 'LOD 嵌套环带热力图 (青0→绿1→黄2→红3)', value: '1' },
        { label: '完整 PBR 着色地形 (无缝检验)', value: '0' },
        { label: 'CDLOD 连续形变权重 (蓝=静止 / 金=形变)', value: '2' },
        { label: 'VTF 高精度宏法线', value: '3' },
      ],
      defaultValue: '1',
    },
    { key: 'showGridWire', label: '叠加抗锯齿拓扑网格 (实时观察顶点滑动)', type: 'boolean', defaultValue: true },
    { key: 'enableMorph', label: '开启连续 Geomorphing (关=暴露裂缝与跳变)', type: 'boolean', defaultValue: true },
    { key: 'lodFactor', label: 'LOD 分裂倍率 (>= 2.0 严格零裂缝)', type: 'number', min: 2.0, max: 3.4, step: 0.1, defaultValue: 2.1 },
    { key: 'autoMoveFocus', label: '动态巡游 LOD 焦点 (关=跟随相机)', type: 'boolean', defaultValue: true },
  ];

  let elapsedSaved = 0;

  return {
    id: 'terrain/gpu-clipmap-cdlod',
    auxiliary: [sky.mesh, props.group],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      if (constraints.animate) elapsedSaved = elapsed;

      const wantGrid = resolvePatchGrid(constraints.qualityTier);
      if (wantGrid !== currentGridSize) {
        patch.geo.dispose();
        currentGridSize = wantGrid;
        patch = createCdlodPatchGeometry(currentGridSize);
        terrainMesh.geometry = patch.geo;
        material.uniforms.uGridSize.value = currentGridSize;
      }

      material.uniforms.uLightDir.value.copy(lightDir);
      material.uniforms.uLodFactor.value = Number(params.lodFactor);
      material.uniforms.uEnableMorph.value = params.enableMorph ? 1.0 : 0.0;
      material.uniforms.uShowGridWire.value = params.showGridWire ? 1.0 : 0.0;
      material.uniforms.uVizMode.value = parseInt(String(params.vizMode), 10);
      material.wireframe = constraints.showWireframe;
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect) => {
      sky.update(camera, lightDir);
      material.uniforms.uCameraPos.value.copy(camera.position);

      // Update LOD focus center: either smooth roaming probe over the canyon OR synced with camera
      if (params.autoMoveFocus) {
        focusPos.set(
          Math.sin(elapsedSaved * 0.55) * 11.5,
          2.0,
          4.0 + Math.cos(elapsedSaved * 0.42) * 10.5
        );
      } else {
        focusPos.set(camera.position.x, 0.0, camera.position.z);
      }
      material.uniforms.uFocusPos.value.copy(focusPos);

      // Run fast O(nodes) CDLOD Quadtree selection into dynamic instance buffer
      const buf = patch.nodeRectAttr.array as Float32Array;
      const counter = { n: 0 };
      const lodFactor = Number(params.lodFactor);
      selectCdlodNodes(
        -TERRAIN_HALF_SIZE,
        -TERRAIN_HALF_SIZE,
        TERRAIN_SIZE,
        0,
        focusPos.x,
        focusPos.z,
        lodFactor,
        buf,
        counter
      );
      activeNodeCount = counter.n;
      patch.geo.instanceCount = activeNodeCount;
      patch.nodeRectAttr.needsUpdate = true;

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
    },
    getStats: (): RuntimeStats => {
      const activeTris = activeNodeCount * patch.trisPerPatch;
      // Equivalent uniform full-resolution mesh covering 64m at finest LOD0 density (256x256 quads = 131,072 tris)
      const uniformRefTris = 131072;
      const savingsPct = Math.max(0, Math.round((1 - activeTris / uniformRefTris) * 100));
      return {
        passes: 1,
        drawCalls: 2, // 1 Sky + 1 Instanced CDLOD Terrain DrawCall!
        triangles: activeTris,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: `仅 1 个 Instanced DC 渲染 ${activeNodeCount} 个四叉树节点（约 ${activeTris.toLocaleString()} 三角，较均匀高密网格省 ${savingsPct}% 顶点！）`,
      };
    },
    dispose: () => {
      props.dispose();
      patch.geo.dispose();
      material.dispose();
      sky.dispose();
    },
  };
}
