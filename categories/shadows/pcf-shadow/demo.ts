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
import receiveVertRaw from './core/pcf-receive.vert.glsl?raw';
import receiveFragRaw from './core/pcf-receive.frag.glsl?raw';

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

function tierToSamples(tier: GlobalConstraints['qualityTier'], override: string): number {
  if (override === '4') return 4;
  if (override === '9') return 9;
  if (override === '16') return 16;
  if (tier === 'low') return 4;
  if (tier === 'high') return 16;
  return 9;
}

export function createPcfShadowRuntime(): TechniqueRuntime {
  const mainScene = new THREE.Scene();
  const depthScene = new THREE.Scene();

  const lightDir = new THREE.Vector3(0.5, 0.7, 0.5).normalize();
  const frustum = createOrthoShadowFrustum(9.5, 1.0, 34.0);
  let currentShadowSize = 1024;
  let shadowTarget = createShadowTarget(currentShadowSize);

  const params: Record<string, number | boolean | string> = {
    sampleCount: 'auto',
    filterRadius: 2.2,
    normalBias: 1.35,
    depthBias: 0.0018,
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
        uNormalBias: { value: 1.35 },
        uDepthBias: { value: 0.0018 },
        uFilterRadius: { value: 2.2 },
        uSampleCount: { value: 9 },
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

  // Depth pass clones sharing exact caster geometry & transforms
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

  let activeTaps = 9;

  const controls: TechniqueControlDef[] = [
    {
      key: 'sampleCount',
      label: 'PCF 采样核 (Taps)',
      type: 'select',
      options: [
        { label: '跟随全局档位 (4/9/16)', value: 'auto' },
        { label: '4-tap (低端移动)', value: '4' },
        { label: '9-tap (主流移动)', value: '9' },
        { label: '16-tap (高配柔边)', value: '16' },
      ],
      defaultValue: 'auto',
    },
    { key: 'filterRadius', label: '滤波半径 (Texels)', type: 'number', min: 0.0, max: 6.0, step: 0.2, defaultValue: 2.2 },
    { key: 'normalBias', label: '法线偏移 Bias', type: 'number', min: 0.0, max: 4.0, step: 0.1, defaultValue: 1.35 },
    { key: 'depthBias', label: '深度偏移 Bias', type: 'number', min: 0.0, max: 0.015, step: 0.0005, defaultValue: 0.0018 },
    { key: 'shadowStrength', label: '阴影遮蔽强度', type: 'number', min: 0.3, max: 1.0, step: 0.05, defaultValue: 0.92 },
  ];

  return {
    id: 'shadows/pcf-shadow',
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

      activeTaps = tierToSamples(constraints.qualityTier, String(params.sampleCount));
      const filterRadius = Number(params.filterRadius);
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
        m.uniforms.uFrustumDepthSpan.value = frustum.far - frustum.near;
        m.uniforms.uNormalBias.value = normalBias;
        m.uniforms.uDepthBias.value = depthBias;
        m.uniforms.uFilterRadius.value = filterRadius;
        m.uniforms.uSampleCount.value = activeTaps;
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
      note: `当前 ${activeTaps}-tap Vogel Disk；把 Bias 拖到 0 可复现 Shadow Acne，拉高可复现 Peter Panning`,
    }),
    dispose: () => {
      shadowTarget.dispose();
      gym.dispose();
      for (const c of depthClones) c.material.dispose();
    },
  };
}
