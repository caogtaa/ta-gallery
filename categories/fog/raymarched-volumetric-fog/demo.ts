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
import raymarchVertRaw from './core/volumetric-raymarch.vert.glsl?raw';
import raymarchFragRaw from './core/volumetric-raymarch.frag.glsl?raw';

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

function resolveSteps(tier: GlobalConstraints['qualityTier'], override: string): number {
  if (override === '16') return 16;
  if (override === '32') return 32;
  if (override === '64') return 64;
  if (tier === 'low') return 16;
  if (tier === 'high') return 64;
  return 32;
}

export function createRaymarchedVolumetricFogRuntime(layout: ValleyLayout = 'grove'): TechniqueRuntime {
  const mainScene = new THREE.Scene();
  const depthScene = new THREE.Scene();
  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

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

  const params: Record<string, number | boolean | string> = {
    stepCount: 'auto',
    fogDensity: 0.011,
    baseHeight: -0.8,
    heightFalloff: 0.24,
    anisotropyG: 0.62,
    sunIntensity: 1.1,
    ambientScatter: 0.36,
    noiseStrength: 0.45,
    useJitter: true,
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

  const postGeo = new THREE.PlaneGeometry(2, 2);
  const postMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(raymarchVertRaw),
    fragmentShader: stripGlslVersion(raymarchFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uSceneDepth: { value: null },
      uShadowMap: { value: shadowTarget.depthTexture },
      uInvViewProj: { value: new THREE.Matrix4() },
      uLightViewProj: { value: lightViewProj.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uLightDir: { value: lightDir.clone() },
      uStepCount: { value: 32 },
      uMaxFogDistance: { value: 68.0 },
      uFogDensity: { value: 0.011 },
      uFogBaseHeight: { value: -0.8 },
      uHeightFalloff: { value: 0.24 },
      uAnisotropyG: { value: 0.62 },
      uSunIntensity: { value: 1.1 },
      uAmbientScatter: { value: 0.36 },
      uNoiseStrength: { value: 0.45 },
      uUseJitter: { value: 1.0 },
      uTime: { value: 0.0 },
      uFogColor: { value: VALLEY_COLORS.fogColor.clone() },
      uSunScatterColor: { value: VALLEY_COLORS.sunScatterColor.clone() },
    },
  });
  const postQuad = new THREE.Mesh(postGeo, postMat);
  postQuad.frustumCulled = false;
  postScene.add(postQuad);

  const viewProj = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();
  let activeSteps = 32;

  const controls: TechniqueControlDef[] = [
    {
      key: 'stepCount',
      label: '步进次数 (Steps/px)',
      type: 'select',
      options: [
        { label: '跟随全局档位 (16/32/64)', value: 'auto' },
        { label: '16 步 (低档·可见噪点/条带)', value: '16' },
        { label: '32 步 (均衡)', value: '32' },
        { label: '64 步 (高精光柱)', value: '64' },
      ],
      defaultValue: 'auto',
    },
    { key: 'fogDensity', label: '体积雾密度', type: 'number', min: 0.008, max: 0.1, step: 0.003, defaultValue: 0.011 },
    { key: 'baseHeight', label: '雾层基准海拔 (m)', type: 'number', min: -4.0, max: 6.0, step: 0.25, defaultValue: -0.8 },
    { key: 'heightFalloff', label: '高度衰减斜率', type: 'number', min: 0.05, max: 0.6, step: 0.02, defaultValue: 0.24 },
    { key: 'anisotropyG', label: 'HG 前向各向异性 g', type: 'number', min: 0.0, max: 0.86, step: 0.02, defaultValue: 0.62 },
    { key: 'sunIntensity', label: '光柱散射强度', type: 'number', min: 0.5, max: 5.5, step: 0.15, defaultValue: 1.1 },
    { key: 'noiseStrength', label: '3D 漂移雾噪点', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.45 },
    { key: 'useJitter', label: '开启 IGN 抖动 (关看条带)', type: 'boolean', defaultValue: true },
  ];

  return {
    id: 'fog/raymarched-volumetric-fog',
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

      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      valley.updateAnimation(elapsed, constraints.animate);
      // Pick up casters appended by the async props load so they cast volumetric shadows too.
      for (let i = depthClones.length; i < valley.casters.length; i++) addDepthClone(valley.casters[i]);

      // Update valley shadow frustum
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

      activeSteps = resolveSteps(constraints.qualityTier, String(params.stepCount));
      postMat.uniforms.uShadowMap.value = shadowTarget.depthTexture;
      postMat.uniforms.uLightViewProj.value.copy(lightViewProj);
      postMat.uniforms.uLightDir.value.copy(lightDir);
      postMat.uniforms.uStepCount.value = activeSteps;
      postMat.uniforms.uFogDensity.value = constraints.hideFog ? 0 : Number(params.fogDensity);
      postMat.uniforms.uFogBaseHeight.value = Number(params.baseHeight);
      postMat.uniforms.uHeightFalloff.value = Number(params.heightFalloff);
      postMat.uniforms.uAnisotropyG.value = Number(params.anisotropyG);
      postMat.uniforms.uSunIntensity.value = Number(params.sunIntensity);
      postMat.uniforms.uAmbientScatter.value = Number(params.ambientScatter);
      postMat.uniforms.uNoiseStrength.value = Number(params.noiseStrength);
      postMat.uniforms.uUseJitter.value = params.useJitter ? 1.0 : 0.0;
      postMat.uniforms.uTime.value = constraints.animate ? elapsed : 1.2;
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
      const targetW = Math.max(1, Math.floor(viewport.width));
      const targetH = Math.max(1, Math.floor(viewport.height));
      if (!sceneTarget || sceneTargetW !== targetW || sceneTargetH !== targetH) {
        sceneTarget?.dispose();
        const supportsFloat =
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float');
        sceneTarget = createSceneCaptureTarget(targetW, targetH, supportsFloat);
        sceneTargetW = targetW;
        sceneTargetH = targetH;
      }

      // Pass 2: Capture linear scene color + hardware depth offscreen
      sky.update(camera, lightDir);
      renderer.setScissorTest(false);
      renderer.setRenderTarget(sceneTarget);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      // Pass 3: Restore scissor/viewport and run fullscreen volumetric raymarch composite
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(viewProj).invert();
      postMat.uniforms.uSceneColor.value = sceneTarget.texture;
      postMat.uniforms.uSceneDepth.value = sceneTarget.depthTexture;
      postMat.uniforms.uInvViewProj.value.copy(invViewProj);
      postMat.uniforms.uCameraPos.value.copy(camera.position);

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(postScene, postCamera);
    },
    getStats: (): RuntimeStats => {
      const smBw = estimateShadowMapBandwidthMb(currentShadowSize, 4);
      const sceneBw = Number(((sceneTargetW * sceneTargetH * 12 * 2) / (1024 * 1024)).toFixed(2));
      return {
        passes: 3,
        drawCalls: depthClones.length + valley.meshes.length + 2,
        triangles: countGeometryTriangles(depthScene) + countGeometryTriangles(mainScene) + 2,
        activeRtCount: 2,
        estimatedRtBandwidthMb: Number((smBw + sceneBw).toFixed(2)),
        shadowMapRes: currentShadowSize,
        note: `每全屏像素步进 ${activeSteps} 次；关闭“IGN 抖动”并切低档可直观观察切片条带`,
      };
    },
    dispose: () => {
      shadowTarget.dispose();
      sceneTarget?.dispose();
      valley.dispose();
      sky.dispose();
      postGeo.dispose();
      postMat.dispose();
      for (const c of depthClones) c.material.dispose();
    },
  };
}
