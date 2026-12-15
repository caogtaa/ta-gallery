import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  applyObliqueNearPlaneClip,
  createUnderwaterPrepassTarget,
  createWaterCoveScene,
  WATER_BASIN_SIZE,
} from '@shared/scenes/water-cove';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import vertSrc from './core/gerstner-ocean.vert.glsl?raw';
import fragSrc from './core/gerstner-ocean.frag.glsl?raw';

export function createGerstnerPlanarOceanRuntime(): TechniqueRuntime {
  const rig = createWaterCoveScene();

  const params: Record<string, number | boolean | string> = {
    enablePlanarRefl: true,
    steepness: 0.82,
    waveScale: 1.0,
    reflDistort: 0.78,
    sssStrength: 1.15,
  };

  let reflectRT = new THREE.WebGLRenderTarget(512, 512, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
  });
  let depthRT = createUnderwaterPrepassTarget(512, 512);
  let rtWidth = 512;
  let rtHeight = 512;

  const reflectCam = new THREE.PerspectiveCamera(45, 16 / 9, 0.25, 220);
  const reflectViewProj = new THREE.Matrix4();
  const camFwd = new THREE.Vector3();
  const reflTarget = new THREE.Vector3();
  const worldWaterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.02);

  // Higher subdivision (112x112) so 6-wave Gerstner crests form crisp pinched silhouettes
  const waterGeo = new THREE.PlaneGeometry(WATER_BASIN_SIZE, WATER_BASIN_SIZE, 112, 112);
  waterGeo.rotateX(-Math.PI * 0.5);

  const waterMat = createRawGLSL3Material({
    vertexShader: vertSrc,
    fragmentShader: fragSrc,
    transparent: false,
    depthWrite: true,
    depthTest: true,
    uniforms: {
      uReflectTex: { value: reflectRT.texture },
      uSceneDepth: { value: depthRT.depthTexture },
      uNormalMap: { value: rig.waveNormalTex },
      uFoamMap: { value: rig.foamCausticsTex },
      uReflectViewProj: { value: reflectViewProj },
      uViewportRect: { value: new THREE.Vector4(0, 0, 512, 512) },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(-0.45, 0.47, -0.76).normalize() },
      uNear: { value: 0.25 },
      uFar: { value: 220.0 },
      uTime: { value: 0 },
      uSteepness: { value: 0.82 },
      uWaveScale: { value: 1.0 },
      uReflDistort: { value: 0.78 },
      uSssStrength: { value: 1.15 },
      uEnablePlanarRefl: { value: 1 },
    },
  });

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  rig.waterLayer.add(waterMesh);
  rig.wireframeTargets.push(waterMat);

  let currentQuality: GlobalConstraints['qualityTier'] = 'medium';

  const ensureTargets = (w: number, h: number) => {
    const scale = currentQuality === 'low' ? 0.35 : currentQuality === 'high' ? 0.65 : 0.5;
    const tw = Math.max(64, Math.floor(w * scale));
    const th = Math.max(64, Math.floor(h * scale));
    if (tw !== rtWidth || th !== rtHeight) {
      reflectRT.dispose();
      depthRT.dispose();
      reflectRT = new THREE.WebGLRenderTarget(tw, th, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
      });
      depthRT = createUnderwaterPrepassTarget(tw, th);
      rtWidth = tw;
      rtHeight = th;
      waterMat.uniforms.uReflectTex.value = reflectRT.texture;
      waterMat.uniforms.uSceneDepth.value = depthRT.depthTexture;
    }
  };

  return {
    id: 'water/gerstner-planar-ocean',
    auxiliary: [rig.opaqueGroup],
    inputScenes: [rig.opaqueScene],

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'enablePlanarRefl', label: '启用实时平面镜反射 (关闭对照天空)', type: 'boolean', defaultValue: true },
        { key: 'steepness', label: 'Gerstner 浪峰陡度 (≤1防打结)', type: 'number', min: 0.1, max: 1.0, step: 0.05, defaultValue: 0.82 },
        { key: 'waveScale', label: '海浪振幅倍率', type: 'number', min: 0.2, max: 1.6, step: 0.05, defaultValue: 1.0 },
        { key: 'reflDistort', label: '反射波纹扰动强度', type: 'number', min: 0.0, max: 1.8, step: 0.05, defaultValue: 0.78 },
        { key: 'sssStrength', label: '浪尖逆光 SSS 透光', type: 'number', min: 0.0, max: 2.2, step: 0.05, defaultValue: 1.15 },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      currentQuality = constraints.qualityTier;
      const sunDir = rig.syncFrame(elapsedSeconds, constraints);
      waterMat.uniforms.uSunDir.value.copy(sunDir);
      waterMat.uniforms.uTime.value = elapsedSeconds;
      waterMat.uniforms.uSteepness.value = Number(params.steepness);
      waterMat.uniforms.uWaveScale.value = Number(params.waveScale);
      waterMat.uniforms.uReflDistort.value = Number(params.reflDistort);
      waterMat.uniforms.uSssStrength.value = Number(params.sssStrength);
      waterMat.uniforms.uEnablePlanarRefl.value = params.enablePlanarRefl ? 1 : 0;
    },

    prepareFrame() {
      // Offscreen planar reflection & depth run inside renderViewport with exact viewport camera aspect.
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const dpr = renderer.getPixelRatio();
      const physW = Math.max(1, Math.floor(vp.width * dpr));
      const physH = Math.max(1, Math.floor(vp.height * dpr));
      ensureTargets(physW, physH);

      rig.waterLayer.visible = false;
      renderer.setScissorTest(false);

      // 1. Half-res Opaque Depth pass for shoreline foam & depth shading
      // Do NOT call renderer.setViewport after setRenderTarget — Three.js uses exact native RT dimensions!
      renderer.setRenderTarget(depthRT);
      renderer.clear(true, true, true);
      renderer.render(rig.opaqueScene, camera);

      // 2. Half-res Mirrored Planar Reflection with Lengyel Oblique Near-Plane Clipping (only when camera is above water)
      if (Boolean(params.enablePlanarRefl) && camera.position.y > 0.05) {
        camera.updateMatrixWorld();
        camera.getWorldDirection(camFwd);

        reflectCam.fov = camera.fov;
        reflectCam.aspect = camera.aspect;
        reflectCam.near = camera.near;
        reflectCam.far = camera.far;
        reflectCam.position.set(camera.position.x, -camera.position.y, camera.position.z);
        reflectCam.up.set(0, 1, 0);
        reflTarget.set(
          reflectCam.position.x + camFwd.x,
          reflectCam.position.y - camFwd.y,
          reflectCam.position.z + camFwd.z
        );
        reflectCam.lookAt(reflTarget);
        reflectCam.updateMatrixWorld();
        reflectCam.updateProjectionMatrix();

        // Save standard view-proj before oblique Z-row warp (X/Y rows remain identical, safe for UV proj!)
        reflectViewProj.multiplyMatrices(reflectCam.projectionMatrix, reflectCam.matrixWorldInverse);

        // Clip submerged geometry below Y=0 cleanly via Lengyel Oblique Near-Plane!
        applyObliqueNearPlaneClip(reflectCam, worldWaterPlane);

        renderer.setRenderTarget(reflectRT);
        renderer.clear(true, true, true);
        renderer.render(rig.opaqueScene, reflectCam);
      }

      // 3. Final scene render to default framebuffer with CompareEngine scissor
      renderer.setRenderTarget(null);
      renderer.setScissorTest(true);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.clear(true, true, true);

      waterMat.uniforms.uCameraPos.value.copy(camera.position);
      waterMat.uniforms.uNear.value = camera.near;
      waterMat.uniforms.uFar.value = camera.far;
      waterMat.uniforms.uViewportRect.value.set(vp.x * dpr, vp.y * dpr, vp.width * dpr, vp.height * dpr);

      rig.waterLayer.visible = true;
      renderer.render(rig.fullScene, camera);
    },

    getStats(): RuntimeStats {
      const reflEnabled = Boolean(params.enablePlanarRefl);
      const bwMb = ((rtWidth * rtHeight * (reflEnabled ? 10 : 4)) * 2) / (1024 * 1024);
      return {
        passes: reflEnabled ? 3 : 2,
        drawCalls: reflEnabled ? 55 : 37,
        triangles: reflEnabled ? 82000 : 60000,
        activeRtCount: reflEnabled ? 2 : 1,
        estimatedRtBandwidthMb: bwMb,
        shadowMapRes: null,
        note: reflEnabled
          ? `6波 Gerstner + 半分率斜裁剪平面反射 (${rtWidth}×${rtHeight})`
          : '6波 Gerstner（已关平面反射对照天空回退）',
      };
    },

    dispose() {
      reflectRT.dispose();
      depthRT.dispose();
      waterGeo.dispose();
      waterMat.dispose();
      rig.dispose();
    },
  };
}
