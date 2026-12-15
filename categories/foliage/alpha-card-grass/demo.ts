import * as THREE from 'three';
import {
  createMeadowGroundMesh,
  createMeadowProps,
  createMeadowSkyBackdrop,
  getSharedFoliageTextures,
  MEADOW_GRASS_HALF,
  sampleMeadowHeight,
  sampleMeadowPathMask,
} from '@shared/scenes/foliage-meadow';
import { computeLightDirection, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import vertRaw from './core/alpha-card.vert.glsl?raw';
import fragRaw from './core/alpha-card.frag.glsl?raw';

function hash1(i: number, seed: number): number {
  const n = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function resolveTuftCount(tier: GlobalConstraints['qualityTier']): number {
  if (tier === 'low') return 2200;
  if (tier === 'high') return 5200;
  return 3600;
}

/**
 * Builds crossed-quad grass card geometry:
 * layout 0 = 2 crossed quads (X-card, 4 tris)
 * layout 1 = 3 intersecting quads (60° star, 6 tris)
 */
function buildCrossedCardInstancedGeometry(tuftCount: number, planesPerTuft: number): {
  geo: THREE.InstancedBufferGeometry;
  trisPerTuft: number;
} {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let p = 0; p < planesPerTuft; p++) {
    const a = (p / planesPerTuft) * Math.PI;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const base = p * 4;
    const hw = 0.55;
    const h = 0.88;

    const pts: Array<[number, number, number, number]> = [
      [-hw, 0, 0, 0],
      [hw, 0, 1, 0],
      [hw, h, 1, 1],
      [-hw, h, 0, 1],
    ];
    for (const [lx, ly, u, v] of pts) {
      pos.push(lx * ca, ly, lx * sa);
      norm.push(-sa, 0.25, ca);
      uvs.push(u, v);
    }
    idx.push(base + 0, base + 1, base + 2, base + 0, base + 2, base + 3);
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);

  const posYaw = new Float32Array(tuftCount * 4);
  const scaleTint = new Float32Array(tuftCount * 4);

  let placed = 0;
  let attempt = 0;
  while (placed < tuftCount && attempt < tuftCount * 4) {
    const rx = (hash1(attempt, 1.3) * 2.0 - 1.0) * (MEADOW_GRASS_HALF - 1.5);
    const rz = (hash1(attempt, 2.7) * 2.0 - 1.0) * (MEADOW_GRASS_HALF - 1.5);
    attempt++;
    if (sampleMeadowPathMask(rx, rz) > 0.42) continue;

    const ry = sampleMeadowHeight(rx, rz) - 0.04;
    posYaw[placed * 4 + 0] = rx;
    posYaw[placed * 4 + 1] = ry;
    posYaw[placed * 4 + 2] = rz;
    posYaw[placed * 4 + 3] = hash1(attempt, 4.1) * Math.PI * 2.0;

    scaleTint[placed * 4 + 0] = 0.78 + hash1(attempt, 5.9) * 0.52;
    scaleTint[placed * 4 + 1] = 0.72 + hash1(attempt, 7.3) * 0.58;
    scaleTint[placed * 4 + 2] = hash1(attempt, 8.7) * Math.PI * 2.0;
    scaleTint[placed * 4 + 3] = hash1(attempt, 11.1);
    placed++;
  }

  geo.setAttribute('aInstancePosYaw', new THREE.InstancedBufferAttribute(posYaw, 4));
  geo.setAttribute('aInstanceScaleTint', new THREE.InstancedBufferAttribute(scaleTint, 4));
  geo.instanceCount = placed;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3, 0), MEADOW_GRASS_HALF * 1.6);

  return { geo, trisPerTuft: planesPerTuft * 2 };
}

export function createAlphaCardGrassRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  const sky = createMeadowSkyBackdrop();
  scene.add(sky.mesh);

  const ground = createMeadowGroundMesh(160);
  scene.add(ground.mesh);

  const { grassCardTex } = getSharedFoliageTextures();
  const lightDir = new THREE.Vector3(-0.59, 0.47, -0.66).normalize();
  // Blender-authored hard-surface props (windmill / barn / well / fences / hay / boulders)
  const props = createMeadowProps(lightDir);
  scene.add(props.group);

  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(vertRaw),
    fragmentShader: stripGlslVersion(fragRaw),
    side: THREE.DoubleSide,
    uniforms: {
      uGrassCardTex: { value: grassCardTex },
      uLightDir: { value: lightDir.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uWindStrength: { value: 0.55 },
      uAlphaCutoff: { value: 0.45 },
      uSubsurface: { value: 0.45 },
      uOverdrawMode: { value: 0.0 },
    },
  });

  let activeCount = 3600;
  let activePlanes = 2;
  let cardPack = buildCrossedCardInstancedGeometry(activeCount, activePlanes);
  const grassMesh = new THREE.Mesh(cardPack.geo, material);
  grassMesh.name = 'alpha-card-grass-instanced';
  grassMesh.frustumCulled = false;
  scene.add(grassMesh);

  const params: Record<string, number | boolean | string> = {
    cardLayout: '2',
    alphaCutoff: 0.45,
    windStrength: 0.55,
    subsurface: 0.45,
    showOverdraw: false,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'cardLayout',
      label: '交叉卡片拓扑',
      type: 'select',
      options: [
        { label: '交叉双片 X-Card (4 三角/簇)', value: '2' },
        { label: '星形三片 3-Card (6 三角/簇 · 更高 Overdraw)', value: '3' },
      ],
      defaultValue: '2',
    },
    { key: 'alphaCutoff', label: 'Alpha-Test 裁剪阈值', type: 'number', min: 0.15, max: 0.85, step: 0.05, defaultValue: 0.45 },
    { key: 'windStrength', label: '风吹摇曳强度', type: 'number', min: 0.0, max: 1.4, step: 0.05, defaultValue: 0.55 },
    { key: 'subsurface', label: '逆光透光强度', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.45 },
    { key: 'showOverdraw', label: 'Overdraw 填充热力图 (红白=透明层叠浪费)', type: 'boolean', defaultValue: false },
  ];

  let elapsedSaved = 0;

  return {
    id: 'foliage/alpha-card-grass',
    auxiliary: [sky.mesh, ground.mesh, props.group],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      if (constraints.animate) elapsedSaved = elapsed;

      const wantCount = resolveTuftCount(constraints.qualityTier);
      const wantPlanes = parseInt(String(params.cardLayout), 10);
      if (wantCount !== activeCount || wantPlanes !== activePlanes) {
        cardPack.geo.dispose();
        activeCount = wantCount;
        activePlanes = wantPlanes;
        cardPack = buildCrossedCardInstancedGeometry(activeCount, activePlanes);
        grassMesh.geometry = cardPack.geo;
      }

      const overdraw = Boolean(params.showOverdraw);
      ground.mesh.visible = !overdraw;
      sky.mesh.visible = !overdraw;
      material.blending = overdraw ? THREE.AdditiveBlending : THREE.NormalBlending;
      material.transparent = overdraw;
      material.depthWrite = !overdraw;
      material.depthTest = !overdraw;

      ground.material.uniforms.uLightDir.value.copy(lightDir);
      ground.material.wireframe = constraints.showWireframe;

      material.uniforms.uLightDir.value.copy(lightDir);
      material.uniforms.uTime.value = elapsedSaved;
      material.uniforms.uWindStrength.value = Number(params.windStrength);
      material.uniforms.uAlphaCutoff.value = Number(params.alphaCutoff);
      material.uniforms.uSubsurface.value = Number(params.subsurface);
      material.uniforms.uOverdrawMode.value = overdraw ? 1.0 : 0.0;
      material.wireframe = constraints.showWireframe;
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect) => {
      sky.update(camera, lightDir);
      ground.material.uniforms.uCameraPos.value.copy(camera.position);
      material.uniforms.uCameraPos.value.copy(camera.position);

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      if (params.showOverdraw) {
        const prevCol = renderer.getClearColor(new THREE.Color());
        renderer.setClearColor(0x05070c, 1.0);
        renderer.clear(true, true, false);
        renderer.setClearColor(prevCol, 1.0);
      } else {
        renderer.clear(true, true, false);
      }
      renderer.render(scene, camera);
    },
    getStats: (): RuntimeStats => ({
      passes: 1,
      drawCalls: params.showOverdraw ? 1 : 3,
      triangles: (cardPack.geo.instanceCount ?? activeCount) * cardPack.trisPerTuft + 96 * 96 * 2,
      activeRtCount: 0,
      estimatedRtBandwidthMb: 0,
      shadowMapRes: null,
      note: `${cardPack.geo.instanceCount} 簇交叉片；开启“Overdraw 热力图”对比 Alpha-Test 透明空白像素的巨大填充浪费`,
    }),
    dispose: () => {
      props.dispose();
      cardPack.geo.dispose();
      material.dispose();
      ground.dispose();
      sky.dispose();
    },
  };
}
