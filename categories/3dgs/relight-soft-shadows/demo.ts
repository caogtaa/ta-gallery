import * as THREE from 'three';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { stats } from '@shared/harness/lab-controls';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import {
  decodeSuperSplatCompressedPly,
  SplatDepthSorter,
  type DecodedGaussianCloud,
} from './core/compressed-ply';
import guitarSplatUrl from './assets/guitar.compressed.ply?url';
import shadowVertSrc from './core/splat-shadow.vert.glsl?raw';
import shadowFragSrc from './core/splat-shadow.frag.glsl?raw';
import ewaVertSrc from './core/splat-ewa.vert.glsl?raw';
import ewaFragSrc from './core/splat-ewa.frag.glsl?raw';
import floorVertSrc from './core/floor.vert.glsl?raw';
import floorFragSrc from './core/floor.frag.glsl?raw';

const ID = '3dgs/relight-soft-shadows';

export function createRelightSoftShadowsRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    shadowMode: '0',
    lightingMood: '0',
    splatScale: 1.0,
    shadowRadius: 4.5,
    shadowCutoff: 0.28,
    sunIntensity: 3.3,
    relightBlend: 0.94,
    roughness: 0.30,
    lanternIntensity: 1.65,
    envIntensity: 0.64,
    orbitLantern: true,
  };

  let disposed = false;
  let cloud: DecodedGaussianCloud | null = null;
  let sorter: SplatDepthSorter | null = null;
  let splatCount = 0;

  let texPosOp: THREE.DataTexture | null = null;
  let texCovA: THREE.DataTexture | null = null;
  let texCovB: THREE.DataTexture | null = null;
  let texColorNormZ: THREE.DataTexture | null = null;
  let orderAttr: THREE.InstancedBufferAttribute | null = null;

  const baseQuad = new THREE.PlaneGeometry(1, 1);
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.index = baseQuad.index;
  instGeo.attributes.position = baseQuad.attributes.position;
  instGeo.attributes.uv = baseQuad.attributes.uv;
  instGeo.instanceCount = 0;

  const lightDir = new THREE.Vector3(0.55, 0.70, 0.45).normalize();
  const lightCam = new THREE.OrthographicCamera(-3.8, 3.8, 3.8, -3.8, 0.5, 20.0);
  const lightViewProj = new THREE.Matrix4();
  const shadowCenter = new THREE.Vector3(0, 1.75, 0);

  const camPos = new THREE.Vector3();
  const camForward = new THREE.Vector3();
  const lastSortDir = new THREE.Vector3(0, 0, 0);
  const invProj = new THREE.Matrix4();
  const invView = new THREE.Matrix4();

  // Interactive LMB floating point lantern (Agent.md surfacePointer compliant)
  const lanternPos = new THREE.Vector3(-1.15, 2.05, 1.15);
  let manualLantern = false;

  // Pass 1: Orthographic Splat Shadow Map
  const shadowMat = createRawGLSL3Material({
    vertexShader: shadowVertSrc,
    fragmentShader: shadowFragSrc,
    colorWrite: false,
    depthTest: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTexPosOp: { value: null },
      uTexCovA: { value: null },
      uTexCovB: { value: null },
      uTexWidth: { value: 512 },
      uLightView: { value: lightCam.matrixWorldInverse },
      uLightProj: { value: lightCam.projectionMatrix },
      uShadowMapSize: { value: 1024 },
      uSplatScale: { value: 1.0 },
      uShadowCutoff: { value: 0.28 },
    },
  });

  // Pass 2: Back-to-Front Depth-Sorted True EWA 3D Gaussian Splatting + PBR Relighting + Soft Shadows
  const ewaMat = createRawGLSL3Material({
    vertexShader: ewaVertSrc,
    fragmentShader: ewaFragSrc,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uTexPosOp: { value: null },
      uTexCovA: { value: null },
      uTexCovB: { value: null },
      uTexColorNormZ: { value: null },
      uTexWidth: { value: 512 },
      uViewport: { value: new THREE.Vector2(800, 600) },
      uCamPos: { value: camPos },
      uSplatScale: { value: 1.0 },
      uShrinkView: { value: 0.0 },
      uShadowMap: { value: null },
      uLightViewProj: { value: lightViewProj },
      uLightDir: { value: lightDir },
      uShadowMapSize: { value: 1024 },
      uShadowRadius: { value: 4.5 },
      uShadowBias: { value: 0.0028 },
      uSunIntensity: { value: 2.8 },
      uEnvIntensity: { value: 0.78 },
      uRoughness: { value: 0.34 },
      uRelightBlend: { value: 0.92 },
      uShadowMode: { value: 0 },
      uViewMode: { value: 0 },
      uLightingMood: { value: 0 },
      uLanternPos: { value: lanternPos },
      uLanternIntensity: { value: 1.45 },
    },
  });
  ewaMat.forceSinglePass = true;

  const splatMesh = new THREE.Mesh(instGeo, ewaMat);
  splatMesh.frustumCulled = false;
  const splatScene = new THREE.Scene();
  splatScene.add(splatMesh);

  // Studio Cyclorama Backdrop + Shadow-Receiving Floor
  const floorMat = createRawGLSL3Material({
    vertexShader: floorVertSrc,
    fragmentShader: floorFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uShadowMap: { value: null },
      uInvProj: { value: invProj },
      uInvView: { value: invView },
      uLightViewProj: { value: lightViewProj },
      uCamPos: { value: camPos },
      uLightDir: { value: lightDir },
      uViewport: { value: new THREE.Vector2(800, 600) },
      uShadowMapSize: { value: 1024 },
      uShadowRadius: { value: 4.5 },
      uShadowBias: { value: 0.0022 },
      uSunIntensity: { value: 2.8 },
      uEnvIntensity: { value: 0.78 },
      uShadowMode: { value: 0 },
      uViewMode: { value: 0 },
      uLightingMood: { value: 0 },
      uLanternPos: { value: lanternPos },
      uLanternIntensity: { value: 1.45 },
    },
  });
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const floorScene = new THREE.Scene();
  floorScene.add(new THREE.Mesh(quadGeo, floorMat));
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  // Ready promise so headless thumbnail capture waits until real SuperSplat asset is decoded & rendered
  let resolveReady!: (ok: boolean) => void;
  const readyForCapture = new Promise<boolean>((done) => {
    resolveReady = done;
  });
  let readySettled = false;
  let renderedAfterLoad = 0;

  const makeFloatDataTex = (data: Float32Array, w: number, h: number) => {
    const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  };

  // Async fetch & decode bundled PlayCanvas / SuperSplat guitar.compressed.ply (1.41 MiB, 90,854 real Gaussians)
  fetch(guitarSplatUrl)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status} loading guitar.compressed.ply`);
      return res.arrayBuffer();
    })
    .then((buf) => {
      if (disposed) return;
      cloud = decodeSuperSplatCompressedPly(buf, { targetHeight: 3.55, yawDeg: -72 });
      splatCount = cloud.count;
      sorter = new SplatDepthSorter(splatCount);

      texPosOp = makeFloatDataTex(cloud.posOpData, cloud.texWidth, cloud.texHeight);
      texCovA = makeFloatDataTex(cloud.covAData, cloud.texWidth, cloud.texHeight);
      texCovB = makeFloatDataTex(cloud.covBData, cloud.texWidth, cloud.texHeight);
      texColorNormZ = makeFloatDataTex(cloud.colorNormZData, cloud.texWidth, cloud.texHeight);

      orderAttr = new THREE.InstancedBufferAttribute(sorter.order, 1);
      orderAttr.setUsage(THREE.DynamicDrawUsage);
      instGeo.setAttribute('aSplatIdx', orderAttr);
      instGeo.instanceCount = splatCount;

      shadowMat.uniforms.uTexPosOp.value = texPosOp;
      shadowMat.uniforms.uTexCovA.value = texCovA;
      shadowMat.uniforms.uTexCovB.value = texCovB;
      shadowMat.uniforms.uTexWidth.value = cloud.texWidth;

      ewaMat.uniforms.uTexPosOp.value = texPosOp;
      ewaMat.uniforms.uTexCovA.value = texCovA;
      ewaMat.uniforms.uTexCovB.value = texCovB;
      ewaMat.uniforms.uTexColorNormZ.value = texColorNormZ;
      ewaMat.uniforms.uTexWidth.value = cloud.texWidth;

      shadowCenter.set(0, cloud.boundsCenter.y, 0);
      lastSortDir.set(0, 0, 0); // force initial depth sort on next frame
    })
    .catch((err) => {
      console.error(`[${ID}] Failed to load SuperSplat compressed PLY:`, err);
      if (!readySettled) {
        readySettled = true;
        resolveReady(false);
      }
    });

  let shadowRT: THREE.WebGLRenderTarget | null = null;
  let shadowSize = 0;
  let lastShadowLightKey = '';

  // LMB interaction via shared surfacePointer (Agent.md compliant):
  // Clicking/dragging moves the dynamic glowing point lantern in a vertical plane passing through the guitar!
  const interactPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.85);
  const hitPt = new THREE.Vector3();
  const pointer = surfacePointer(
    () => true,
    (ray) => {
      // Orient interaction plane facing the camera ~0.85m in front of the guitar center
      const n = camForward.clone().negate();
      n.y = 0;
      if (n.lengthSq() < 1e-4) n.set(0, 0, 1);
      n.normalize();
      interactPlane.setFromNormalAndCoplanarPoint(n, n.clone().multiplyScalar(0.95));
      if (!ray.ray.intersectPlane(interactPlane, hitPt)) return false;
      if (hitPt.y < 0.15 || hitPt.y > 4.6 || Math.hypot(hitPt.x, hitPt.z) > 4.2) return false;
      manualLantern = true;
      lanternPos.copy(hitPt);
      return true;
    },
  );

  return {
    id: ID,
    readyForCapture,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: '诊断与对比视图 / View',
          type: 'select',
          options: [
            { label: '完整动态重光照与软阴影 / Full Relit PBR', value: '0' },
            { label: '分屏：动态重光照 vs 原始 SuperSplat / Relit vs Raw', value: '1' },
            { label: '高斯协方差最短主轴法线 / Shortest-Axis Normals', value: '2' },
            { label: '高斯软阴影透射因子 / Soft Splat Shadows', value: '3' },
            { label: '原始 SuperSplat 静态捕获 / Raw SuperSplat', value: '4' },
            { label: '收缩高斯椭球核检视 / Shrunk 3D Ellipsoids', value: '5' },
          ],
          defaultValue: '0',
        },
        {
          key: 'shadowMode',
          label: '高斯软阴影算法 / Shadow Filter',
          type: 'select',
          options: [
            { label: '接触硬化 PCSS 软影 / Contact-Hardening PCSS', value: '0' },
            { label: '16-Tap 旋转 Vogel-Disk PCF / Soft PCF', value: '1' },
            { label: '硬边 1-Tap 基准 / Hard 1-Tap Baseline', value: '2' },
          ],
          defaultValue: '0',
        },
        {
          key: 'lightingMood',
          label: '影棚打光氛围 / Lighting Mood',
          type: 'select',
          options: [
            { label: '暖阳影棚 / Warm Studio', value: '0' },
            { label: '暗房聚光灯 / Dramatic Spotlight', value: '1' },
            { label: '暮色冷暖画廊 / Twilight Gallery', value: '2' },
          ],
          defaultValue: '0',
        },
        { key: 'splatScale', label: '高斯椭球半径缩放 / Splat Scale', type: 'number', min: 0.3, max: 1.6, step: 0.05, defaultValue: 1.0 },
        { key: 'relightBlend', label: '重光照融合权重 / Relight Mix', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.94 },
        { key: 'roughness', label: '表面粗糙度 / Surface Roughness', type: 'number', min: 0.12, max: 0.9, step: 0.02, defaultValue: 0.30 },
        { key: 'shadowRadius', label: '软阴影半影宽度 / Shadow Penumbra', type: 'number', min: 1.0, max: 10.0, step: 0.25, defaultValue: 4.5 },
        { key: 'shadowCutoff', label: '阴影核截断阈值 / Shadow Cutoff', type: 'number', min: 0.08, max: 0.65, step: 0.02, defaultValue: 0.28 },
        { key: 'sunIntensity', label: '主光强度 / Sun Intensity', type: 'number', min: 0.0, max: 5.0, step: 0.1, defaultValue: 3.3 },
        { key: 'lanternIntensity', label: '动态点光强度 / Point Lantern', type: 'number', min: 0.0, max: 3.5, step: 0.05, defaultValue: 1.65 },
        { key: 'envIntensity', label: '环境补光 / Studio Fill', type: 'number', min: 0.1, max: 1.6, step: 0.05, defaultValue: 0.64 },
        { key: 'orbitLantern', label: '点光源环绕漫游 / Orbit Lantern', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
      if (key === 'orbitLantern' && Boolean(value)) {
        manualLantern = false;
      }
      if (key === 'splatScale' || key === 'shadowCutoff' || key === 'view') {
        lastShadowLightKey = '';
      }
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      if (lightDir.y < 0.16) {
        lightDir.y = 0.16;
        lightDir.normalize();
      }

      if (constraints.animate && params.orbitLantern && !manualLantern) {
        const ang = elapsedSeconds * 0.62 + 2.15;
        lanternPos.set(
          Math.cos(ang) * 1.45,
          1.85 + Math.sin(elapsedSeconds * 1.15) * 0.55,
          Math.sin(ang) * 1.35,
        );
      }

      const scale = Number(params.splatScale ?? 1.0);
      const viewMode = Number(params.view ?? 0);
      const shrinkFlag = viewMode === 5 ? 1.0 : 0.0;

      shadowMat.uniforms.uSplatScale.value = scale * (viewMode === 5 ? 0.45 : 1.0);
      shadowMat.uniforms.uShadowCutoff.value = Number(params.shadowCutoff ?? 0.28);

      ewaMat.uniforms.uSplatScale.value = scale;
      ewaMat.uniforms.uShrinkView.value = shrinkFlag;
      ewaMat.uniforms.uShadowRadius.value = Number(params.shadowRadius ?? 4.5);
      ewaMat.uniforms.uSunIntensity.value = Number(params.sunIntensity ?? 2.8);
      ewaMat.uniforms.uEnvIntensity.value = Number(params.envIntensity ?? 0.78);
      ewaMat.uniforms.uRoughness.value = Number(params.roughness ?? 0.34);
      ewaMat.uniforms.uRelightBlend.value = Number(params.relightBlend ?? 0.92);
      ewaMat.uniforms.uLanternIntensity.value = Number(params.lanternIntensity ?? 1.45);
      ewaMat.uniforms.uShadowMode.value = Number(params.shadowMode ?? 0);
      ewaMat.uniforms.uViewMode.value = viewMode;
      ewaMat.uniforms.uLightingMood.value = Number(params.lightingMood ?? 0);

      floorMat.uniforms.uShadowRadius.value = Number(params.shadowRadius ?? 4.5);
      floorMat.uniforms.uSunIntensity.value = Number(params.sunIntensity ?? 2.8);
      floorMat.uniforms.uEnvIntensity.value = Number(params.envIntensity ?? 0.78);
      floorMat.uniforms.uLanternIntensity.value = Number(params.lanternIntensity ?? 1.45);
      floorMat.uniforms.uShadowMode.value = Number(params.shadowMode ?? 0);
      floorMat.uniforms.uViewMode.value = viewMode;
      floorMat.uniforms.uLightingMood.value = Number(params.lightingMood ?? 0);
    },

    prepareFrame() {},

    renderViewport(
      renderer: THREE.WebGLRenderer,
      camera: THREE.PerspectiveCamera,
      vp: ViewportRect,
      constraints: GlobalConstraints,
    ) {
      pointer.bind(renderer.domElement, camera, vp);
      const dpr = Math.min(renderer.getPixelRatio(), 2);
      const w = Math.max(4, Math.round(vp.width * dpr));
      const h = Math.max(4, Math.round(vp.height * dpr));
      const targetShadowSize = constraints.shadowMapSize || 1024;

      if (!shadowRT || shadowSize !== targetShadowSize) {
        shadowRT?.dispose();
        shadowSize = targetShadowSize;
        const sDepth = new THREE.DepthTexture(shadowSize, shadowSize, THREE.UnsignedIntType);
        sDepth.minFilter = THREE.NearestFilter;
        sDepth.magFilter = THREE.NearestFilter;
        shadowRT = new THREE.WebGLRenderTarget(shadowSize, shadowSize, {
          minFilter: THREE.NearestFilter,
          magFilter: THREE.NearestFilter,
          depthBuffer: true,
          stencilBuffer: false,
          depthTexture: sDepth,
        });
        ewaMat.uniforms.uShadowMap.value = shadowRT.depthTexture;
        floorMat.uniforms.uShadowMap.value = shadowRT.depthTexture;
        lastShadowLightKey = '';
      }

      camera.updateMatrixWorld();
      camPos.copy(camera.position);
      camera.getWorldDirection(camForward);
      invProj.copy(camera.projectionMatrixInverse);
      invView.copy(camera.matrixWorld);

      // Update sun shadow camera
      lightCam.position.copy(shadowCenter).addScaledVector(lightDir, 8.5);
      lightCam.lookAt(shadowCenter);
      lightCam.updateMatrixWorld();
      lightCam.updateProjectionMatrix();
      lightViewProj.multiplyMatrices(lightCam.projectionMatrix, lightCam.matrixWorldInverse);

      const prevTarget = renderer.getRenderTarget();
      const prevScissor = renderer.getScissorTest();
      const prevClearColor = renderer.getClearColor(new THREE.Color());
      const prevClearAlpha = renderer.getClearAlpha();

      // Pass 1: Re-bake Splat Shadow Map whenever sun direction, shadow size, or splat scale changes!
      const shadowKey = `${lightDir.x.toFixed(3)},${lightDir.y.toFixed(3)},${lightDir.z.toFixed(3)},${shadowSize},${shadowMat.uniforms.uSplatScale.value.toFixed(3)},${shadowMat.uniforms.uShadowCutoff.value.toFixed(3)}`;
      if (cloud && shadowKey !== lastShadowLightKey) {
        lastShadowLightKey = shadowKey;
        shadowMat.uniforms.uShadowMapSize.value = shadowSize;
        splatMesh.material = shadowMat;
        renderer.setScissorTest(false);
        renderer.setRenderTarget(shadowRT);
        renderer.setViewport(0, 0, shadowSize, shadowSize);
        renderer.clear(false, true, false);
        renderer.render(splatScene, lightCam);
        renderer.setRenderTarget(prevTarget);
        renderer.setScissorTest(prevScissor);
        renderer.setClearColor(prevClearColor, prevClearAlpha);
      }

      // Re-sort 90,854 real trained 3D Gaussians back-to-front ONLY when camera direction rotates (> ~0.8°)
      if (cloud && sorter && orderAttr) {
        if (lastSortDir.lengthSq() < 0.5 || lastSortDir.dot(camForward) < 0.99985) {
          sorter.sortBackToFront(cloud.positions, camForward.x, camForward.y, camForward.z);
          orderAttr.needsUpdate = true;
          lastSortDir.copy(camForward);
        }
      }

      // Pass 2: Render Shadow-Receiving Studio Floor + Back-to-Front Sorted 90,854 Relit 3D Gaussians
      floorMat.uniforms.uViewport.value.set(w, h);
      floorMat.uniforms.uShadowMapSize.value = shadowSize;
      ewaMat.uniforms.uViewport.value.set(w, h);
      ewaMat.uniforms.uShadowMapSize.value = shadowSize;

      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.render(floorScene, orthoCam);

      if (cloud) {
        splatMesh.material = ewaMat;
        renderer.render(splatScene, camera);
        renderedAfterLoad++;
        if (!readySettled && renderedAfterLoad >= 4) {
          readySettled = true;
          resolveReady(true);
        }
      }
    },

    getStats(): RuntimeStats {
      const texMb = cloud ? (cloud.texWidth * cloud.texHeight * 16 * 4) / 1048576 : 0;
      const shadowMb = shadowSize ? (shadowSize * shadowSize * 4) / 1048576 : 0;
      return {
        ...stats(2, 3, splatCount * 2 + 2, 5, texMb + shadowMb),
        note: `SuperSplat 真实训练 3DGS（90,854 高斯 · 1.41 MiB）· EWA 协方差投影 + 背前平滑 Alpha + 软阴影重光照 · 左键拖动移动点光源`,
      };
    },

    dispose() {
      disposed = true;
      if (!readySettled) {
        readySettled = true;
        resolveReady(false);
      }
      pointer.dispose();
      shadowRT?.dispose();
      texPosOp?.dispose();
      texCovA?.dispose();
      texCovB?.dispose();
      texColorNormZ?.dispose();
      baseQuad.dispose();
      instGeo.dispose();
      quadGeo.dispose();
      shadowMat.dispose();
      ewaMat.dispose();
      floorMat.dispose();
    },
  };
}
