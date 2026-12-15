import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  createUnderwaterPrepassTarget,
  createWaterCoveScene,
  WATER_BASIN_SIZE,
} from '@shared/scenes/water-cove';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import waterVertSrc from './core/water-surface.vert.glsl?raw';
import waterFragSrc from './core/water-surface.frag.glsl?raw';
import postVertSrc from './core/underwater-post.vert.glsl?raw';
import postFragSrc from './core/underwater-post.frag.glsl?raw';

export function createUnderwaterTransitionRuntime(): TechniqueRuntime {
  // Uses the exact shared Water Cove scene & shared OrbitControls camera for 1:1 alignment with all other water demos!
  const rig = createWaterCoveScene();
  const disposables: Array<{ dispose: () => void }> = [];

  // Add subtle rising underwater air bubbles to the shared opaque scene
  const bubbleGeo = new THREE.SphereGeometry(0.095, 10, 8);
  const bubbleMat = new THREE.MeshStandardMaterial({
    color: '#bae6fd',
    emissive: '#38bdf8',
    emissiveIntensity: 0.4,
    roughness: 0.14,
    metalness: 0.18,
  });
  disposables.push(bubbleGeo, bubbleMat);
  const bubbles: Array<{ mesh: THREE.Mesh; bx: number; bz: number; phase: number; speed: number }> = [];
  for (let i = 0; i < 16; i++) {
    const mesh = new THREE.Mesh(bubbleGeo, bubbleMat);
    const angle = i * 2.39996;
    const rad = 1.8 + (i % 5) * 1.45;
    const bx = Math.cos(angle) * rad;
    const bz = Math.sin(angle) * rad + 0.4;
    mesh.scale.setScalar(0.65 + (i % 4) * 0.25);
    rig.opaqueScene.add(mesh);
    bubbles.push({ mesh, bx, bz, phase: (i / 16) * 3.6, speed: 0.55 + (i % 3) * 0.2 });
  }

  // Separate scene holding ONLY the Double-Sided Water Surface mesh for Pass 2 (matches WATER_BASIN_SIZE for 1:1 split comparison!)
  const waterScene = new THREE.Scene();
  const waterGeo = new THREE.PlaneGeometry(WATER_BASIN_SIZE, WATER_BASIN_SIZE, 96, 96);
  waterGeo.rotateX(-Math.PI * 0.5);

  let opaqueRT = createUnderwaterPrepassTarget(512, 512);
  let waterRT = new THREE.WebGLRenderTarget(512, 512, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
  });
  let rtWidth = 512;
  let rtHeight = 512;

  const vpMatrix = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();

  const waterMat = createRawGLSL3Material({
    vertexShader: waterVertSrc,
    fragmentShader: waterFragSrc,
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
    depthTest: true,
    uniforms: {
      uOpaqueColor: { value: opaqueRT.texture },
      uOpaqueDepth: { value: opaqueRT.depthTexture },
      uNormalMap: { value: rig.waveNormalTex },
      uFoamMap: { value: rig.foamCausticsTex },
      uViewMatrix: { value: new THREE.Matrix4() },
      uInvViewProj: { value: invViewProj },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(-0.45, 0.47, -0.76).normalize() },
      uViewportRect: { value: new THREE.Vector4(0, 0, 512, 512) },
      uNear: { value: 0.25 },
      uFar: { value: 220.0 },
      uTime: { value: 0 },
      uWaveAmp: { value: 0.65 },
      uWaterLevel: { value: 0.0 },
      uFogDensity: { value: 0.95 },
      uCausticsStrength: { value: 1.05 },
      uEnableSnellsWindow: { value: 1 },
    },
  });
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterScene.add(waterMesh);
  disposables.push(waterGeo, waterMat);
  rig.wireframeTargets.push(waterMat);

  // Pass 3: Fullscreen Waterline Meniscus + Underwater Volumetric Fog & God-Rays Composite
  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const postQuadGeo = new THREE.PlaneGeometry(2, 2);
  const postMat = createRawGLSL3Material({
    vertexShader: postVertSrc,
    fragmentShader: postFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uOpaqueColor: { value: opaqueRT.texture },
      uOpaqueDepth: { value: opaqueRT.depthTexture },
      uWaterSurface: { value: waterRT.texture },
      uFoamMap: { value: rig.foamCausticsTex },
      uInvViewProj: { value: invViewProj },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(-0.45, 0.47, -0.76).normalize() },
      uNear: { value: 0.25 },
      uFar: { value: 220.0 },
      uTime: { value: 0 },
      uWaveAmp: { value: 0.65 },
      uWaterLevel: { value: 0.0 },
      uFogDensity: { value: 0.95 },
      uCausticsStrength: { value: 1.05 },
      uGodRayStrength: { value: 1.0 },
      uShowMeniscus: { value: 1 },
    },
  });
  postScene.add(new THREE.Mesh(postQuadGeo, postMat));
  disposables.push(postQuadGeo, postMat);

  const params: Record<string, number | boolean | string> = {
    enableSnellsWindow: true,
    showMeniscus: true,
    waterLevel: 0.0,
    fogDensity: 0.95,
    godRayStrength: 1.0,
    waveAmp: 0.65,
  };

  let currentQuality: GlobalConstraints['qualityTier'] = 'medium';
  let lastCamY = 7.4;

  const ensureTargets = (w: number, h: number) => {
    const scale = currentQuality === 'low' ? 0.5 : currentQuality === 'high' ? 1.0 : 0.75;
    const tw = Math.max(64, Math.floor(w * scale));
    const th = Math.max(64, Math.floor(h * scale));
    if (tw !== rtWidth || th !== rtHeight) {
      opaqueRT.dispose();
      waterRT.dispose();
      opaqueRT = createUnderwaterPrepassTarget(tw, th);
      waterRT = new THREE.WebGLRenderTarget(tw, th, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
      });
      rtWidth = tw;
      rtHeight = th;
      waterMat.uniforms.uOpaqueColor.value = opaqueRT.texture;
      waterMat.uniforms.uOpaqueDepth.value = opaqueRT.depthTexture;
      postMat.uniforms.uOpaqueColor.value = opaqueRT.texture;
      postMat.uniforms.uOpaqueDepth.value = opaqueRT.depthTexture;
      postMat.uniforms.uWaterSurface.value = waterRT.texture;
    }
  };

  return {
    id: 'water/underwater-transition',
    auxiliary: [rig.opaqueGroup],
    inputScenes: [rig.opaqueScene],

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'enableSnellsWindow', label: '启用斯涅尔之窗与全内反射 (TIR)', type: 'boolean', defaultValue: true },
        { key: 'showMeniscus', label: '显示镜头液面弯月面折射带', type: 'boolean', defaultValue: true },
        { key: 'waterLevel', label: '水位高度偏移 (m，默认 0 与其他水体对齐)', type: 'number', min: -1.5, max: 8.5, step: 0.1, defaultValue: 0.0 },
        { key: 'fogDensity', label: '水下 Beer-Lambert 雾密度', type: 'number', min: 0.35, max: 2.0, step: 0.05, defaultValue: 0.95 },
        { key: 'godRayStrength', label: '水下丁达尔光束强度', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.0 },
        { key: 'waveAmp', label: '海浪与水线起伏幅度', type: 'number', min: 0.15, max: 1.4, step: 0.05, defaultValue: 0.65 },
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
      const waterLvl = Number(params.waterLevel);

      // Animate rising underwater air bubbles beneath the current water level
      for (const b of bubbles) {
        const y = -3.6 + ((elapsedSeconds * b.speed + b.phase) % Math.max(0.5, 3.45 + waterLvl));
        const swayX = Math.sin(elapsedSeconds * 2.1 + b.phase * 3.0) * 0.22;
        const swayZ = Math.cos(elapsedSeconds * 1.7 + b.phase * 2.4) * 0.22;
        b.mesh.position.set(b.bx + swayX, Math.min(y, waterLvl - 0.12), b.bz + swayZ);
      }

      waterMat.uniforms.uSunDir.value.copy(sunDir);
      waterMat.uniforms.uTime.value = elapsedSeconds;
      waterMat.uniforms.uWaveAmp.value = Number(params.waveAmp);
      waterMat.uniforms.uWaterLevel.value = waterLvl;
      waterMat.uniforms.uFogDensity.value = Number(params.fogDensity);
      waterMat.uniforms.uEnableSnellsWindow.value = params.enableSnellsWindow ? 1 : 0;

      postMat.uniforms.uSunDir.value.copy(sunDir);
      postMat.uniforms.uTime.value = elapsedSeconds;
      postMat.uniforms.uWaveAmp.value = Number(params.waveAmp);
      postMat.uniforms.uWaterLevel.value = waterLvl;
      postMat.uniforms.uFogDensity.value = Number(params.fogDensity);
      postMat.uniforms.uGodRayStrength.value = Number(params.godRayStrength);
      postMat.uniforms.uShowMeniscus.value = params.showMeniscus ? 1 : 0;
    },

    prepareFrame() {
      // Runs inside renderViewport so offscreen RTs match exact viewport aspect & Split/Side-by-Side camera.
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const dpr = renderer.getPixelRatio();
      const physW = Math.max(1, Math.floor(vp.width * dpr));
      const physH = Math.max(1, Math.floor(vp.height * dpr));
      ensureTargets(physW, physH);

      // Directly use the shared OrbitControls camera — 100% aligned with all other water demos!
      camera.updateMatrixWorld();
      lastCamY = camera.position.y;
      vpMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(vpMatrix).invert();

      // Pass 1: Shared Opaque Water Cove scene (with rig.waterLayer hidden) -> opaqueRT (Color + Hardware Depth)
      rig.waterLayer.visible = false;
      renderer.setScissorTest(false);
      renderer.setRenderTarget(opaqueRT);
      renderer.setClearColor(new THREE.Color(0x000000), 1.0);
      renderer.clear(true, true, true);
      renderer.render(rig.opaqueScene, camera);

      // Pass 2: Dual-sided Water Surface (Front = Above-Water, Back = Underwater Snell's Window + TIR) -> waterRT
      waterMat.uniforms.uViewMatrix.value.copy(camera.matrixWorldInverse);
      waterMat.uniforms.uCameraPos.value.copy(camera.position);
      waterMat.uniforms.uNear.value = camera.near;
      waterMat.uniforms.uFar.value = camera.far;
      waterMat.uniforms.uViewportRect.value.set(0, 0, rtWidth, rtHeight);

      renderer.setRenderTarget(waterRT);
      renderer.setClearColor(new THREE.Color(0x000000), 0.0);
      renderer.clear(true, true, true);
      renderer.render(waterScene, camera);

      // Pass 3: Fullscreen Waterline Meniscus Split + Underwater Fog/Caustics/God-Rays -> Default Framebuffer
      renderer.setRenderTarget(null);
      renderer.setScissorTest(true);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.setClearColor(new THREE.Color('#131722'), 1.0);
      renderer.clear(true, true, true);

      postMat.uniforms.uCameraPos.value.copy(camera.position);
      postMat.uniforms.uNear.value = camera.near;
      postMat.uniforms.uFar.value = camera.far;

      renderer.render(postScene, postCam);
    },

    getStats(): RuntimeStats {
      const bwMb = ((rtWidth * rtHeight * 16) * 2) / (1024 * 1024);
      const relY = lastCamY - Number(params.waterLevel);
      const depthStatus =
        relY < -0.35
          ? `水下视角 (${relY.toFixed(1)}m) · ${params.enableSnellsWindow ? '斯涅尔之窗 48.6° + TIR' : '普通底面对照'}`
          : relY < 0.45
            ? '半浸水线剖面 · 近裁剪面弯月面切割'
            : `水上视角 (+${relY.toFixed(1)}m) · 向下拖拽相机可自由潜入水下`;
      return {
        passes: 3,
        drawCalls: 42,
        triangles: 48200,
        activeRtCount: 2,
        estimatedRtBandwidthMb: Number(bwMb.toFixed(2)),
        shadowMapRes: null,
        note: `3-Pass (${rtWidth}×${rtHeight}) · ${depthStatus}`,
      };
    },

    dispose() {
      opaqueRT.dispose();
      waterRT.dispose();
      for (const d of disposables) d.dispose();
      rig.dispose();
    },
  };
}
