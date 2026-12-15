import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  createUnderwaterPrepassTarget,
  createWaterCoveScene,
  WATER_BASIN_SIZE,
} from '@shared/scenes/water-cove';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import vertSrc from './core/depth-water.vert.glsl?raw';
import fragSrc from './core/depth-water.frag.glsl?raw';

export function createDepthRefractionCausticsRuntime(): TechniqueRuntime {
  const rig = createWaterCoveScene();

  const params: Record<string, number | boolean | string> = {
    refractStrength: 0.72,
    absorptionScale: 1.0,
    causticsStrength: 0.95,
    foamDepth: 0.65,
    depthLeakGuard: true,
  };

  let prepassRT = createUnderwaterPrepassTarget(512, 512);
  let rtWidth = 512;
  let rtHeight = 512;

  const invViewProj = new THREE.Matrix4();
  const vpMatrix = new THREE.Matrix4();

  const waterGeo = new THREE.PlaneGeometry(WATER_BASIN_SIZE, WATER_BASIN_SIZE, 64, 64);
  waterGeo.rotateX(-Math.PI * 0.5);

  const waterMat = createRawGLSL3Material({
    vertexShader: vertSrc,
    fragmentShader: fragSrc,
    transparent: false,
    depthWrite: true,
    depthTest: true,
    uniforms: {
      uSceneColor: { value: prepassRT.texture },
      uSceneDepth: { value: prepassRT.depthTexture },
      uNormalMap: { value: rig.waveNormalTex },
      uFoamMap: { value: rig.foamCausticsTex },
      uViewMatrix: { value: new THREE.Matrix4() },
      uInvViewProj: { value: invViewProj },
      uViewportRect: { value: new THREE.Vector4(0, 0, 512, 512) },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(-0.45, 0.47, -0.76).normalize() },
      uNear: { value: 0.25 },
      uFar: { value: 220.0 },
      uTime: { value: 0 },
      uRefractStrength: { value: 0.72 },
      uAbsorptionScale: { value: 1.0 },
      uCausticsStrength: { value: 0.95 },
      uFoamDepth: { value: 0.65 },
      uDepthLeakGuard: { value: 1 },
    },
  });

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  rig.waterLayer.add(waterMesh);
  rig.wireframeTargets.push(waterMat);

  let currentQuality: GlobalConstraints['qualityTier'] = 'medium';

  const ensurePrepassSize = (w: number, h: number) => {
    const scale = currentQuality === 'low' ? 0.5 : currentQuality === 'high' ? 1.0 : 0.75;
    const tw = Math.max(64, Math.floor(w * scale));
    const th = Math.max(64, Math.floor(h * scale));
    if (tw !== rtWidth || th !== rtHeight) {
      prepassRT.dispose();
      prepassRT = createUnderwaterPrepassTarget(tw, th);
      rtWidth = tw;
      rtHeight = th;
      waterMat.uniforms.uSceneColor.value = prepassRT.texture;
      waterMat.uniforms.uSceneDepth.value = prepassRT.depthTexture;
    }
  };

  return {
    id: 'water/depth-refraction-caustics',
    auxiliary: [rig.opaqueGroup],
    inputScenes: [rig.opaqueScene],

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'depthLeakGuard', label: '防前景漏色校验 (Depth Guard)', type: 'boolean', defaultValue: true },
        { key: 'refractStrength', label: '折射扰动强度', type: 'number', min: 0.0, max: 1.8, step: 0.05, defaultValue: 0.72 },
        { key: 'absorptionScale', label: 'Beer-Lambert 吸收系数', type: 'number', min: 0.3, max: 2.2, step: 0.05, defaultValue: 1.0 },
        { key: 'causticsStrength', label: '水下投影焦散强度', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 0.95 },
        { key: 'foamDepth', label: '自动接触泡沫水深 (m)', type: 'number', min: 0.15, max: 1.4, step: 0.05, defaultValue: 0.65 },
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
      waterMat.uniforms.uRefractStrength.value = Number(params.refractStrength);
      waterMat.uniforms.uAbsorptionScale.value = Number(params.absorptionScale);
      waterMat.uniforms.uCausticsStrength.value = Number(params.causticsStrength);
      waterMat.uniforms.uFoamDepth.value = Number(params.foamDepth);
      waterMat.uniforms.uDepthLeakGuard.value = params.depthLeakGuard ? 1 : 0;
    },

    prepareFrame() {
      // Prepass runs inside renderViewport so aspect & camera match Single / Split / Side-by-Side accurately.
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const dpr = renderer.getPixelRatio();
      const physW = Math.max(1, Math.floor(vp.width * dpr));
      const physH = Math.max(1, Math.floor(vp.height * dpr));
      ensurePrepassSize(physW, physH);

      // 1. Capture Opaque Scene Color + Hardware Depth (with water hidden!)
      // Do NOT call renderer.setViewport after setRenderTarget — Three.js uses exact native RT dimensions!
      rig.waterLayer.visible = false;
      renderer.setScissorTest(false);
      renderer.setRenderTarget(prepassRT);
      renderer.clear(true, true, true);
      renderer.render(rig.opaqueScene, camera);

      // 2. Restore CompareEngine default framebuffer viewport + scissor and render full scene with water!
      renderer.setRenderTarget(null);
      renderer.setScissorTest(true);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.clear(true, true, true);

      camera.updateMatrixWorld();
      vpMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(vpMatrix).invert();

      waterMat.uniforms.uViewMatrix.value.copy(camera.matrixWorldInverse);
      waterMat.uniforms.uCameraPos.value.copy(camera.position);
      waterMat.uniforms.uNear.value = camera.near;
      waterMat.uniforms.uFar.value = camera.far;
      waterMat.uniforms.uViewportRect.value.set(vp.x * dpr, vp.y * dpr, vp.width * dpr, vp.height * dpr);

      rig.waterLayer.visible = true;
      renderer.render(rig.fullScene, camera);
    },

    getStats(): RuntimeStats {
      const bwMb = (rtWidth * rtHeight * 8 * 2) / (1024 * 1024);
      return {
        passes: 2,
        drawCalls: 37,
        triangles: 50000,
        activeRtCount: 1,
        estimatedRtBandwidthMb: bwMb,
        shadowMapRes: null,
        note: `Opaque Depth+Color (${rtWidth}×${rtHeight}) · ${params.depthLeakGuard ? '已开启防前景漏色' : '警告：关闭漏色校验'}`,
      };
    },

    dispose() {
      prepassRT.dispose();
      waterGeo.dispose();
      waterMat.dispose();
      rig.dispose();
    },
  };
}
