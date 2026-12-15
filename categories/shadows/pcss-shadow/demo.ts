import * as THREE from 'three';
import { createShadowGym, GYM_LIGHTING } from '@shared/scenes/shadow-gym';
import {
  computeLightDirection,
  countGeometryTriangles,
  createOrthoShadowFrustum,
  estimateShadowMapBandwidthMb,
  stripGlslVersion,
  updateOrthoShadowFrustum,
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
import receiveVertRaw from './core/pcss-receive.vert.glsl?raw';
import receiveFragRaw from './core/pcss-receive.frag.glsl?raw';

/**
 * Largest receiver -> blocker distance along the light ray in the shadow-gym scene
 * (tallest caster is the 3.8-unit obelisk: 3.8 / sin(44 deg) ~= 5.5). Drives the
 * Blocker Search radius and the maximum penumbra the shader is allowed to resolve.
 */
const MAX_BLOCKER_DISTANCE = 6.0;

function createShadowTarget(size: number): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(size, size);
  depthTexture.format = THREE.DepthFormat;
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;
  depthTexture.wrapS = THREE.ClampToEdgeWrapping;
  depthTexture.wrapT = THREE.ClampToEdgeWrapping;

  return new THREE.WebGLRenderTarget(size, size, {
    depthTexture,
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
}

function resolveTapCounts(tier: GlobalConstraints['qualityTier'], preset: string): { blocker: number; pcf: number } {
  if (preset === 'low') return { blocker: 8, pcf: 12 };
  if (preset === 'medium') return { blocker: 16, pcf: 24 };
  if (preset === 'high') return { blocker: 24, pcf: 32 };
  if (tier === 'low') return { blocker: 8, pcf: 12 };
  if (tier === 'high') return { blocker: 24, pcf: 32 };
  return { blocker: 16, pcf: 24 };
}

export function createPcssShadowRuntime(): TechniqueRuntime {
  const mainScene = new THREE.Scene();
  const depthScene = new THREE.Scene();

  const lightDir = new THREE.Vector3(0.5, 0.7, 0.5).normalize();
  const frustum = createOrthoShadowFrustum(9.5, 1.0, 34.0);
  let currentShadowSize = 1024;
  let shadowTarget = createShadowTarget(currentShadowSize);

  const params: Record<string, number | boolean | string> = {
    samplePreset: 'auto',
    lightSize: 0.2,
    normalBias: 1.5,
    depthBias: 0.0022,
    shadowStrength: 0.92,
  };

  const receiveVert = stripGlslVersion(receiveVertRaw);
  const receiveFrag = stripGlslVersion(receiveFragRaw);
  const depthVert = stripGlslVersion(depthVertRaw);
  const depthFrag = stripGlslVersion(depthFragRaw);

  const receiveMaterials: THREE.RawShaderMaterial[] = [];

  const gym = createShadowGym(({ color, isGround }) => {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: receiveVert,
      fragmentShader: receiveFrag,
      uniforms: {
        uShadowMap: { value: shadowTarget.depthTexture },
        uLightViewProj: { value: frustum.viewProjMatrix.clone() },
        uLightDir: { value: lightDir.clone() },
        uShadowTexelSize: { value: 1.0 / currentShadowSize },
        uFrustumWorldSize: { value: frustum.worldFrustumSize },
        uFrustumDepthSpan: { value: frustum.far - frustum.near },
        uLightSize: { value: 0.2 },
        uMaxBlockerDistance: { value: MAX_BLOCKER_DISTANCE },
        uNormalBias: { value: 1.5 },
        uDepthBias: { value: 0.0022 },
        uBlockerSamples: { value: 16 },
        uPcfSamples: { value: 24 },
        uShadowStrength: { value: 0.92 },
        uAlbedo: { value: color.clone() },
        uIsGround: { value: isGround ? 1.0 : 0.0 },
        uSunColor: { value: GYM_LIGHTING.sunColor.clone() },
        uSkyColor: { value: GYM_LIGHTING.skyColor.clone() },
        uGroundBounce: { value: GYM_LIGHTING.groundBounceColor.clone() },
      },
    });
    receiveMaterials.push(mat);
    return mat;
  });
  mainScene.add(gym.root);

  const depthClones: Array<{ mesh: THREE.Mesh; material: THREE.RawShaderMaterial; source: THREE.Mesh }> = [];
  for (const caster of gym.casters) {
    const dMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: depthVert,
      fragmentShader: depthFrag,
      depthWrite: true,
      depthTest: true,
      // Shadow pass is depth-only: no color bandwidth is spent on the RGBA8 attachment.
      colorWrite: false,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: 1.5,
      polygonOffsetUnits: 2.0,
      uniforms: {
        uModel: { value: new THREE.Matrix4() },
        uLightViewProj: { value: frustum.viewProjMatrix.clone() },
      },
    });
    const dMesh = new THREE.Mesh(caster.mesh.geometry, dMat);
    dMesh.frustumCulled = false;
    depthScene.add(dMesh);
    depthClones.push({ mesh: dMesh, material: dMat, source: caster.mesh });
  }

  let activeTaps = { blocker: 16, pcf: 24 };

  const controls: TechniqueControlDef[] = [
    {
      key: 'samplePreset',
      label: 'Blocker + PCF 采样档',
      type: 'select',
      options: [
        { label: '跟随全局档位', value: 'auto' },
        { label: '低 (8 + 12 = 20 taps)', value: 'low' },
        { label: '中 (16 + 24 = 40 taps)', value: 'medium' },
        { label: '高 (24 + 32 = 56 taps)', value: 'high' },
      ],
      defaultValue: 'auto',
    },
    { key: 'lightSize', label: '面光源尺寸 (半影强度)', type: 'number', min: 0.04, max: 0.4, step: 0.02, defaultValue: 0.2 },
    { key: 'normalBias', label: '法线偏移 Bias', type: 'number', min: 0.0, max: 4.0, step: 0.1, defaultValue: 1.5 },
    { key: 'depthBias', label: '深度偏移 Bias', type: 'number', min: 0.0, max: 0.015, step: 0.0005, defaultValue: 0.0022 },
    { key: 'shadowStrength', label: '阴影遮蔽强度', type: 'number', min: 0.3, max: 1.0, step: 0.05, defaultValue: 0.92 },
  ];

  return {
    id: 'shadows/pcss-shadow',
    auxiliary: gym.casters.map(c=>c.mesh),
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
      gym.updateAnimation(elapsed, constraints.animate);
      updateOrthoShadowFrustum(frustum, lightDir, currentShadowSize);

      activeTaps = resolveTapCounts(constraints.qualityTier, String(params.samplePreset));
      const lightSize = Number(params.lightSize);
      const normalBias = Number(params.normalBias);
      const depthBias = Number(params.depthBias);
      const shadowStrength = Number(params.shadowStrength);

      for (const c of depthClones) {
        c.material.uniforms.uModel.value.copy(c.source.matrixWorld);
        c.material.uniforms.uLightViewProj.value.copy(frustum.viewProjMatrix);
      }

      for (const m of receiveMaterials) {
        m.uniforms.uShadowMap.value = shadowTarget.depthTexture;
        m.uniforms.uLightViewProj.value.copy(frustum.viewProjMatrix);
        m.uniforms.uLightDir.value.copy(lightDir);
        m.uniforms.uShadowTexelSize.value = 1.0 / currentShadowSize;
        m.uniforms.uLightSize.value = lightSize;
        m.uniforms.uMaxBlockerDistance.value = MAX_BLOCKER_DISTANCE;
        m.uniforms.uNormalBias.value = normalBias;
        m.uniforms.uDepthBias.value = depthBias;
        m.uniforms.uBlockerSamples.value = activeTaps.blocker;
        m.uniforms.uPcfSamples.value = activeTaps.pcf;
        m.uniforms.uShadowStrength.value = shadowStrength;
        m.wireframe = constraints.showWireframe;
      }
    },
    prepareFrame: (renderer) => {
      renderer.setRenderTarget(shadowTarget);
      // NOTE: do NOT call renderer.setViewport() here. setRenderTarget() already applies
      // shadowTarget.viewport; setViewport() is the *canvas* viewport API, multiplies by
      // pixelRatio and would immediately resize the depth pass viewport (breaking every
      // HiDPI display).
      renderer.clear(true, true, false);
      renderer.render(depthScene, frustum.camera);
      renderer.setRenderTarget(null);
    },
    renderViewport: (renderer, camera, _viewport: ViewportRect, _constraints: GlobalConstraints) => {
      renderer.render(mainScene, camera);
    },
    getStats: (): RuntimeStats => ({
      passes: 2,
      drawCalls: depthClones.length + gym.surfaces.length,
      triangles: countGeometryTriangles(depthScene) + countGeometryTriangles(mainScene),
      activeRtCount: 1,
      estimatedRtBandwidthMb: estimateShadowMapBandwidthMb(currentShadowSize, 4),
      shadowMapRes: currentShadowSize,
      note: `最差路径 ${activeTaps.blocker + activeTaps.pcf} taps/px；观察高柱根部接触硬化与悬浮球上下摆动时的半影变化`,
    }),
    dispose: () => {
      shadowTarget.dispose();
      gym.dispose();
      for (const c of depthClones) c.material.dispose();
    },
  };
}
