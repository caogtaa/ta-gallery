import * as THREE from 'three';
import { type ValleyLayout, createFogValley, getValleyWhiteTexture, VALLEY_COLORS } from '@shared/scenes/fog-valley';
import { createProceduralSkyBackdrop } from '@shared/scenes/fog-sky';
import {
  computeLightDirection,
  countGeometryTriangles,
  estimateShadowMapBandwidthMb,
  stripGlslVersion,
} from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import depthVertRaw from './core/depth-pass.vert.glsl?raw';
import depthFragRaw from './core/depth-pass.frag.glsl?raw';
import fullscreenVertRaw from './core/fullscreen.vert.glsl?raw';
import injectFragRaw from './core/froxel-inject.frag.glsl?raw';
import accumFragRaw from './core/froxel-accumulate.frag.glsl?raw';
import applyFragRaw from './core/froxel-apply.frag.glsl?raw';

const SCENE_OPAQUE_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
in vec3 color;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uUseVertexColor;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vVertexColor;
out vec2 vUv;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vVertexColor = mix(vec3(1.0), color, uUseVertexColor);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SCENE_OPAQUE_FRAG = `
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vVertexColor;
in vec2 vUv;
uniform highp sampler2D uShadowMap;
uniform mat4 uLightViewProj;
uniform vec3 uLightDir;
uniform vec3 uAlbedo;
uniform sampler2D uMap;
uniform float uUseMap;
uniform vec3 uSunLightColor;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
out vec4 fragColor;

float sampleGroundShadow(vec3 wp, vec3 N, vec3 L) {
  float ndotl = max(dot(N, L), 0.0);
  vec4 lc = uLightViewProj * vec4(wp + N * 0.14, 1.0);
  vec3 sc = (lc.xyz / lc.w) * 0.5 + 0.5;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float bias = max(0.0028 * (1.0 - ndotl), 0.0008);
  float d = texture(uShadowMap, sc.xy).r;
  return (sc.z - bias <= d) ? 1.0 : 0.18;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  float ndotl = max(dot(N, L), 0.0);
  float vis = sampleGroundShadow(vWorldPos, N, L);

  vec3 albedo = uAlbedo * vVertexColor * mix(vec3(1.0), texture(uMap, vUv).rgb, uUseMap);
  vec3 hemi = mix(uSkyZenith * 0.45, uSkyHorizon * 0.55, N.y * 0.5 + 0.5);
  vec3 litLinear = albedo * (hemi * 0.65 + uSunLightColor * ndotl * 1.15 * vis);
  fragColor = vec4(litLinear, 1.0);
}
`;

interface FroxelGridConfig {
  w: number;
  h: number;
  d: number;
  cols: number;
  rows: number;
}

function resolveGridConfig(tier: GlobalConstraints['qualityTier'], preset: string): FroxelGridConfig {
  const effective = preset === 'auto' ? tier : preset;
  if (effective === 'low') return { w: 32, h: 18, d: 24, cols: 6, rows: 4 };
  if (effective === 'high') return { w: 96, h: 54, d: 48, cols: 8, rows: 6 };
  return { w: 64, h: 36, d: 32, cols: 8, rows: 4 };
}

function createShadowTarget(size: number): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(size, size);
  depthTexture.format = THREE.DepthFormat;
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;
  return new THREE.WebGLRenderTarget(size, size, {
    depthTexture,
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
}

function createSceneCaptureTarget(width: number, height: number, useHalfFloat: boolean): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(width, height);
  depthTexture.format = THREE.DepthFormat;
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;

  return new THREE.WebGLRenderTarget(width, height, {
    depthTexture,
    depthBuffer: true,
    stencilBuffer: false,
    type: useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
}

function createFroxelAtlasTarget(cfg: FroxelGridConfig, useHalfFloat: boolean, linear: boolean): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(cfg.w * cfg.cols, cfg.h * cfg.rows, {
    depthBuffer: false,
    stencilBuffer: false,
    type: useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    minFilter: linear ? THREE.LinearFilter : THREE.NearestFilter,
    magFilter: linear ? THREE.LinearFilter : THREE.NearestFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
}

export function createFroxelVolumetricFogRuntime(layout: ValleyLayout = 'grove'): TechniqueRuntime {
  const mainScene = new THREE.Scene();
  const depthScene = new THREE.Scene();
  const injectScene = new THREE.Scene();
  const accumScene = new THREE.Scene();
  const applyScene = new THREE.Scene();
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const sky = createProceduralSkyBackdrop(true);
  mainScene.add(sky.mesh);

  const lightDir = new THREE.Vector3(-0.3, 0.38, -0.87).normalize();
  const shadowCam = new THREE.OrthographicCamera(-26, 26, 26, -26, 2, 115);
  const lightViewProj = new THREE.Matrix4();
  const frustumCenter = new THREE.Vector3(0, 3.0, -10.0);

  let currentShadowSize = 1024;
  let shadowTarget = createShadowTarget(currentShadowSize);
  let sceneTarget: THREE.WebGLRenderTarget | null = null;
  let sceneTargetW = 0;
  let sceneTargetH = 0;

  let activeGrid = resolveGridConfig('medium', 'auto');
  let injectTarget: THREE.WebGLRenderTarget | null = null;
  let accumTarget: THREE.WebGLRenderTarget | null = null;
  let allocatedGridKey = '';
  let hdrScale = 1.0;

  const params: Record<string, number | boolean | string> = {
    gridPreset: 'auto',
    upsampleMode: '1',
    visibilityMode: 'stratified',
    fogDensity: 0.011,
    baseHeight: -0.8,
    heightFalloff: 0.24,
    anisotropyG: 0.62,
    sunIntensity: 1.1,
    ambientScatter: 0.36,
    noiseStrength: 0.45,
    fogFar: 72.0,
  };

  const sceneMaterials: THREE.RawShaderMaterial[] = [];

  const valley = createFogValley(({ color, isTerrain, map }) => {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: SCENE_OPAQUE_VERT,
      fragmentShader: SCENE_OPAQUE_FRAG,
      uniforms: {
        uUseVertexColor: { value: isTerrain ? 1.0 : 0.0 },
        uShadowMap: { value: shadowTarget.depthTexture },
        uLightViewProj: { value: lightViewProj.clone() },
        uLightDir: { value: lightDir.clone() },
        uAlbedo: { value: color.clone() },
        uMap: { value: map ?? getValleyWhiteTexture() },
        uUseMap: { value: map ? 1.0 : 0.0 },
        uSunLightColor: { value: VALLEY_COLORS.sunLightColor.clone() },
        uSkyZenith: { value: VALLEY_COLORS.skyZenith.clone() },
        uSkyHorizon: { value: VALLEY_COLORS.skyHorizon.clone() },
      },
    });
    sceneMaterials.push(mat);
    return mat;
  }, layout);
  mainScene.add(valley.root);

  const depthVert = stripGlslVersion(depthVertRaw);
  const depthFrag = stripGlslVersion(depthFragRaw);
  const depthClones: Array<{ mesh: THREE.Mesh; material: THREE.RawShaderMaterial; source: THREE.Mesh }> = [];
  const addDepthClone = (c: (typeof valley.casters)[number]) => {
    const dMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: depthVert,
      fragmentShader: depthFrag,
      depthWrite: true,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: 1.5,
      polygonOffsetUnits: 2.0,
      uniforms: {
        uModel: { value: new THREE.Matrix4() },
        uLightViewProj: { value: lightViewProj.clone() },
      },
    });
    const dMesh = new THREE.Mesh(c.mesh.geometry, dMat);
    dMesh.frustumCulled = false;
    depthScene.add(dMesh);
    depthClones.push({ mesh: dMesh, material: dMat, source: c.mesh });
  };  for (const c of valley.casters) addDepthClone(c);

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const fsVert = stripGlslVersion(fullscreenVertRaw);

  const injectMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: fsVert,
    fragmentShader: stripGlslVersion(injectFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uShadowMap: { value: shadowTarget.depthTexture },
      uInvViewProj: { value: new THREE.Matrix4() },
      uLightViewProj: { value: lightViewProj.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uCameraForward: { value: new THREE.Vector3(0, 0, -1) },
      uLightDir: { value: lightDir.clone() },
      uGridDim: { value: new THREE.Vector3(64, 36, 32) },
      uAtlasGrid: { value: new THREE.Vector2(8, 4) },
      uFogNear: { value: 0.8 },
      uFogFar: { value: 72.0 },
      uFogDensity: { value: 0.011 },
      uFogBaseHeight: { value: -0.8 },
      uHeightFalloff: { value: 0.24 },
      uAnisotropyG: { value: 0.62 },
      uSunIntensity: { value: 1.1 },
      uAmbientScatter: { value: 0.36 },
      uNoiseStrength: { value: 0.45 },
      uTime: { value: 0.0 },
      uHdrScale: { value: 1.0 },
      uShadowWorldPerTexel: { value: 52.0 / 1024.0 },
      uShadowUvPerTexel: { value: 1.0 / 1024.0 },
      uVisibilityMode: { value: 2 },
      uFogColor: { value: VALLEY_COLORS.fogColor.clone() },
      uSunScatterColor: { value: VALLEY_COLORS.sunScatterColor.clone() },
    },
  });
  const injectQuad = new THREE.Mesh(quadGeo, injectMat);
  injectQuad.frustumCulled = false;
  injectScene.add(injectQuad);

  const accumMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: fsVert,
    fragmentShader: stripGlslVersion(accumFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uFroxelInjectAtlas: { value: null },
      uGridDim: { value: new THREE.Vector3(64, 36, 32) },
      uAtlasGrid: { value: new THREE.Vector2(8, 4) },
      uHdrScale: { value: 1.0 },
    },
  });
  const accumQuad = new THREE.Mesh(quadGeo, accumMat);
  accumQuad.frustumCulled = false;
  accumScene.add(accumQuad);

  const applyMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: fsVert,
    fragmentShader: stripGlslVersion(applyFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uSceneDepth: { value: null },
      uFroxelAccumAtlas: { value: null },
      uGridDim: { value: new THREE.Vector3(64, 36, 32) },
      uAtlasGrid: { value: new THREE.Vector2(8, 4) },
      uCameraNear: { value: 0.25 },
      uCameraFar: { value: 220.0 },
      uFogNear: { value: 0.8 },
      uFogFar: { value: 72.0 },
      uHdrScale: { value: 1.0 },
      uUpsampleMode: { value: 1 },
    },
  });
  const applyQuad = new THREE.Mesh(quadGeo, applyMat);
  applyQuad.frustumCulled = false;
  applyScene.add(applyQuad);

  const viewProj = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();
  const camForward = new THREE.Vector3();

  const controls: TechniqueControlDef[] = [
    {
      key: 'gridPreset',
      label: '3D 体素网格分辨率',
      type: 'select',
      options: [
        { label: '跟随全局档位', value: 'auto' },
        { label: '低 32×18×24 (可见体素漏光)', value: 'low' },
        { label: '中 64×36×32 (旗舰移动)', value: 'medium' },
        { label: '高 96×54×48 (PC 高精)', value: 'high' },
      ],
      defaultValue: 'auto',
    },
    {
      key: 'upsampleMode',
      label: 'Apply 上采样方式',
      type: 'select',
      options: [
        { label: '双三次 B 样条 (4 tap/片 · 消除体素方块)', value: '1' },
        { label: '双线性 (1 tap/片 · 可见体素方块)', value: '0' },
      ],
      defaultValue: '1',
    },
    {
      key: 'visibilityMode', label: '体素阴影采样 / Visibility', type: 'select',
      options: [
        { label: '深度分层 8 × 2 / Stratified', value: 'stratified' },
        { label: '原版 4×4 PCF / Original', value: 'pcf' },
        { label: '中心单点 / Center', value: 'center' },
      ],
      defaultValue: 'stratified',
    },
    { key: 'fogDensity', label: '体积雾密度', type: 'number', min: 0.008, max: 0.1, step: 0.003, defaultValue: 0.011 },
    { key: 'baseHeight', label: '雾层基准海拔 (m)', type: 'number', min: -4.0, max: 6.0, step: 0.25, defaultValue: -0.8 },
    { key: 'heightFalloff', label: '高度衰减斜率', type: 'number', min: 0.05, max: 0.6, step: 0.02, defaultValue: 0.24 },
    { key: 'anisotropyG', label: 'HG 前向各向异性 g', type: 'number', min: 0.0, max: 0.86, step: 0.02, defaultValue: 0.62 },
    { key: 'sunIntensity', label: '光柱散射强度', type: 'number', min: 0.5, max: 5.5, step: 0.15, defaultValue: 1.1 },
    { key: 'fogFar', label: '体素远端深度 (m)', type: 'number', min: 35.0, max: 110.0, step: 5.0, defaultValue: 72.0 },
  ];

  return {
    id: 'fog/froxel-volumetric-fog',
    inputScenes: [mainScene],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      if (constraints.shadowMapSize !== currentShadowSize) {
        currentShadowSize = constraints.shadowMapSize;
        shadowTarget.dispose();
        shadowTarget = createShadowTarget(currentShadowSize);
      }

      activeGrid = resolveGridConfig(constraints.qualityTier, String(params.gridPreset));

      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      valley.updateAnimation(elapsed, constraints.animate);
      // Pick up casters appended by the async props load so they cast volumetric shadows too.
      for (let i = depthClones.length; i < valley.casters.length; i++) addDepthClone(valley.casters[i]);

      shadowCam.position.copy(frustumCenter).addScaledVector(lightDir, 52.0);
      shadowCam.up.set(0, 1, 0);
      shadowCam.lookAt(frustumCenter);
      shadowCam.updateMatrixWorld(true);
      shadowCam.updateProjectionMatrix();
      lightViewProj.multiplyMatrices(shadowCam.projectionMatrix, shadowCam.matrixWorldInverse);

      for (const c of depthClones) {
        c.material.uniforms.uModel.value.copy(c.source.matrixWorld);
        c.material.uniforms.uLightViewProj.value.copy(lightViewProj);
      }
      for (const m of sceneMaterials) {
        m.uniforms.uShadowMap.value = shadowTarget.depthTexture;
        m.uniforms.uLightViewProj.value.copy(lightViewProj);
        m.uniforms.uLightDir.value.copy(lightDir);
        m.wireframe = constraints.showWireframe;
      }

      const fogFar = Number(params.fogFar);
      injectMat.uniforms.uShadowMap.value = shadowTarget.depthTexture;
      injectMat.uniforms.uLightViewProj.value.copy(lightViewProj);
      injectMat.uniforms.uLightDir.value.copy(lightDir);
      injectMat.uniforms.uGridDim.value.set(activeGrid.w, activeGrid.h, activeGrid.d);
      injectMat.uniforms.uAtlasGrid.value.set(activeGrid.cols, activeGrid.rows);
      injectMat.uniforms.uFogFar.value = fogFar;
      injectMat.uniforms.uFogDensity.value = constraints.hideFog ? 0 : Number(params.fogDensity);
      injectMat.uniforms.uFogBaseHeight.value = Number(params.baseHeight);
      injectMat.uniforms.uHeightFalloff.value = Number(params.heightFalloff);
      injectMat.uniforms.uAnisotropyG.value = Number(params.anisotropyG);
      injectMat.uniforms.uSunIntensity.value = Number(params.sunIntensity);
      injectMat.uniforms.uAmbientScatter.value = Number(params.ambientScatter);
      injectMat.uniforms.uNoiseStrength.value = Number(params.noiseStrength);
      injectMat.uniforms.uTime.value = constraints.animate ? elapsed : 1.2;
      // Shadow-map footprint of one froxel: world units per texel + UV per texel.
      const shadowFrustumWidth = shadowCam.right - shadowCam.left;
      injectMat.uniforms.uShadowWorldPerTexel.value = shadowFrustumWidth / Math.max(1, currentShadowSize);
      injectMat.uniforms.uShadowUvPerTexel.value = 1.0 / Math.max(1, currentShadowSize);
      injectMat.uniforms.uVisibilityMode.value =
        params.visibilityMode === 'stratified' ? 2 : params.visibilityMode === 'pcf' ? 1 : 0;

      accumMat.uniforms.uGridDim.value.set(activeGrid.w, activeGrid.h, activeGrid.d);
      accumMat.uniforms.uAtlasGrid.value.set(activeGrid.cols, activeGrid.rows);

      applyMat.uniforms.uGridDim.value.set(activeGrid.w, activeGrid.h, activeGrid.d);
      applyMat.uniforms.uAtlasGrid.value.set(activeGrid.cols, activeGrid.rows);
      applyMat.uniforms.uFogFar.value = fogFar;
      applyMat.uniforms.uUpsampleMode.value = parseInt(String(params.upsampleMode), 10) === 1 ? 1 : 0;
    },
    prepareFrame: (renderer) => {
      renderer.setRenderTarget(shadowTarget);
      // NOTE: do NOT call renderer.setViewport() here — it is the *canvas* viewport API,
      // multiplies by pixelRatio and would immediately resize the bound shadow RT.
      renderer.clear(true, true, false);
      renderer.render(depthScene, shadowCam);
      renderer.setRenderTarget(null);
    },
    renderViewport: (renderer, camera, viewport: ViewportRect, _constraints: GlobalConstraints) => {
      const supportsFloat =
        renderer.extensions.has('EXT_color_buffer_float') ||
        renderer.extensions.has('EXT_color_buffer_half_float');
      hdrScale = supportsFloat ? 1.0 : 4.0;

      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));
      if (!sceneTarget || sceneTargetW !== targetW || sceneTargetH !== targetH) {
        sceneTarget?.dispose();
        sceneTarget = createSceneCaptureTarget(targetW, targetH, supportsFloat);
        sceneTargetW = targetW;
        sceneTargetH = targetH;
      }

      const gridKey = `${activeGrid.w}x${activeGrid.h}x${activeGrid.d}_${supportsFloat ? 'f' : 'u'}`;
      if (allocatedGridKey !== gridKey || !injectTarget || !accumTarget) {
        injectTarget?.dispose();
        accumTarget?.dispose();
        injectTarget = createFroxelAtlasTarget(activeGrid, supportsFloat, false);
        accumTarget = createFroxelAtlasTarget(activeGrid, supportsFloat, true);
        allocatedGridKey = gridKey;
      }

      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(viewProj).invert();
      camera.getWorldDirection(camForward);

      renderer.setScissorTest(false);

      // Pass 2: Capture linear scene color + hardware depth
      sky.update(camera, lightDir);
      renderer.setRenderTarget(sceneTarget);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      // Pass 3A: Inject per-froxel scattering & transmittance into packed 3D atlas
      injectMat.uniforms.uInvViewProj.value.copy(invViewProj);
      injectMat.uniforms.uCameraPos.value.copy(camera.position);
      injectMat.uniforms.uCameraForward.value.copy(camForward);
      injectMat.uniforms.uHdrScale.value = hdrScale;
      renderer.setRenderTarget(injectTarget);
      renderer.clear(true, false, false);
      renderer.render(injectScene, quadCamera);

      // Pass 3B: Front-to-back Beer-Lambert slice accumulation
      accumMat.uniforms.uFroxelInjectAtlas.value = injectTarget.texture;
      accumMat.uniforms.uHdrScale.value = hdrScale;
      renderer.setRenderTarget(accumTarget);
      renderer.clear(true, false, false);
      renderer.render(accumScene, quadCamera);

      // Pass 4: O(1) Fullscreen Trilinear Froxel Composite (scissor-clipped cleanly)
      applyMat.uniforms.uSceneColor.value = sceneTarget.texture;
      applyMat.uniforms.uSceneDepth.value = sceneTarget.depthTexture;
      applyMat.uniforms.uFroxelAccumAtlas.value = accumTarget.texture;
      applyMat.uniforms.uCameraNear.value = camera.near;
      applyMat.uniforms.uCameraFar.value = camera.far;
      applyMat.uniforms.uHdrScale.value = hdrScale;

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(applyScene, quadCamera);
    },
    getStats: (): RuntimeStats => {
      const smBw = estimateShadowMapBandwidthMb(currentShadowSize, 4);
      const sceneBw = (sceneTargetW * sceneTargetH * 12 * 2) / (1024 * 1024);
      const froxelVoxels = activeGrid.w * activeGrid.h * activeGrid.d;
      const froxelBw = (froxelVoxels * 8 * 4) / (1024 * 1024);
      return {
        passes: 5,
        drawCalls: depthClones.length + valley.meshes.length + 4,
        triangles: countGeometryTriangles(depthScene) + countGeometryTriangles(mainScene) + 6,
        activeRtCount: 4,
        estimatedRtBandwidthMb: Number((smBw + sceneBw + froxelBw).toFixed(2)),
        shadowMapRes: currentShadowSize,
        note: `网格 ${activeGrid.w}×${activeGrid.h}×${activeGrid.d}；全屏每像素仅 O(1) 查表${params.upsampleMode === '1' ? '（双三次 8 tap）' : '（双线性 2 tap）'}，切低档可观察柱边体素漏光`,
      };
    },
    dispose: () => {
      shadowTarget.dispose();
      sceneTarget?.dispose();
      injectTarget?.dispose();
      accumTarget?.dispose();
      valley.dispose();
      sky.dispose();
      quadGeo.dispose();
      injectMat.dispose();
      accumMat.dispose();
      applyMat.dispose();
      for (const c of depthClones) c.material.dispose();
    },
  };
}
