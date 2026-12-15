import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  createWaterCoveScene,
  getKineticBuoyPositions,
  WATER_BASIN_SIZE,
} from '@shared/scenes/water-cove';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import fullVertSrc from './core/fullscreen.vert.glsl?raw';
import pdeFragSrc from './core/wave-pde.frag.glsl?raw';
import waterVertSrc from './core/ripple-water.vert.glsl?raw';
import waterFragSrc from './core/ripple-water.frag.glsl?raw';

const SIM_RES = 256;
const FIXED_STEP = 1 / 60;

export function createShallowWaterRipplesRuntime(): TechniqueRuntime {
  const rig = createWaterCoveScene();

  const params: Record<string, number | boolean | string> = {
    waveSpeedSq: 0.32,
    damping: 0.988,
    dispScale: 0.24,
    rainEnabled: true,
    debugField: false,
  };

  const makeRt = () =>
    new THREE.WebGLRenderTarget(SIM_RES, SIM_RES, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthBuffer: false,
      stencilBuffer: false,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
    });

  const rtA = makeRt();
  const rtB = makeRt();
  let readIdx = 0;
  let initialized = false;
  let lastElapsed = -1;
  let accumDt = 0;
  let stepCounter = 0;
  let latestElapsed = 0;

  // Offscreen fullscreen PDE pass
  const simScene = new THREE.Scene();
  const simCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const pdeMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: pdeFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uPrevState: { value: rtA.texture },
      uTexelSize: { value: new THREE.Vector2(1 / SIM_RES, 1 / SIM_RES) },
      uBasinSize: { value: WATER_BASIN_SIZE },
      uWaveSpeedSq: { value: 0.32 },
      uDamping: { value: 0.988 },
      uBuoy0: { value: new THREE.Vector4(0, 0, 0, 0.62) },
      uBuoy1: { value: new THREE.Vector4(0, 0, 0, 0.56) },
      uRainDrop: { value: new THREE.Vector3(0.5, 0.5, 0.0) },
    },
  });
  const simQuad = new THREE.Mesh(quadGeo, pdeMat);
  simScene.add(simQuad);

  // Water surface mesh (112x112 subdivisions for physical PDE height displacement!)
  const waterGeo = new THREE.PlaneGeometry(WATER_BASIN_SIZE, WATER_BASIN_SIZE, 112, 112);
  waterGeo.rotateX(-Math.PI * 0.5);
  const waterMat = createRawGLSL3Material({
    vertexShader: waterVertSrc,
    fragmentShader: waterFragSrc,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    uniforms: {
      uWaveField: { value: rtA.texture },
      uNormalMap: { value: rig.waveNormalTex },
      uFoamMap: { value: rig.foamCausticsTex },
      uTexelSize: { value: new THREE.Vector2(1 / SIM_RES, 1 / SIM_RES) },
      uBasinSize: { value: WATER_BASIN_SIZE },
      uDispScale: { value: 0.24 },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(-0.45, 0.47, -0.76).normalize() },
      uTime: { value: 0 },
      uNormalStrength: { value: 3.4 },
      uDebugField: { value: 0 },
    },
  });

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.renderOrder = 10;
  rig.waterLayer.add(waterMesh);
  rig.wireframeTargets.push(waterMat);

  let stepsThisFrame = 0;

  return {
    id: 'water/shallow-water-ripples',
    auxiliary: [rig.opaqueGroup],

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'rainEnabled', label: '启用雨滴涟漪脉冲', type: 'boolean', defaultValue: true },
        { key: 'waveSpeedSq', label: '波速 CFL 系数 c² (≤0.42防爆)', type: 'number', min: 0.1, max: 0.42, step: 0.02, defaultValue: 0.32 },
        { key: 'damping', label: '波浪能量阻尼保持', type: 'number', min: 0.94, max: 0.996, step: 0.002, defaultValue: 0.988 },
        { key: 'dispScale', label: '顶点波高位移倍率', type: 'number', min: 0.0, max: 0.5, step: 0.02, defaultValue: 0.24 },
        { key: 'debugField', label: 'PDE 高度场与边界调试图', type: 'boolean', defaultValue: false },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const sunDir = rig.syncFrame(elapsedSeconds, constraints);
      waterMat.uniforms.uSunDir.value.copy(sunDir);
      waterMat.uniforms.uTime.value = elapsedSeconds;
      waterMat.uniforms.uDispScale.value = Number(params.dispScale);
      waterMat.uniforms.uDebugField.value = params.debugField ? 1 : 0;

      pdeMat.uniforms.uWaveSpeedSq.value = Number(params.waveSpeedSq);
      pdeMat.uniforms.uDamping.value = Number(params.damping);

      const dt = lastElapsed < 0 ? 0.016 : Math.min(0.05, Math.max(0, elapsedSeconds - lastElapsed));
      lastElapsed = elapsedSeconds;
      latestElapsed = elapsedSeconds;

      if (constraints.animate) {
        accumDt += dt;
      }
    },

    prepareFrame(renderer: THREE.WebGLRenderer, constraints: GlobalConstraints) {
      if (!initialized) {
        // Activate float/half-float color buffer extension explicitly in WebGL2
        renderer.extensions.get('EXT_color_buffer_float');
        renderer.extensions.get('OES_texture_float_linear');
        renderer.setScissorTest(false);
        const prevClear = new THREE.Color();
        renderer.getClearColor(prevClear);
        const prevAlpha = renderer.getClearAlpha();
        renderer.setClearColor(0x000000, 0);
        renderer.setRenderTarget(rtA);
        renderer.clear(true, false, false);
        renderer.setRenderTarget(rtB);
        renderer.clear(true, false, false);
        renderer.setRenderTarget(null);
        renderer.setClearColor(prevClear, prevAlpha);
        initialized = true;
        // Pre-warm 28 steps so ripples & wakes are immediately visible on the very first rendered frame!
        accumDt = Math.max(accumDt, FIXED_STEP * 28);
      }

      if (!constraints.animate && accumDt < FIXED_STEP) {
        stepsThisFrame = 0;
        return;
      }

      const maxSubSteps = stepCounter < 28 ? 28 : 3;
      let executed = 0;
      renderer.setScissorTest(false);

      while (accumDt >= FIXED_STEP && executed < maxSubSteps) {
        accumDt -= FIXED_STEP;
        executed++;
        stepCounter++;

        const simTime = Math.max(0, latestElapsed - (maxSubSteps - executed) * FIXED_STEP);
        const buoys = getKineticBuoyPositions(simTime);
        pdeMat.uniforms.uBuoy0.value.set(
          buoys[0].x,
          buoys[0].z,
          Math.hypot(buoys[0].vx, buoys[0].vz),
          buoys[0].radius
        );
        pdeMat.uniforms.uBuoy1.value.set(
          buoys[1].x,
          buoys[1].z,
          Math.hypot(buoys[1].vx, buoys[1].vz),
          buoys[1].radius
        );

        // Deterministic periodic raindrops every 14 fixed steps
        if (Boolean(params.rainEnabled) && stepCounter % 14 === 0) {
          const rx = ((Math.sin(stepCounter * 12.9898) * 43758.5453) % 1 + 1) % 1;
          const ry = ((Math.sin(stepCounter * 78.233) * 43758.5453) % 1 + 1) % 1;
          pdeMat.uniforms.uRainDrop.value.set(0.18 + rx * 0.64, 0.22 + ry * 0.58, 0.72);
        } else {
          pdeMat.uniforms.uRainDrop.value.set(0.5, 0.5, 0.0);
        }

        const src = readIdx === 0 ? rtA : rtB;
        const dst = readIdx === 0 ? rtB : rtA;
        pdeMat.uniforms.uPrevState.value = src.texture;

        renderer.setRenderTarget(dst);
        renderer.render(simScene, simCam);
        readIdx = 1 - readIdx;
      }

      stepsThisFrame = executed;
      const latestTex = readIdx === 0 ? rtA.texture : rtB.texture;
      waterMat.uniforms.uWaveField.value = latestTex;
      renderer.setRenderTarget(null);
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, _vp: ViewportRect) {
      waterMat.uniforms.uCameraPos.value.copy(camera.position);
      rig.waterLayer.visible = true;
      renderer.render(rig.fullScene, camera);
    },

    getStats(): RuntimeStats {
      const bwMb = (SIM_RES * SIM_RES * 8 * 2 * Math.max(1, stepsThisFrame)) / (1024 * 1024);
      return {
        passes: 1 + Math.max(1, stepsThisFrame),
        drawCalls: 19 + Math.max(1, stepsThisFrame),
        triangles: 49500,
        activeRtCount: 2,
        estimatedRtBandwidthMb: bwMb,
        shadowMapRes: null,
        note: `256² RGBA16F 波动方程 PDE · Neumann 碰柱反弹 (${stepsThisFrame} 固定子步)`,
      };
    },

    dispose() {
      rtA.dispose();
      rtB.dispose();
      quadGeo.dispose();
      pdeMat.dispose();
      waterGeo.dispose();
      waterMat.dispose();
      rig.dispose();
    },
  };
}
