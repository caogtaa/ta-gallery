import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  createUnderwaterPrepassTarget,
  createWaterCoveScene,
  WATER_BASIN_SIZE,
} from '@shared/scenes/water-cove';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import vertSrc from './core/wind-waker-water.vert.glsl?raw';
import fragSrc from './core/wind-waker-water.frag.glsl?raw';

/**
 * Generate a seamless 256x256 stylized Wind Waker foam loop texture (0 KB binary assets):
 * - R: Bold hand-drawn-style Voronoi cellular foam web with organic stroke width modulation
 * - G: Secondary staggered finer cellular curls
 * - B: Tileable low-frequency organic breakup noise for shoreline & sun sparkle jitter
 */
function createWindWakerFoamTexture(size = 256): THREE.DataTexture {
  const buildVoronoiEdge = (cells: number, seedInit: number, ridgeSharpness: number): Float32Array => {
    const ptsX = new Float32Array(cells * cells);
    const ptsY = new Float32Array(cells * cells);
    let seed = seedInit >>> 0;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < cells * cells; i++) {
      ptsX[i] = 0.16 + rng() * 0.68;
      ptsY[i] = 0.16 + rng() * 0.68;
    }

    const out = new Float32Array(size * size);
    const TWO_PI = Math.PI * 2.0;
    for (let y = 0; y < size; y++) {
      const gy = (y / size) * cells;
      const cy = Math.floor(gy);
      const va = (y / size) * TWO_PI;
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * cells;
        const cx = Math.floor(gx);
        const ua = (x / size) * TWO_PI;

        let d1 = 9.0;
        let d2 = 9.0;
        for (let oy = -1; oy <= 1; oy++) {
          const ny = (cy + oy + cells) % cells;
          for (let ox = -1; ox <= 1; ox++) {
            const nx = (cx + ox + cells) % cells;
            const p = ny * cells + nx;
            const fx = cx + ox + ptsX[p];
            const fy = cy + oy + ptsY[p];
            const dist = Math.hypot(fx - gx, fy - gy);
            if (dist < d1) {
              d2 = d1;
              d1 = dist;
            } else if (dist < d2) {
              d2 = dist;
            }
          }
        }
        // Crisp border distance (d2 - d1) modulated by smooth periodic wave so foam lines swell & pinch like hand-inked Wind Waker loops!
        const pinch = 0.85 + 0.25 * Math.sin(2 * ua + 3 * va) * Math.cos(3 * ua - 2 * va);
        const edge = Math.max(0, 1.0 - (d2 - d1) * ridgeSharpness * pinch);
        out[y * size + x] = Math.pow(edge, 1.25);
      }
    }
    return out;
  };

  const primaryWeb = buildVoronoiEdge(5, 7319, 4.2);
  const secondaryCurls = buildVoronoiEdge(8, 19421, 5.4);

  const data = new Uint8Array(size * size * 4);
  const TWO_PI = Math.PI * 2.0;
  for (let y = 0; y < size; y++) {
    const va = (y / size) * TWO_PI;
    for (let x = 0; x < size; x++) {
      const ua = (x / size) * TWO_PI;
      const i = y * size + x;
      const breakup =
        0.5 +
        0.24 * Math.sin(3 * ua + 2 * va + 0.5) +
        0.16 * Math.cos(5 * ua - 4 * va + 1.4) +
        0.10 * Math.sin(7 * ua + 6 * va + 2.7);

      const idx = i * 4;
      data[idx + 0] = Math.round(THREE.MathUtils.clamp(primaryWeb[i], 0, 1) * 255);
      data[idx + 1] = Math.round(THREE.MathUtils.clamp(secondaryCurls[i], 0, 1) * 255);
      data[idx + 2] = Math.round(THREE.MathUtils.clamp(breakup, 0, 1) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createWindWakerToonWaterRuntime(): TechniqueRuntime {
  const rig = createWaterCoveScene();
  const foamWebTex = createWindWakerFoamTexture(256);

  const params: Record<string, number | boolean | string> = {
    enableDepthFoam: true,
    dualLayerFoam: true,
    uvDistort: 1.0,
    foamCutoff: 0.62,
    shoreFoamWidth: 0.82,
    waveAmp: 0.9,
    waveSpeed: 1.0,
  };

  let depthRT = createUnderwaterPrepassTarget(512, 512);
  let rtWidth = 512;
  let rtHeight = 512;

  const waterGeo = new THREE.PlaneGeometry(WATER_BASIN_SIZE, WATER_BASIN_SIZE, 80, 80);
  waterGeo.rotateX(-Math.PI * 0.5);

  const waterMat = createRawGLSL3Material({
    vertexShader: vertSrc,
    fragmentShader: fragSrc,
    transparent: true,
    depthWrite: true,
    depthTest: true,
    uniforms: {
      uFoamWebTex: { value: foamWebTex },
      uSceneDepth: { value: depthRT.depthTexture },
      uViewportRect: { value: new THREE.Vector4(0, 0, 512, 512) },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(-0.45, 0.47, -0.76).normalize() },
      uNear: { value: 0.25 },
      uFar: { value: 220.0 },
      uTime: { value: 0 },
      uWaveAmp: { value: 0.9 },
      uWaveSpeed: { value: 1.0 },
      uUvDistort: { value: 1.0 },
      uFoamCutoff: { value: 0.62 },
      uShoreFoamWidth: { value: 0.82 },
      uEnableDepthFoam: { value: 1 },
      uDualLayerFoam: { value: 1 },
    },
  });

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.renderOrder = 10;
  rig.waterLayer.add(waterMesh);
  rig.wireframeTargets.push(waterMat);

  let currentQuality: GlobalConstraints['qualityTier'] = 'medium';

  const ensureDepthSize = (w: number, h: number) => {
    const scale = currentQuality === 'low' ? 0.5 : currentQuality === 'high' ? 1.0 : 0.75;
    const tw = Math.max(64, Math.floor(w * scale));
    const th = Math.max(64, Math.floor(h * scale));
    if (tw !== rtWidth || th !== rtHeight) {
      depthRT.dispose();
      depthRT = createUnderwaterPrepassTarget(tw, th);
      rtWidth = tw;
      rtHeight = th;
      waterMat.uniforms.uSceneDepth.value = depthRT.depthTexture;
    }
  };

  return {
    id: 'water/wind-waker-toon-water',
    auxiliary: [rig.opaqueGroup],

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'enableDepthFoam', label: '启用硬件深度岸线/柱体白环 (关=0-RT 经典版)', type: 'boolean', defaultValue: true },
        { key: 'dualLayerFoam', label: '双层错位卡通网纹 (前景白沫 + 暗蓝底纹)', type: 'boolean', defaultValue: true },
        { key: 'uvDistort', label: '正弦 UV 扭曲波动强度', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.0 },
        { key: 'foamCutoff', label: '卡通网纹硬边阈值 (越小越粗)', type: 'number', min: 0.42, max: 0.82, step: 0.02, defaultValue: 0.62 },
        { key: 'shoreFoamWidth', label: '岸线泡沫环宽度 (m)', type: 'number', min: 0.25, max: 1.6, step: 0.05, defaultValue: 0.82 },
        { key: 'waveAmp', label: '风格化顶点波浪幅度', type: 'number', min: 0.0, max: 1.6, step: 0.05, defaultValue: 0.9 },
        { key: 'waveSpeed', label: '海面流动速度', type: 'number', min: 0.2, max: 2.0, step: 0.05, defaultValue: 1.0 },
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
      waterMat.uniforms.uWaveAmp.value = Number(params.waveAmp);
      waterMat.uniforms.uWaveSpeed.value = Number(params.waveSpeed);
      waterMat.uniforms.uUvDistort.value = Number(params.uvDistort);
      waterMat.uniforms.uFoamCutoff.value = Number(params.foamCutoff);
      waterMat.uniforms.uShoreFoamWidth.value = Number(params.shoreFoamWidth);
      waterMat.uniforms.uEnableDepthFoam.value = params.enableDepthFoam ? 1 : 0;
      waterMat.uniforms.uDualLayerFoam.value = params.dualLayerFoam ? 1 : 0;
    },

    prepareFrame() {
      // Depth prepass runs inside renderViewport when enabled so aspect & camera match Split / Side-by-Side.
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const dpr = renderer.getPixelRatio();
      const depthOn = Boolean(params.enableDepthFoam);

      if (depthOn) {
        const physW = Math.max(1, Math.floor(vp.width * dpr));
        const physH = Math.max(1, Math.floor(vp.height * dpr));
        ensureDepthSize(physW, physH);

        rig.waterLayer.visible = false;
        renderer.setScissorTest(false);
        renderer.setRenderTarget(depthRT);
        renderer.clear(true, true, true);
        renderer.render(rig.opaqueScene, camera);

        renderer.setRenderTarget(null);
        renderer.setScissorTest(true);
        renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
        renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
        renderer.clear(true, true, true);
      }

      waterMat.uniforms.uCameraPos.value.copy(camera.position);
      waterMat.uniforms.uNear.value = camera.near;
      waterMat.uniforms.uFar.value = camera.far;
      waterMat.uniforms.uViewportRect.value.set(vp.x * dpr, vp.y * dpr, vp.width * dpr, vp.height * dpr);

      rig.waterLayer.visible = true;
      renderer.render(rig.fullScene, camera);
    },

    getStats(): RuntimeStats {
      const depthOn = Boolean(params.enableDepthFoam);
      const bwMb = depthOn ? (rtWidth * rtHeight * 4 * 2) / (1024 * 1024) : 0;
      return {
        passes: depthOn ? 2 : 1,
        drawCalls: depthOn ? 37 : 19,
        triangles: depthOn ? 52000 : 32000,
        activeRtCount: depthOn ? 1 : 0,
        estimatedRtBandwidthMb: Number(bwMb.toFixed(2)),
        shadowMapRes: null,
        note: depthOn
          ? `风之杖卡通水体 · 深度交互白环 (${rtWidth}×${rtHeight}) + ${params.dualLayerFoam ? '双层错位网纹' : '单层网纹'}`
          : '风之杖经典 0-RT 模式 · 纯双层错位卡通网纹 + 复合正弦海浪',
      };
    },

    dispose() {
      depthRT.dispose();
      foamWebTex.dispose();
      waterGeo.dispose();
      waterMat.dispose();
      rig.dispose();
    },
  };
}
