import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  createWaterCoveScene,
  getKineticBuoyPositions,
  WATER_BASIN_SIZE,
} from '@shared/scenes/water-cove';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import fullVertSrc from './core/fullscreen.vert.glsl?raw';
import advectFragSrc from './core/fluid-advect.frag.glsl?raw';
import divFragSrc from './core/fluid-divergence.frag.glsl?raw';
import jacobiFragSrc from './core/fluid-jacobi.frag.glsl?raw';
import projectFragSrc from './core/fluid-project.frag.glsl?raw';
import surfVertSrc from './core/fluid-surface.vert.glsl?raw';
import surfFragSrc from './core/fluid-surface.frag.glsl?raw';

const SIM_RES = 192;

export function createEulerianNavierStokesRuntime(): TechniqueRuntime {
  const rig = createWaterCoveScene();

  const params: Record<string, number | boolean | string> = {
    jacobiIters: 16,
    vorticity: 4.5,
    currentSpeed: 3.2,
    debugView: false,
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

  let velRead = makeRt();
  let velWrite = makeRt();
  const divCurlRT = makeRt();
  let pressRead = makeRt();
  let pressWrite = makeRt();

  let initialized = false;
  let lastElapsed = -1;
  let latestElapsed = 0;

  const simCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const texelSize = new THREE.Vector2(1 / SIM_RES, 1 / SIM_RES);

  const makePassScene = (mat: THREE.RawShaderMaterial) => {
    const s = new THREE.Scene();
    s.add(new THREE.Mesh(quadGeo, mat));
    return s;
  };

  const advectMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: advectFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uVelDye: { value: velRead.texture },
      uDivCurl: { value: divCurlRT.texture },
      uTexelSize: { value: texelSize },
      uBasinSize: { value: WATER_BASIN_SIZE },
      uDt: { value: 1 / 60 },
      uVorticity: { value: 4.5 },
      uCurrentSpeed: { value: 3.2 },
      uBuoy0: { value: new THREE.Vector4() },
      uBuoy1: { value: new THREE.Vector4() },
    },
  });
  const advectScene = makePassScene(advectMat);

  const divMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: divFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uVelDye: { value: velWrite.texture },
      uTexelSize: { value: texelSize },
      uBasinSize: { value: WATER_BASIN_SIZE },
    },
  });
  const divScene = makePassScene(divMat);

  const jacobiMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: jacobiFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uPressure: { value: pressRead.texture },
      uDivCurl: { value: divCurlRT.texture },
      uTexelSize: { value: texelSize },
    },
  });
  const jacobiScene = makePassScene(jacobiMat);

  const projectMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: projectFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uVelDye: { value: velWrite.texture },
      uPressure: { value: pressRead.texture },
      uDivCurl: { value: divCurlRT.texture },
      uTexelSize: { value: texelSize },
    },
  });
  const projectScene = makePassScene(projectMat);

  // Surface water visualization mesh
  const waterGeo = new THREE.PlaneGeometry(WATER_BASIN_SIZE, WATER_BASIN_SIZE, 64, 64);
  waterGeo.rotateX(-Math.PI * 0.5);
  const surfMat = createRawGLSL3Material({
    vertexShader: surfVertSrc,
    fragmentShader: surfFragSrc,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    uniforms: {
      uVelDye: { value: velRead.texture },
      uDivCurl: { value: divCurlRT.texture },
      uPressure: { value: pressRead.texture },
      uNormalMap: { value: rig.waveNormalTex },
      uTexelSize: { value: texelSize },
      uBasinSize: { value: WATER_BASIN_SIZE },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(-0.45, 0.47, -0.76).normalize() },
      uTime: { value: 0 },
      uDebugView: { value: 0 },
    },
  });

  const waterMesh = new THREE.Mesh(waterGeo, surfMat);
  waterMesh.renderOrder = 10;
  rig.waterLayer.add(waterMesh);
  rig.wireframeTargets.push(surfMat);

  let activeJacobiIters = 16;

  const runFluidStep = (renderer: THREE.WebGLRenderer, simTime: number, iters: number) => {
    const buoys = getKineticBuoyPositions(simTime);
    advectMat.uniforms.uBuoy0.value.set(buoys[0].x, buoys[0].z, buoys[0].vx, buoys[0].vz);
    advectMat.uniforms.uBuoy1.value.set(buoys[1].x, buoys[1].z, buoys[1].vx, buoys[1].vz);

    renderer.setScissorTest(false);

    // 1. Semi-Lagrangian Advect + Vorticity Confinement + Buoy & Current Force Injection
    advectMat.uniforms.uVelDye.value = velRead.texture;
    advectMat.uniforms.uDivCurl.value = divCurlRT.texture;
    renderer.setRenderTarget(velWrite);
    renderer.render(advectScene, simCam);

    // 2. Divergence & Vorticity Curl (with No-Slip solid boundaries)
    divMat.uniforms.uVelDye.value = velWrite.texture;
    renderer.setRenderTarget(divCurlRT);
    renderer.render(divScene, simCam);

    // 3. Jacobi Pressure Poisson Iterations (warm-started from previous frame's pressure!)
    for (let k = 0; k < iters; k++) {
      jacobiMat.uniforms.uPressure.value = pressRead.texture;
      renderer.setRenderTarget(pressWrite);
      renderer.render(jacobiScene, simCam);
      const tmp = pressRead;
      pressRead = pressWrite;
      pressWrite = tmp;
    }

    // 4. Helmholtz-Hodge Gradient Projection (velWrite -> velRead becomes divergence-free!)
    projectMat.uniforms.uVelDye.value = velWrite.texture;
    projectMat.uniforms.uPressure.value = pressRead.texture;
    renderer.setRenderTarget(velRead);
    renderer.render(projectScene, simCam);

    renderer.setRenderTarget(null);
  };

  return {
    id: 'water/eulerian-navier-stokes',
    auxiliary: [rig.opaqueGroup],

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'jacobiIters',
          label: 'Jacobi 压力泊松迭代次数',
          type: 'number',
          min: 4,
          max: 28,
          step: 2,
          defaultValue: 16,
        },
        { key: 'vorticity', label: '涡度增强 (Vorticity Conf.)', type: 'number', min: 0.0, max: 10.0, step: 0.5, defaultValue: 4.5 },
        { key: 'currentSpeed', label: '西岸入流流速 (驱动涡街)', type: 'number', min: 0.0, max: 6.0, step: 0.2, defaultValue: 3.2 },
        { key: 'debugView', label: '显示旋度/涡街调试视图', type: 'boolean', defaultValue: false },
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
      surfMat.uniforms.uSunDir.value.copy(sunDir);
      surfMat.uniforms.uTime.value = elapsedSeconds;
      surfMat.uniforms.uDebugView.value = params.debugView ? 1 : 0;

      advectMat.uniforms.uVorticity.value = Number(params.vorticity);
      advectMat.uniforms.uCurrentSpeed.value = Number(params.currentSpeed);

      const qMul = constraints.qualityTier === 'low' ? 0.5 : constraints.qualityTier === 'high' ? 1.25 : 1.0;
      activeJacobiIters = Math.max(4, Math.round(Number(params.jacobiIters) * qMul));

      lastElapsed = elapsedSeconds;
      latestElapsed = elapsedSeconds;
    },

    prepareFrame(renderer: THREE.WebGLRenderer, constraints: GlobalConstraints) {
      if (!initialized) {
        renderer.extensions.get('EXT_color_buffer_float');
        renderer.extensions.get('OES_texture_float_linear');
        renderer.setScissorTest(false);
        const prevClear = new THREE.Color();
        renderer.getClearColor(prevClear);
        const prevAlpha = renderer.getClearAlpha();
        renderer.setClearColor(0x000000, 0);
        for (const rt of [velRead, velWrite, divCurlRT, pressRead, pressWrite]) {
          renderer.setRenderTarget(rt);
          renderer.clear(true, false, false);
        }
        renderer.setRenderTarget(null);
        renderer.setClearColor(prevClear, prevAlpha);
        initialized = true;

        // Warm up 22 fluid steps so dramatic vortex wakes & dye streams appear immediately!
        for (let s = 0; s < 22; s++) {
          runFluidStep(renderer, Math.max(0, latestElapsed - (22 - s) * (1 / 60)), 10);
        }
      } else if (constraints.animate && lastElapsed >= 0) {
        runFluidStep(renderer, latestElapsed, activeJacobiIters);
      }

      surfMat.uniforms.uVelDye.value = velRead.texture;
      surfMat.uniforms.uDivCurl.value = divCurlRT.texture;
      surfMat.uniforms.uPressure.value = pressRead.texture;
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, _vp: ViewportRect) {
      surfMat.uniforms.uCameraPos.value.copy(camera.position);
      rig.waterLayer.visible = true;
      renderer.render(rig.fullScene, camera);
    },

    getStats(): RuntimeStats {
      const simPasses = 3 + activeJacobiIters;
      // Each pass reads + writes 192x192 RGBA16F (8 Bpp)
      const bwMb = (SIM_RES * SIM_RES * 8 * 2 * simPasses) / (1024 * 1024);
      return {
        passes: 1 + simPasses,
        drawCalls: 19 + simPasses,
        triangles: 29500 + simPasses * 2,
        activeRtCount: 5,
        estimatedRtBandwidthMb: bwMb,
        shadowMapRes: null,
        note: `192² RGBA16F Navier-Stokes · ${activeJacobiIters}次 Jacobi 压力迭代`,
      };
    },

    dispose() {
      velRead.dispose();
      velWrite.dispose();
      divCurlRT.dispose();
      pressRead.dispose();
      pressWrite.dispose();
      quadGeo.dispose();
      advectMat.dispose();
      divMat.dispose();
      jacobiMat.dispose();
      projectMat.dispose();
      waterGeo.dispose();
      surfMat.dispose();
      rig.dispose();
    },
  };
}
