import * as THREE from 'three';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import { pointerNdc } from '@shared/harness/surface-pointer';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import { CampfireSimulation, SPARK_COUNT, buildSparkSeedAttribute } from './simulation';
import {
  buildClearingDecor,
  buildClearingGroundGeometry,
  buildCoalsGeometry,
  buildFlatGroundGeometry,
  buildLogsGeometry,
  buildObstacleDiscGeometry,
  buildStonesGeometry,
  buildTestGridGeometry,
} from './stage';

import flameVert from './core/flame.vert.glsl?raw';
import flameFrag from './core/flame.frag.glsl?raw';
import hazeVert from './core/haze.vert.glsl?raw';
import hazeFrag from './core/haze.frag.glsl?raw';
import sparksVert from './core/sparks.vert.glsl?raw';
import sparksFrag from './core/sparks.frag.glsl?raw';
import snowVert from './core/snow.vert.glsl?raw';
import snowFrag from './core/snow.frag.glsl?raw';
import surfaceVert from './core/surface.vert.glsl?raw';
import surfaceFrag from './core/surface.frag.glsl?raw';
import shadowVert from './core/shadow.vert.glsl?raw';
import shadowFrag from './core/shadow.frag.glsl?raw';
import upscaleVert from './core/upscale.vert.glsl?raw';
import upscaleFrag from './core/upscale.frag.glsl?raw';

// Center the campfire in `vfx-arena` coordinates so both solo framing and A/B splits with `fluid-fire` align.
const CAMPFIRE_ORIGIN = new THREE.Vector3(0.0, 0.55, -0.8);

type MoodId = 'snow-night' | 'meadow' | 'studio';
type StageId =
  | 'full'
  | 'step1_body'
  | 'step2_particles'
  | 'step3_merge'
  | 'step4_alpha'
  | 'step5_haze'
  | 'step6_sparks'
  | 'step7_dither'
  | 'debug_heat';

interface MoodConfig {
  bg: THREE.Color;
  groundAlbedo: THREE.Vector3;
  stoneAlbedo: THREE.Vector3;
  ambientColor: THREE.Vector3;
  groundAmbient: number;
  propAmbient: number;
  dirColor: THREE.Vector3;
  dirEnergy: number;
  fireEnergyMul: number;
  showDecor: boolean;
  groundDetail: number;
}

function srgbVec3(r: number, g: number, b: number): THREE.Vector3 {
  const c = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
  return new THREE.Vector3(c.r, c.g, c.b);
}

const MOODS: Record<MoodId, MoodConfig> = {
  'snow-night': {
    // Physically motivated snowy night: near-white snow albedo under deep cool moonlight
    // so warm amber-orange firelight overpowers the night blue and melts outward into snowy midnight!
    bg: new THREE.Color(0x0c162d),
    groundAlbedo: srgbVec3(0.86, 0.89, 0.94),
    stoneAlbedo: srgbVec3(0.50, 0.48, 0.50),
    ambientColor: srgbVec3(0.16, 0.29, 0.56),
    groundAmbient: 0.36,
    propAmbient: 0.30,
    dirColor: srgbVec3(0.24, 0.40, 0.74),
    dirEnergy: 0.24,
    fireEnergyMul: 1.55,
    showDecor: true,
    groundDetail: 1.0,
  },
  meadow: {
    bg: new THREE.Color(0x141a24),
    groundAlbedo: srgbVec3(0.32, 0.48, 0.16),
    stoneAlbedo: srgbVec3(0.5, 0.47, 0.44),
    ambientColor: srgbVec3(0.46, 0.52, 0.64),
    groundAmbient: 0.42,
    propAmbient: 0.28,
    dirColor: srgbVec3(0.68, 0.74, 0.86),
    dirEnergy: 0.38,
    fireEnergyMul: 1.35,
    showDecor: true,
    groundDetail: 1.0,
  },
  studio: {
    bg: new THREE.Color(0xdbe2ec),
    groundAlbedo: srgbVec3(0.76, 0.80, 0.85),
    stoneAlbedo: srgbVec3(0.46, 0.44, 0.43),
    ambientColor: srgbVec3(0.92, 0.95, 1.0),
    groundAmbient: 0.56,
    propAmbient: 0.38,
    dirColor: srgbVec3(1.0, 0.98, 0.94),
    dirEnergy: 0.48,
    fireEnergyMul: 0.95,
    showDecor: false,
    groundDetail: 0.0,
  },
};

const controls: TechniqueControlDef[] = [
  {
    key: 'stage',
    label: '9 步拆解视图 / Breakdown',
    type: 'select',
    defaultValue: 'full',
    options: [
      { value: 'full', label: '完整篝火 / Full Campfire' },
      { value: 'step1_body', label: '1. 热力场 + 轮廓噪波 / Thermal Field' },
      { value: 'step2_particles', label: '2. + 独立浮力粒子 / + Buoyant Particles' },
      { value: 'step3_merge', label: '3. + 热场融合 / + Field Fusion' },
      { value: 'step4_alpha', label: '4. + 分层透明 / + Band Alpha' },
      { value: 'step5_haze', label: '5. + 像素热浪 / + Heat Haze' },
      { value: 'step6_sparks', label: '6. + 像素火星 / + Pixel Sparks' },
      { value: 'step7_dither', label: '7. + 像素抖动 / + Bayer Dither' },
      { value: 'debug_heat', label: '热力场峰值剖面 / Peak Heat Debug' },
    ],
  },
  {
    key: 'mood',
    label: '场景氛围 / Scene Mood',
    type: 'select',
    defaultValue: 'snow-night',
    options: [
      { value: 'snow-night', label: '雪夜林地 / Snowy Night' },
      { value: 'meadow', label: '草地营地 / Meadow Camp' },
      { value: 'studio', label: '亮灰拆解棚 / Studio Breakdown' },
    ],
  },
  { key: 'burn', label: '8. 燃烧值 / Burn Value', type: 'number', min: 0.05, max: 1.0, step: 0.01, defaultValue: 0.6 },
  { key: 'dither', label: '7. 像素抖动 / Bayer Dither', type: 'boolean', defaultValue: true },
  { key: 'haze', label: '5. 像素热浪 / Heat Haze', type: 'boolean', defaultValue: true },
  { key: 'sparks', label: '6. 火星密度 / Sparks', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.45 },
  { key: 'flicker', label: '摇曳闪烁 / Flicker', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.35 },
  { key: 'speed', label: '动画速度 / Speed', type: 'number', min: 0.1, max: 2.5, step: 0.05, defaultValue: 1.0 },
  { key: 'grid', label: '背景测试网格 / Test Grid', type: 'boolean', defaultValue: false },
  { key: 'obstacle', label: '9. 障碍物阻挡 (左键拖动) / Obstacle', type: 'boolean', defaultValue: false },
  {
    key: 'pixelHeight',
    label: '逻辑像素高度 / Pixel Height',
    type: 'select',
    defaultValue: '270',
    options: [
      { value: '180', label: '180 px (粗颗粒复古)' },
      { value: '270', label: '270 px (480×270 原作规格)' },
      { value: '360', label: '360 px (细腻像素)' },
      { value: '0', label: '原生分辨率 / Native' },
    ],
  },
  {
    key: 'projection',
    label: '相机投影 / Projection',
    type: 'select',
    defaultValue: 'ortho',
    options: [
      { value: 'ortho', label: '正交像素 / Orthographic' },
      { value: 'perspective', label: '透视 / Perspective' },
    ],
  },
];

function createOpaqueTarget(w: number, h: number): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(Math.max(2, w), Math.max(2, h));
  depthTexture.format = THREE.DepthFormat;
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;
  const rt = new THREE.WebGLRenderTarget(Math.max(2, w), Math.max(2, h), {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    depthTexture,
  });
  rt.texture.name = 'OpaqueLowRes';
  depthTexture.name = 'OpaqueDepth';
  return rt;
}

function createComposeTarget(w: number, h: number): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(Math.max(2, w), Math.max(2, h), {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: false,
  });
  rt.texture.name = 'ComposeLowRes';
  return rt;
}

function createShadowCube(size: number): THREE.WebGLCubeRenderTarget {
  const rt = new THREE.WebGLCubeRenderTarget(size, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    generateMipmaps: false,
    depthBuffer: true,
  });
  rt.texture.name = 'FirePointShadowCube';
  return rt;
}

/** Exact OpenGL cubemap face camera orientations so `texture(samplerCube, worldPos - lightPos)` needs zero flips. */
function createOpenGLCubeCameras(): THREE.PerspectiveCamera[] {
  const defs: Array<{ look: [number, number, number]; up: [number, number, number] }> = [
    { look: [1, 0, 0], up: [0, -1, 0] }, // +X
    { look: [-1, 0, 0], up: [0, -1, 0] }, // -X
    { look: [0, 1, 0], up: [0, 0, 1] }, // +Y
    { look: [0, -1, 0], up: [0, 0, -1] }, // -Y
    { look: [0, 0, 1], up: [0, -1, 0] }, // +Z
    { look: [0, 0, -1], up: [0, -1, 0] }, // -Z
  ];
  return defs.map(({ look, up }) => {
    const cam = new THREE.PerspectiveCamera(90, 1, 0.08, 12.0);
    cam.up.set(...up);
    cam.lookAt(...look);
    cam.updateProjectionMatrix();
    return cam;
  });
}

function buildSparkGeometry(): THREE.InstancedBufferGeometry {
  const corners = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const indices = [0, 1, 2, 0, 2, 3];
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
  geo.setAttribute('aInstanceSeed', new THREE.InstancedBufferAttribute(buildSparkSeedAttribute(), 4));
  geo.setIndex(indices);
  geo.instanceCount = SPARK_COUNT;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.5, 0), 4.0);
  return geo;
}

function buildSnowGeometry(): THREE.InstancedBufferGeometry {
  const count = 90;
  const corners = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const indices = [0, 1, 2, 0, 2, 3];
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    seeds[i * 4 + 0] = THREE.MathUtils.seededRandom(901 + i * 4);
    seeds[i * 4 + 1] = THREE.MathUtils.seededRandom(902 + i * 4);
    seeds[i * 4 + 2] = THREE.MathUtils.seededRandom(903 + i * 4);
    seeds[i * 4 + 3] = THREE.MathUtils.seededRandom(904 + i * 4);
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
  geo.setAttribute('aInstanceSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.setIndex(indices);
  geo.instanceCount = count;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 8.0);
  return geo;
}

export function createPixelCampfireRuntime(): TechniqueRuntime {
  const params = Object.fromEntries(controls.map((c) => [c.key, c.defaultValue]));
  const sim = new CampfireSimulation();

  // Render targets (low-res pixel buffers + omnidirectional cubemap point shadow)
  let lowW = 480;
  let lowH = 270;
  let opaqueRT = createOpaqueTarget(lowW, lowH);
  let composeRT = createComposeTarget(lowW, lowH);
  let shadowRes = 256;
  let shadowCubeRT = createShadowCube(shadowRes);
  const shadowCams = createOpenGLCubeCameras();

  // Shared surface lighting uniforms
  const sharedLight = {
    uFireLightPos: { value: CAMPFIRE_ORIGIN.clone().add(new THREE.Vector3(0, 0.6, 0)) },
    uFireLightColor: { value: new THREE.Vector3(1.0, 0.2, 0.03) },
    uFireLightEnergy: { value: 2.8 },
    uFireLightRange: { value: 6.4 },
    uPointShadowMap: { value: shadowCubeRT.texture },
    uShadowEnabled: { value: 1.0 },
    uDirLightDir: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
    uDirLightColor: { value: new THREE.Vector3(0.5, 0.65, 0.95) },
    uDirLightEnergy: { value: 0.55 },
    uAmbientColor: { value: new THREE.Vector3(0.35, 0.5, 0.8) },
    uFlare: { value: 0.5 },
    uTime: { value: 0.0 },
  };

  function makeSurfaceMat(opts: {
    name: string;
    albedo: THREE.Vector3;
    ambientEnergy: number;
    lightWrap?: number;
    lightSteepness?: number;
    burning?: boolean;
    coalBed?: boolean;
    groundDetail?: number;
  }): THREE.RawShaderMaterial {
    const mat = createRawGLSL3Material({
      name: opts.name,
      vertexShader: surfaceVert,
      fragmentShader: surfaceFrag,
      uniforms: {
        ...sharedLight,
        uAlbedo: { value: opts.albedo.clone() },
        uAmbientEnergy: { value: opts.ambientEnergy },
        uLightWrap: { value: opts.lightWrap ?? 0.0 },
        uLightSteepness: { value: opts.lightSteepness ?? 1.0 },
        uBurning: { value: opts.burning ? 1.0 : 0.0 },
        uCoalBed: { value: opts.coalBed ? 1.0 : 0.0 },
        uBarkColor: { value: srgbVec3(0.32, 0.2, 0.12) },
        uBarkDarkColor: { value: srgbVec3(0.22, 0.13, 0.08) },
        uCharColor: { value: srgbVec3(0.1, 0.075, 0.065) },
        uAshColor: { value: srgbVec3(0.42, 0.38, 0.35) },
        uEmberHot: { value: srgbVec3(0.95, 0.66, 0.36) },
        uEmberWarm: { value: srgbVec3(0.6, 0.25, 0.15) },
        uCharRadius: { value: 0.34 },
        uEmberRadius: { value: 0.26 },
        uEmberScale: { value: 6.0 },
        uGroundDetail: { value: opts.groundDetail ?? 0.0 },
      },
    });
    return mat;
  }

  // Opaque scene hierarchy
  const opaqueScene = new THREE.Scene();
  const campfireRoot = new THREE.Group();
  campfireRoot.position.copy(CAMPFIRE_ORIGIN);
  opaqueScene.add(campfireRoot);

  const clearingGroundGeo = buildClearingGroundGeometry();
  const flatGroundGeo = buildFlatGroundGeometry();
  const groundMat = makeSurfaceMat({
    name: 'CampfireGround',
    albedo: srgbVec3(0.86, 0.89, 0.94),
    ambientEnergy: 0.36,
    lightWrap: 0.3,
    lightSteepness: 1.4,
    groundDetail: 1.0,
  });
  const groundMesh = new THREE.Mesh(clearingGroundGeo, groundMat);
  groundMesh.name = 'Ground';
  campfireRoot.add(groundMesh);

  const coalsGeo = buildCoalsGeometry();
  const coalsMat = makeSurfaceMat({
    name: 'CampfireCoals',
    albedo: srgbVec3(0.1, 0.075, 0.065),
    ambientEnergy: 0.3,
    burning: true,
    coalBed: true,
  });
  const coalsMesh = new THREE.Mesh(coalsGeo, coalsMat);
  coalsMesh.name = 'Coals';
  campfireRoot.add(coalsMesh);

  const logsGeo = buildLogsGeometry();
  const logsMat = makeSurfaceMat({
    name: 'CampfireLogs',
    albedo: srgbVec3(0.32, 0.2, 0.12),
    ambientEnergy: 0.3,
    burning: true,
    coalBed: false,
  });
  const logsMesh = new THREE.Mesh(logsGeo, logsMat);
  logsMesh.name = 'Logs';
  campfireRoot.add(logsMesh);

  const stonesGeo = buildStonesGeometry();
  const stonesMat = makeSurfaceMat({
    name: 'CampfireStones',
    albedo: srgbVec3(0.44, 0.45, 0.52),
    ambientEnergy: 0.34,
  });
  const stonesMesh = new THREE.Mesh(stonesGeo, stonesMat);
  stonesMesh.name = 'Stones';
  campfireRoot.add(stonesMesh);

  // Clearing environment decor (snow-dusted spruces & winter twigs)
  const decorGroup = new THREE.Group();
  decorGroup.name = 'ClearingDecor';
  const { trunksGeo, foliageGeo, snowCapsGeo } = buildClearingDecor();
  const trunkMat = makeSurfaceMat({
    name: 'PineTrunks',
    albedo: srgbVec3(0.16, 0.13, 0.14),
    ambientEnergy: 0.32,
  });
  const foliageMat = makeSurfaceMat({
    name: 'PineFoliage',
    albedo: srgbVec3(0.11, 0.19, 0.22),
    ambientEnergy: 0.36,
  });
  const snowCapMat = makeSurfaceMat({
    name: 'PineSnow',
    albedo: srgbVec3(0.88, 0.92, 0.97),
    ambientEnergy: 0.52,
  });
  const trunksMesh = new THREE.Mesh(trunksGeo, trunkMat);
  const foliageMesh = new THREE.Mesh(foliageGeo, foliageMat);
  const snowCapsMesh = new THREE.Mesh(snowCapsGeo, snowCapMat);
  decorGroup.add(trunksMesh, foliageMesh, snowCapsMesh);
  campfireRoot.add(decorGroup);

  // Step 4-5 rear 8x4 test grid for inspecting alpha & heat haze refraction
  const gridGeo = buildTestGridGeometry();
  const gridMat = makeSurfaceMat({
    name: 'TestGrid',
    albedo: srgbVec3(0.28, 0.33, 0.39),
    ambientEnergy: 0.85,
  });
  const gridMesh = new THREE.Mesh(gridGeo, gridMat);
  gridMesh.name = 'TestGrid';
  gridMesh.position.set(0, 0, -0.78);
  gridMesh.visible = false;
  campfireRoot.add(gridMesh);

  // Step 9 floating draggable obstacle disc
  const obstacleGeo = buildObstacleDiscGeometry();
  const obstacleMat = makeSurfaceMat({
    name: 'ObstacleDisc',
    albedo: srgbVec3(0.26, 0.2, 0.18),
    ambientEnergy: 0.35,
  });
  const obstacleMesh = new THREE.Mesh(obstacleGeo, obstacleMat);
  obstacleMesh.name = 'ObstacleDisc';
  obstacleMesh.position.set(0.0, 0.84, 0.06);
  obstacleMesh.visible = false;
  campfireRoot.add(obstacleMesh);

  // Point-light shadow depth pass material (used as opaqueScene.overrideMaterial during shadow cubemap pass)
  const shadowMat = createRawGLSL3Material({
    name: 'PointShadowDepth',
    vertexShader: shadowVert,
    fragmentShader: shadowFrag,
    side: THREE.DoubleSide,
    uniforms: {
      uFireLightPos: sharedLight.uFireLightPos,
      uFireLightRange: sharedLight.uFireLightRange,
    },
  });

  // Pass 2a: Fullscreen opaque copy -> composeRT
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const copyMat = createRawGLSL3Material({
    name: 'OpaqueCopy',
    vertexShader: upscaleVert,
    fragmentShader: upscaleFrag,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSource: { value: opaqueRT.texture },
      uLowResSize: { value: new THREE.Vector2(lowW, lowH) },
      uMode: { value: 0 },
    },
  });
  const copyQuad = new THREE.Mesh(quadGeo, copyMat);
  copyQuad.frustumCulled = false;
  const copyScene = new THREE.Scene();
  copyScene.add(copyQuad);
  const ndcCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // Pass 2b: Volumetric pixel-quantized heat haze plume (BackSide box)
  const hazeGeo = new THREE.BoxGeometry(1.20, 2.96, 1.20);
  const hazeMat = createRawGLSL3Material({
    name: 'HeatHazePlume',
    vertexShader: hazeVert,
    fragmentShader: hazeFrag,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: opaqueRT.texture },
      uSceneDepth: { value: opaqueRT.depthTexture },
      uLowResSize: { value: new THREE.Vector2(lowW, lowH) },
      uInvViewProj: { value: new THREE.Matrix4() },
      uInvModel: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() },
      uCamForward: { value: new THREE.Vector3(0, 0, -1) },
      uIsOrtho: { value: 1.0 },
      uTime: { value: 0.0 },
      uStrength: { value: 1.0 },
    },
  });
  const hazeMesh = new THREE.Mesh(hazeGeo, hazeMat);
  hazeMesh.name = 'HeatHazeBox';
  hazeMesh.position.copy(CAMPFIRE_ORIGIN).add(new THREE.Vector3(0, 1.56, 0));

  // Pass 2c: Volumetric raymarched 3D pixel flame (BackSide box)
  const flameGeo = new THREE.BoxGeometry(1.22, 2.24, 1.22);
  const flameMat = createRawGLSL3Material({
    name: 'VolumetricPixelFlame',
    vertexShader: flameVert,
    fragmentShader: flameFrag,
    side: THREE.BackSide,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneDepth: { value: opaqueRT.depthTexture },
      uLowResSize: { value: new THREE.Vector2(lowW, lowH) },
      uInvViewProj: { value: new THREE.Matrix4() },
      uInvModel: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() },
      uCamForward: { value: new THREE.Vector3(0, 0, -1) },
      uIsOrtho: { value: 1.0 },

      uColorOuter: { value: srgbVec3(0.7, 0.25, 0.13) },
      uColorMid: { value: srgbVec3(0.93, 0.52, 0.24) },
      uColorCore: { value: srgbVec3(1.0, 0.87, 0.6) },
      uHeatSteps: { value: new THREE.Vector2(0.36, 0.8) },
      uFlameHeight: { value: 1.35 },
      uFlameRadius: { value: 0.46 },
      uFlameBase: { value: 0.08 },
      uRiseSpeed: { value: 1.4 },
      uTurbulence: { value: 0.83 },
      uMarchSteps: { value: 56 },

      uFireParticles: { value: sim.state.particleSpheres },
      uFireParticleHeat: { value: sim.state.particleHeat },

      uFireTime: { value: 0.0 },
      uFlare: { value: 0.5 },
      uFireBody: { value: 0.55 },
      uFireGirth: { value: 1.0 },
      uFireTurbulence: { value: 1.0 },
      uFireSteps: { value: new THREE.Vector2(0, 0) },
      uFireAlpha: { value: new THREE.Vector3(0.75, 0.87, 0.96) },

      uParticleWeight: { value: 1.0 },
      uMergeParticles: { value: 1.0 },
      uUseAlpha: { value: 1.0 },
      uUseDither: { value: 1.0 },
      uDebugHeat: { value: 0 },
      uObstacle: { value: new THREE.Vector4(0, 0, 0, 0) },
      uObstacleHalfH: { value: 0.12 },
    },
  });
  const flameMesh = new THREE.Mesh(flameGeo, flameMat);
  flameMesh.name = 'FlameVolumeBox';
  flameMesh.renderOrder = 10;

  // Pass 2d: Screen-pixel-snapped rising instanced sparks
  const sparkGeo = buildSparkGeometry();
  const sparkMat = createRawGLSL3Material({
    name: 'PixelSparks',
    vertexShader: sparksVert,
    fragmentShader: sparksFrag,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneDepth: { value: opaqueRT.depthTexture },
      uLowResSize: { value: new THREE.Vector2(lowW, lowH) },
      uSparkTime: { value: 0.0 },
      uSparkAmount: { value: 0.45 },
      uFlare: { value: 0.5 },
      uLife: { value: 1.6 },
      uRise: { value: 1.4 },
      uSpread: { value: 0.28 },
      uColorHot: { value: srgbVec3(0.97, 0.87, 0.66) },
      uColorWarm: { value: srgbVec3(0.87, 0.53, 0.3) },
      uColorCool: { value: srgbVec3(0.62, 0.27, 0.17) },
      uColorDying: { value: srgbVec3(0.45, 0.12, 0.06) },
    },
  });
  const sparksMesh = new THREE.Mesh(sparkGeo, sparkMat);
  sparksMesh.name = 'PixelSparks';
  sparksMesh.frustumCulled = false;
  sparksMesh.renderOrder = 15;

  // Pass 2e: Subtle 1px screen-snapped falling pixel snowflakes (Snowy Night mood only)
  const snowGeo = buildSnowGeometry();
  const snowMat = createRawGLSL3Material({
    name: 'PixelSnowfall',
    vertexShader: snowVert,
    fragmentShader: snowFrag,
    side: THREE.DoubleSide,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneDepth: { value: opaqueRT.depthTexture },
      uLowResSize: { value: new THREE.Vector2(lowW, lowH) },
      uTime: { value: 0.0 },
    },
  });
  const snowMesh = new THREE.Mesh(snowGeo, snowMat);
  snowMesh.name = 'PixelSnowfall';
  snowMesh.position.copy(CAMPFIRE_ORIGIN);
  snowMesh.frustumCulled = false;
  snowMesh.renderOrder = 18;

  const vfxScene = new THREE.Scene();
  vfxScene.add(hazeMesh, flameMesh, sparksMesh, snowMesh);

  // Pass 3: Upscale composeRT -> screen viewport
  const presentMat = createRawGLSL3Material({
    name: 'PixelPresent',
    vertexShader: upscaleVert,
    fragmentShader: upscaleFrag,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSource: { value: composeRT.texture },
      uLowResSize: { value: new THREE.Vector2(lowW, lowH) },
      uMode: { value: 1 },
    },
  });
  const presentQuad = new THREE.Mesh(quadGeo, presentMat);
  presentQuad.frustumCulled = false;
  const presentScene = new THREE.Scene();
  presentScene.add(presentQuad);

  // Reusable math scratch objects (zero per-frame heap churn)
  const orthoCam = new THREE.OrthographicCamera(-3, 3, 3, -3, 0.1, 140);
  const viewProj = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();
  const camDir = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const camBack = new THREE.Vector3();
  const camToTarget = new THREE.Vector3();
  const focusPoint = CAMPFIRE_ORIGIN.clone().add(new THREE.Vector3(0, 0.7, 0));
  const dirLightVec = new THREE.Vector3();
  const clearColorSaved = new THREE.Color();

  // Left-drag interaction for Step 9 Obstacle Disc (follows Agent.md picking rules strictly)
  let boundCanvas: HTMLCanvasElement | undefined;
  let lastViewport: ViewportRect = { x: 0, y: 0, width: 1, height: 1, scissorX: 0, scissorY: 0, scissorWidth: 1, scissorHeight: 1 };
  let pickCamera: THREE.Camera = new THREE.PerspectiveCamera();
  const raycaster = new THREE.Raycaster();
  const pointerCoords = new THREE.Vector2();
  const dragPlane = new THREE.Plane();
  const dragHit = new THREE.Vector3();
  const grabOffset = new THREE.Vector3();
  const obstacleWorld = new THREE.Vector3();
  const dragNormal = new THREE.Vector3();
  let dragPointerId = -1;
  const pointerEvents = new AbortController();

  function releaseObstacleDrag() {
    if (dragPointerId >= 0 && boundCanvas?.hasPointerCapture(dragPointerId)) {
      boundCanvas.releasePointerCapture(dragPointerId);
    }
    dragPointerId = -1;
  }

  function bindObstacleDrag(canvas: HTMLCanvasElement) {
    if (boundCanvas === canvas) return;
    boundCanvas = canvas;
    const opts = { capture: true, signal: pointerEvents.signal };

    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (!e.isPrimary || e.button !== 0 || dragPointerId !== -1 || !params.obstacle) return;
        if (!pointerNdc(e, canvas, lastViewport, pointerCoords)) return;
        obstacleMesh.updateWorldMatrix(true, false);
        raycaster.setFromCamera(pointerCoords, pickCamera);
        const hits = raycaster.intersectObject(obstacleMesh, false);
        if (hits.length === 0) return;

        e.stopImmediatePropagation();
        dragPointerId = e.pointerId;
        canvas.setPointerCapture(dragPointerId);
        obstacleMesh.getWorldPosition(obstacleWorld);
        grabOffset.copy(obstacleWorld).sub(hits[0].point);
        pickCamera.getWorldDirection(dragNormal).negate();
        dragPlane.setFromNormalAndCoplanarPoint(dragNormal, hits[0].point);
      },
      opts,
    );

    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== dragPointerId || !(e.buttons & 1) || !params.obstacle) return;
        if (!pointerNdc(e, canvas, lastViewport, pointerCoords)) return;
        raycaster.setFromCamera(pointerCoords, pickCamera);
        if (!raycaster.ray.intersectPlane(dragPlane, dragHit)) return;
        dragHit.add(grabOffset).sub(CAMPFIRE_ORIGIN);
        obstacleMesh.position.set(
          THREE.MathUtils.clamp(dragHit.x, -1.65, 1.65),
          THREE.MathUtils.clamp(dragHit.y, 0.24, 2.2),
          THREE.MathUtils.clamp(dragHit.z, -1.65, 1.65),
        );
      },
      opts,
    );

    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      canvas.addEventListener(
        type,
        (e) => {
          if (e.pointerId === dragPointerId) releaseObstacleDrag();
        },
        opts,
      );
    }
    window.addEventListener('blur', releaseObstacleDrag, { signal: pointerEvents.signal });
    document.addEventListener('visibilitychange', releaseObstacleDrag, { signal: pointerEvents.signal });
  }

  let prevElapsed = -1;
  let coreOnly = false;
  let lastDrawCalls = 0;
  let lastTriangles = 0;
  let lastPasses = 0;
  let lastBandwidthMb = 0;

  function ensureLowResTargets(vp: ViewportRect, dpr: number) {
    const requestedH = parseInt(String(params.pixelHeight), 10) || 0;
    const targetH = requestedH > 0 ? requestedH : Math.max(64, Math.floor(vp.height * dpr));
    const targetW = Math.max(64, Math.round((targetH * vp.width) / Math.max(1, vp.height)));

    if (targetW !== lowW || targetH !== lowH) {
      opaqueRT.dispose();
      composeRT.dispose();
      lowW = targetW;
      lowH = targetH;
      opaqueRT = createOpaqueTarget(lowW, lowH);
      composeRT = createComposeTarget(lowW, lowH);

      copyMat.uniforms.uSource.value = opaqueRT.texture;
      copyMat.uniforms.uLowResSize.value.set(lowW, lowH);
      hazeMat.uniforms.uSceneColor.value = opaqueRT.texture;
      hazeMat.uniforms.uSceneDepth.value = opaqueRT.depthTexture;
      hazeMat.uniforms.uLowResSize.value.set(lowW, lowH);
      flameMat.uniforms.uSceneDepth.value = opaqueRT.depthTexture;
      flameMat.uniforms.uLowResSize.value.set(lowW, lowH);
      sparkMat.uniforms.uSceneDepth.value = opaqueRT.depthTexture;
      sparkMat.uniforms.uLowResSize.value.set(lowW, lowH);
      snowMat.uniforms.uSceneDepth.value = opaqueRT.depthTexture;
      snowMat.uniforms.uLowResSize.value.set(lowW, lowH);
      presentMat.uniforms.uSource.value = composeRT.texture;
      presentMat.uniforms.uLowResSize.value.set(lowW, lowH);
    }
  }

  function ensureShadowCube(size: number) {
    const desired = Math.min(512, Math.max(128, Math.floor(size / 4)));
    if (desired !== shadowRes) {
      shadowCubeRT.dispose();
      shadowRes = desired;
      shadowCubeRT = createShadowCube(shadowRes);
      sharedLight.uPointShadowMap.value = shadowCubeRT.texture;
    }
  }

  function resolveStageFlags(stage: StageId) {
    const isFull = stage === 'full';
    const isDebug = stage === 'debug_heat';
    const particleWeight = stage === 'step1_body' ? 0.0 : 1.0;
    const mergeParticles = stage === 'step2_particles' ? 0.0 : 1.0;
    const useAlpha = stage === 'step1_body' || stage === 'step2_particles' || stage === 'step3_merge' ? 0.0 : 1.0;
    const useHaze =
      isFull ? Boolean(params.haze)
      : stage === 'step5_haze' || stage === 'step6_sparks' || stage === 'step7_dither';
    const useSparks =
      isFull ? Number(params.sparks) > 0.001
      : stage === 'step6_sparks' || stage === 'step7_dither';
    const useDither =
      isFull ? Boolean(params.dither)
      : stage === 'step7_dither';
    const showGrid = Boolean(params.grid) || stage === 'step4_alpha' || stage === 'step5_haze';
    return { particleWeight, mergeParticles, useAlpha, useHaze, useSparks, useDither, showGrid, isDebug };
  }

  const allSurfaceMats = [groundMat, coalsMat, logsMat, stonesMat, trunkMat, foliageMat, snowCapMat, gridMat, obstacleMat];

  return {
    id: 'vfx-decals/pixel-campfire',
    auxiliary: [groundMesh, stonesMesh, decorGroup, gridMesh, obstacleMesh, snowMesh],

    setCoreOnly(value: boolean) {
      coreOnly = value;
    },

    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) {
      params[key] = value;
      if (key === 'obstacle' && !value) releaseObstacleDrag();
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const dt = prevElapsed < 0 ? 0 : Math.max(0, Math.min(0.05, elapsedSeconds - prevElapsed));
      prevElapsed = elapsedSeconds;

      const mood = MOODS[(params.mood as MoodId) ?? 'snow-night'] ?? MOODS['snow-night'];
      const stage = (params.stage as StageId) ?? 'full';
      const flags = resolveStageFlags(stage);

      const invScale = 1.0 / Math.max(sim.state.fireScale, 1e-4);
      const activeObstacle = params.obstacle
        ? {
            x: obstacleMesh.position.x * invScale,
            y: obstacleMesh.position.y * invScale,
            z: obstacleMesh.position.z * invScale,
            radius: 0.45 * invScale,
            halfHeight: 0.12 * invScale,
          }
        : null;

      sim.step(constraints.animate && dt > 0 ? dt : 0, {
        burn: Number(params.burn),
        lightEnergy: 2.6 * mood.fireEnergyMul,
        lightRange: 6.4,
        flicker: Number(params.flicker),
        animationSpeed: Number(params.speed),
        sparks: Number(params.sparks),
        obstacle: activeObstacle,
      });

      const st = sim.state;
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, dirLightVec);

      // Update shared lighting & mood materials
      sharedLight.uFireLightPos.value.copy(CAMPFIRE_ORIGIN).add(st.lightLocalPos);
      sharedLight.uFireLightColor.value.set(st.lightColor.r, st.lightColor.g, st.lightColor.b);
      sharedLight.uFireLightEnergy.value = flags.isDebug ? 1.2 : st.lightEnergy;
      sharedLight.uFireLightRange.value = st.lightRange;
      sharedLight.uShadowEnabled.value = coreOnly ? 0.0 : 1.0;
      sharedLight.uDirLightDir.value.copy(dirLightVec);
      sharedLight.uDirLightColor.value.copy(mood.dirColor);
      sharedLight.uDirLightEnergy.value = mood.dirEnergy;
      sharedLight.uAmbientColor.value.copy(mood.ambientColor);
      sharedLight.uFlare.value = st.flare;
      sharedLight.uTime.value = st.clock;

      groundMesh.geometry = mood.showDecor ? clearingGroundGeo : flatGroundGeo;
      groundMat.uniforms.uAlbedo.value.copy(mood.groundAlbedo);
      groundMat.uniforms.uAmbientEnergy.value = mood.groundAmbient;
      groundMat.uniforms.uGroundDetail.value = mood.groundDetail;
      stonesMat.uniforms.uAlbedo.value.copy(mood.stoneAlbedo);
      stonesMat.uniforms.uAmbientEnergy.value = mood.propAmbient;

      decorGroup.visible = mood.showDecor;
      snowCapsMesh.visible = params.mood === 'snow-night';
      snowMesh.visible = params.mood === 'snow-night' && stage === 'full';
      snowMat.uniforms.uTime.value = st.clock;
      gridMesh.visible = flags.showGrid;
      obstacleMesh.visible = Boolean(params.obstacle);

      // Keep rear test grid oriented perpendicular to viewing angle when toggled? No, fixed world plane behind fire like video.
      for (const m of allSurfaceMats) m.wireframe = constraints.showWireframe;
      flameMat.wireframe = constraints.showWireframe;

      // Sync flame proxy box transform & uniforms
      flameMesh.scale.setScalar(st.fireScale);
      flameMesh.position.set(CAMPFIRE_ORIGIN.x, CAMPFIRE_ORIGIN.y + 1.12 * st.fireScale, CAMPFIRE_ORIGIN.z);
      flameMesh.updateMatrixWorld(true);
      flameMat.uniforms.uInvModel.value.copy(flameMesh.matrixWorld).invert();

      const marchSteps = constraints.qualityTier === 'low' ? 28 : constraints.qualityTier === 'high' ? 80 : 56;
      flameMat.uniforms.uMarchSteps.value = marchSteps;
      flameMat.uniforms.uFireTime.value = st.clock;
      flameMat.uniforms.uFlare.value = st.flare;
      flameMat.uniforms.uFireBody.value = st.fireBody;
      flameMat.uniforms.uFireGirth.value = st.fireGirth;
      flameMat.uniforms.uFireTurbulence.value = st.fireTurbulence;
      flameMat.uniforms.uFireSteps.value.copy(st.fireSteps);
      flameMat.uniforms.uFireAlpha.value.copy(st.fireAlpha);
      flameMat.uniforms.uParticleWeight.value = flags.particleWeight;
      flameMat.uniforms.uMergeParticles.value = flags.mergeParticles;
      flameMat.uniforms.uUseAlpha.value = flags.useAlpha;
      flameMat.uniforms.uUseDither.value = flags.useDither ? 1.0 : 0.0;
      flameMat.uniforms.uDebugHeat.value = flags.isDebug ? 1 : 0;
      if (params.obstacle) {
        const sInv = 1.0 / Math.max(st.fireScale, 1e-4);
        flameMat.uniforms.uObstacle.value.set(
          obstacleMesh.position.x * sInv,
          obstacleMesh.position.y * sInv,
          obstacleMesh.position.z * sInv,
          0.45 * sInv,
        );
        flameMat.uniforms.uObstacleHalfH.value = 0.12 * sInv;
      } else {
        flameMat.uniforms.uObstacle.value.set(0, 0, 0, 0);
      }

      // Sync heat haze plume box
      hazeMesh.visible = flags.useHaze && !flags.isDebug;
      hazeMesh.scale.setScalar(st.fireScale);
      hazeMesh.position.set(CAMPFIRE_ORIGIN.x, CAMPFIRE_ORIGIN.y + 1.56 * st.fireScale, CAMPFIRE_ORIGIN.z);
      hazeMesh.updateMatrixWorld(true);
      hazeMat.uniforms.uInvModel.value.copy(hazeMesh.matrixWorld).invert();
      hazeMat.uniforms.uTime.value = st.clock;
      hazeMat.uniforms.uStrength.value = 0.6 + 0.65 * Number(params.burn);

      // Sync sparks
      sparksMesh.visible = flags.useSparks && !flags.isDebug;
      sparksMesh.scale.setScalar(st.fireScale);
      sparksMesh.position.copy(CAMPFIRE_ORIGIN);
      sparksMesh.updateMatrixWorld(true);
      sparkMat.uniforms.uSparkTime.value = st.clock;
      sparkMat.uniforms.uSparkAmount.value = st.sparkAmount;
      sparkMat.uniforms.uFlare.value = st.flare;
    },

    prepareFrame(_renderer, constraints) {
      ensureShadowCube(constraints.shadowMapSize);
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const dpr = renderer.getPixelRatio();
      ensureLowResTargets(vp, dpr);
      bindObstacleDrag(renderer.domElement);
      lastViewport = vp;

      const mood = MOODS[(params.mood as MoodId) ?? 'snow-night'] ?? MOODS['snow-night'];

      // Build either derived Orthographic camera (matching main.tscn & BV1iAHN6wEv2) or synced Perspective camera
      const useOrtho = params.projection !== 'perspective';
      let activeCam: THREE.Camera = camera;
      camera.updateMatrixWorld();

      if (useOrtho) {
        camera.getWorldDirection(camDir);
        const dist = Math.max(1.8, camToTarget.subVectors(focusPoint, camera.position).dot(camDir));
        const orthoHeight = 2.0 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * 0.94;
        const orthoWidth = orthoHeight * camera.aspect;
        orthoCam.left = -orthoWidth * 0.5;
        orthoCam.right = orthoWidth * 0.5;
        orthoCam.top = orthoHeight * 0.5;
        orthoCam.bottom = -orthoHeight * 0.5;
        orthoCam.near = -30.0;
        orthoCam.far = 140.0;
        orthoCam.position.copy(camera.position);
        orthoCam.quaternion.copy(camera.quaternion);
        orthoCam.updateMatrixWorld(true);

        // Snap orthographic camera origin to the discrete low-res pixel grid along right/up
        // (eliminates sub-pixel crawling during panning, matching timbercyke's ortho pixel pipeline).
        const texelW = orthoWidth / Math.max(1, lowW);
        const texelH = orthoHeight / Math.max(1, lowH);
        orthoCam.matrixWorld.extractBasis(camRight, camUp, camBack);
        const projX = orthoCam.position.dot(camRight);
        const projY = orthoCam.position.dot(camUp);
        orthoCam.position.addScaledVector(camRight, Math.round(projX / texelW) * texelW - projX);
        orthoCam.position.addScaledVector(camUp, Math.round(projY / texelH) * texelH - projY);

        orthoCam.updateProjectionMatrix();
        orthoCam.updateMatrixWorld(true);
        activeCam = orthoCam;
      }

      // Store actual displayed camera for left-drag obstacle raycasting
      pickCamera = activeCam;

      activeCam.getWorldDirection(camDir);
      viewProj.multiplyMatrices(activeCam.projectionMatrix, activeCam.matrixWorldInverse);
      invViewProj.copy(viewProj).invert();

      flameMat.uniforms.uInvViewProj.value.copy(invViewProj);
      flameMat.uniforms.uCamPos.value.copy(activeCam.position);
      flameMat.uniforms.uCamForward.value.copy(camDir);
      flameMat.uniforms.uIsOrtho.value = useOrtho ? 1.0 : 0.0;

      hazeMat.uniforms.uInvViewProj.value.copy(invViewProj);
      hazeMat.uniforms.uCamPos.value.copy(activeCam.position);
      hazeMat.uniforms.uCamForward.value.copy(camDir);
      hazeMat.uniforms.uIsOrtho.value = useOrtho ? 1.0 : 0.0;

      renderer.getClearColor(clearColorSaved);
      const savedAlpha = renderer.getClearAlpha();

      let passes = 0;
      let draws = 0;
      let tris = 0;
      const trackRender = (scene: THREE.Scene, cam: THREE.Camera) => {
        const info = renderer.info.render;
        const c0 = renderer.info.autoReset ? 0 : info.calls;
        const t0 = renderer.info.autoReset ? 0 : info.triangles;
        renderer.render(scene, cam);
        draws += info.calls - c0;
        tris += info.triangles - t0;
        passes++;
      };

      try {
        renderer.setScissorTest(false);

        // Pass 0: Omnidirectional point-light cubemap shadow pass (stones, logs, decor, obstacle)
        if (!coreOnly) {
          const lightPos = sharedLight.uFireLightPos.value;
          const prevGroundVis = groundMesh.visible;
          const prevGridVis = gridMesh.visible;
          groundMesh.visible = false; // ground only receives shadows
          gridMesh.visible = false;
          opaqueScene.overrideMaterial = shadowMat;
          renderer.setClearColor(0xffffff, 1.0);
          for (let face = 0; face < 6; face++) {
            const sc = shadowCams[face];
            sc.position.copy(lightPos);
            sc.far = sharedLight.uFireLightRange.value + 0.5;
            sc.updateMatrixWorld(true);
            renderer.setRenderTarget(shadowCubeRT, face);
            renderer.clear(true, true, false);
            trackRender(opaqueScene, sc);
          }
          opaqueScene.overrideMaterial = null;
          groundMesh.visible = prevGroundVis;
          gridMesh.visible = prevGridVis;
        }

        // Pass 1: Low-res opaque 3D pixel scene (color + hardware depth texture)
        renderer.setClearColor(coreOnly ? 0x0d0b08 : mood.bg, 1.0);
        renderer.setRenderTarget(opaqueRT);
        renderer.clear(true, true, true);
        trackRender(opaqueScene, activeCam);

        // Pass 2: Low-res composite (opaque copy + pixel heat haze + volumetric raymarched flame + pixel sparks)
        renderer.setRenderTarget(composeRT);
        renderer.clear(true, false, false);
        trackRender(copyScene, ndcCam);
        trackRender(vfxScene, activeCam);

        // Pass 3: Present low-res pixel canvas to display viewport
        const isNative = parseInt(String(params.pixelHeight), 10) === 0;
        presentMat.uniforms.uMode.value = isNative ? 1 : 1;
        renderer.setRenderTarget(null);
        renderer.setScissorTest(true);
        renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
        renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
        renderer.clear(true, true, false);
        trackRender(presentScene, ndcCam);
      } finally {
        renderer.setRenderTarget(null);
        renderer.setClearColor(clearColorSaved, savedAlpha);
      }

      lastPasses = passes;
      lastDrawCalls = draws;
      lastTriangles = tris;
      const lowBytes = lowW * lowH * (8 + 4) * 2; // opaque RGBA8+D24 + compose RGBA8
      const shadowBytes = coreOnly ? 0 : shadowRes * shadowRes * 6 * 4 * 2;
      lastBandwidthMb = Number(((lowBytes + shadowBytes) / (1024 * 1024)).toFixed(2));
    },

    getStats(): RuntimeStats {
      const marchSteps = Number(flameMat.uniforms.uMarchSteps.value);
      const hint = params.obstacle ? ' · 左键拖动障碍物 / Drag obstacle' : '';
      return {
        passes: lastPasses,
        drawCalls: lastDrawCalls,
        triangles: lastTriangles,
        activeRtCount: coreOnly ? 2 : 3,
        estimatedRtBandwidthMb: lastBandwidthMb,
        shadowMapRes: coreOnly ? null : shadowRes,
        note: `${lowW}×${lowH} px · ${marchSteps} steps · Burn ${Number(params.burn).toFixed(2)}${hint}`,
      };
    },

    dispose() {
      pointerEvents.abort();
      opaqueRT.dispose();
      composeRT.dispose();
      shadowCubeRT.dispose();
      for (const g of [clearingGroundGeo, flatGroundGeo, coalsGeo, logsGeo, stonesGeo, trunksGeo, foliageGeo, snowCapsGeo, gridGeo, obstacleGeo, quadGeo, hazeGeo, flameGeo, sparkGeo, snowGeo]) {
        g.dispose();
      }
      for (const m of [...allSurfaceMats, shadowMat, copyMat, hazeMat, flameMat, sparkMat, snowMat, presentMat]) {
        m.dispose();
      }
    },
  };
}
