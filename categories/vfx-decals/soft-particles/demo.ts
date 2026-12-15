import * as THREE from 'three';
import { createVfxArenaScene, createVfxPrepassTarget } from '@shared/scenes/vfx-arena';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import vertSrc from './core/soft-particles.vert.glsl?raw';
import fragSrc from './core/soft-particles.frag.glsl?raw';

function hash1(i: number, seed: number): number {
  const n = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Build 54 large volumetric smoke/mist billboards intentionally intersecting the stepped altar & pillars! */
function buildSoftParticleGeometry(): THREE.InstancedBufferGeometry {
  const corners = new Float32Array([
    -0.5, -0.5,
     0.5, -0.5,
     0.5,  0.5,
    -0.5,  0.5,
  ]);
  const indices = [0, 1, 2, 0, 2, 3];

  const count = 54;
  const origins = new Float32Array(count * 4);
  const props = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    let x: number;
    let y: number;
    let z: number;
    let radius: number;
    let tintMix: number;

    if (i < 20) {
      // Warm forge smoke billowing directly out of the central brazier & overlapping the top dais steps
      const a = (i / 20) * Math.PI * 2 + hash1(i, 1.3) * 0.5;
      const r = 0.25 + hash1(i, 2.7) * 1.1;
      x = Math.cos(a) * r;
      y = 0.65 + hash1(i, 3.1) * 0.45;
      z = -0.6 + Math.sin(a) * r;
      radius = 1.25 + hash1(i, 4.9) * 0.65;
      tintMix = 0.08 + hash1(i, 5.5) * 0.18;
    } else if (i < 40) {
      // Cool arcane ground-hugging mist slicing right across the 3-tier altar stairs (DRAMATIC hard-cut contrast!)
      const a = ((i - 20) / 20) * Math.PI * 2 + hash1(i, 6.2) * 0.4;
      const r = 2.05 + hash1(i, 7.1) * 1.65;
      x = Math.cos(a) * r;
      y = 0.08 + hash1(i, 8.3) * 0.32;
      z = -0.4 + Math.sin(a) * r * 0.85;
      radius = 1.45 + hash1(i, 9.7) * 0.65;
      tintMix = 0.78 + hash1(i, 10.4) * 0.22;
    } else {
      // Swirling mist hugging the two foreground pillars at (-3.15, 1.85) and (+3.15, 1.85)
      const side = (i & 1) === 0 ? -1 : 1;
      x = side * 3.15 + (hash1(i, 11.2) - 0.5) * 1.2;
      y = 0.25 + hash1(i, 12.1) * 0.9;
      z = 1.85 + (hash1(i, 13.7) - 0.5) * 1.1;
      radius = 1.35 + hash1(i, 14.3) * 0.55;
      tintMix = 0.65 + hash1(i, 15.8) * 0.35;
    }

    origins[i * 4 + 0] = x;
    origins[i * 4 + 1] = y;
    origins[i * 4 + 2] = z;
    origins[i * 4 + 3] = hash1(i, 17.1);

    props[i * 4 + 0] = radius;
    props[i * 4 + 1] = 0.075 + hash1(i, 19.3) * 0.065;
    props[i * 4 + 2] = (hash1(i, 21.7) - 0.5) * 0.7;
    props[i * 4 + 3] = tintMix;
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
  geo.setAttribute('aInstanceOrigin', new THREE.InstancedBufferAttribute(origins, 4));
  geo.setAttribute('aInstanceProps', new THREE.InstancedBufferAttribute(props, 4));
  geo.setIndex(indices);
  geo.instanceCount = count;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 12);
  return geo;
}

export function createSoftParticlesRuntime(): TechniqueRuntime {
  const rig = createVfxArenaScene();
  const particleGeo = buildSoftParticleGeometry();

  let depthRT = createVfxPrepassTarget(512, 512);
  let rtWidth = 512;
  let rtHeight = 512;

  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const camFwd = new THREE.Vector3();

  const particleMat = createRawGLSL3Material({
    vertexShader: vertSrc,
    fragmentShader: fragSrc,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    uniforms: {
      uNoiseTex: { value: rig.vfxNoiseTex },
      uSceneDepth: { value: depthRT.depthTexture },
      uViewportRect: { value: new THREE.Vector4(0, 0, 512, 512) },
      uCamRight: { value: camRight },
      uCamUp: { value: camUp },
      uNear: { value: 0.25 },
      uFar: { value: 220.0 },
      uTime: { value: 0 },
      uSoftDistance: { value: 1.35 },
      uOpacity: { value: 0.78 },
      uFadeMode: { value: 2 },
      uShowOverdraw: { value: 0 },
    },
  });

  const particleMesh = new THREE.Mesh(particleGeo, particleMat);
  particleMesh.frustumCulled = false;
  particleMesh.renderOrder = 12;
  rig.vfxLayer.add(particleMesh);
  rig.wireframeTargets.push(particleMat);

  const params: Record<string, number | boolean | string> = {
    fadeMode: 'scurve',
    softDistance: 1.35,
    particleOpacity: 0.78,
    showOverdraw: false,
  };

  let currentQuality: GlobalConstraints['qualityTier'] = 'medium';

  const ensureDepthSize = (w: number, h: number) => {
    const scale = currentQuality === 'low' ? 0.5 : currentQuality === 'high' ? 1.0 : 0.75;
    const tw = Math.max(64, Math.floor(w * scale));
    const th = Math.max(64, Math.floor(h * scale));
    if (tw !== rtWidth || th !== rtHeight) {
      depthRT.dispose();
      depthRT = createVfxPrepassTarget(tw, th);
      rtWidth = tw;
      rtHeight = th;
      particleMat.uniforms.uSceneDepth.value = depthRT.depthTexture;
    }
  };

  return {
    id: 'vfx-decals/soft-particles',
    auxiliary: [rig.opaqueGroup],
    inputScenes: [rig.scene],

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'fadeMode',
          label: '深度软化模式 (切换对比硬切穿帮!)',
          type: 'select',
          options: [
            { label: 'NVIDIA S-Curve 软粒子 (C1 平滑)', value: 'scurve' },
            { label: '线性深度淡出 (Linear Soft Fade)', value: 'linear' },
            { label: '传统硬切粒子 (0-RT 暴露穿帮硬边!)', value: 'hard' },
          ],
          defaultValue: 'scurve',
        },
        { key: 'softDistance', label: '软化过渡厚度 (m)', type: 'number', min: 0.2, max: 2.6, step: 0.05, defaultValue: 1.35 },
        { key: 'particleOpacity', label: '烟雾透明度', type: 'number', min: 0.25, max: 1.0, step: 0.05, defaultValue: 0.78 },
        { key: 'showOverdraw', label: 'Overdraw 叠加层数热力图', type: 'boolean', defaultValue: false },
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
      rig.syncFrame(elapsedSeconds, constraints);

      const overdraw = Boolean(params.showOverdraw);
      rig.opaqueGroup.visible = !overdraw;
      particleMat.blending = overdraw ? THREE.AdditiveBlending : THREE.NormalBlending;
      particleMat.depthTest = !overdraw;

      const modeIdx = params.fadeMode === 'hard' ? 0 : params.fadeMode === 'linear' ? 1 : 2;
      particleMat.uniforms.uTime.value = elapsedSeconds;
      particleMat.uniforms.uSoftDistance.value = Number(params.softDistance);
      particleMat.uniforms.uOpacity.value = Number(params.particleOpacity);
      particleMat.uniforms.uFadeMode.value = modeIdx;
      particleMat.uniforms.uShowOverdraw.value = overdraw ? 1 : 0;
    },

    prepareFrame() {
      // Depth prepass runs inside renderViewport to match Single / Split / Side-by-Side aspect accurately.
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const dpr = renderer.getPixelRatio();
      const overdraw = Boolean(params.showOverdraw);
      const needsDepth = params.fadeMode !== 'hard' && !overdraw;

      camera.updateMatrixWorld();
      camera.matrixWorld.extractBasis(camRight, camUp, camFwd);
      particleMat.uniforms.uNear.value = camera.near;
      particleMat.uniforms.uFar.value = camera.far;
      particleMat.uniforms.uViewportRect.value.set(vp.x * dpr, vp.y * dpr, vp.width * dpr, vp.height * dpr);

      if (needsDepth) {
        const physW = Math.max(1, Math.floor(vp.width * dpr));
        const physH = Math.max(1, Math.floor(vp.height * dpr));
        ensureDepthSize(physW, physH);

        rig.vfxLayer.visible = false;
        renderer.setScissorTest(false);
        renderer.setRenderTarget(depthRT);
        renderer.clear(true, true, true);
        renderer.render(rig.scene, camera);

        renderer.setRenderTarget(null);
        renderer.setScissorTest(true);
        renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
        renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
        renderer.clear(true, true, true);
      } else if (overdraw) {
        renderer.setClearColor(new THREE.Color(0x05070c), 1.0);
        renderer.clear(true, true, false);
        renderer.setClearColor(new THREE.Color('#131722'), 1.0);
      }

      rig.vfxLayer.visible = true;
      renderer.render(rig.scene, camera);
    },

    getStats(): RuntimeStats {
      const needsDepth = params.fadeMode !== 'hard' && !params.showOverdraw;
      const bwMb = needsDepth ? (rtWidth * rtHeight * 4 * 2) / (1024 * 1024) : 0;
      const label =
        params.showOverdraw
          ? 'Overdraw 热力图（亮橙/白区表示高倍透明重叠！）'
          : params.fadeMode === 'hard'
            ? '传统 0-RT 硬切粒子（观察台阶与柱体处的硬折痕）'
            : `深度软粒子 (${rtWidth}×${rtHeight}) · ${params.fadeMode === 'scurve' ? 'NVIDIA S-Curve' : 'Linear Fade'}`;
      return {
        passes: needsDepth ? 2 : 1,
        drawCalls: needsDepth ? 45 : 23,
        triangles: 2800,
        activeRtCount: needsDepth ? 1 : 0,
        estimatedRtBandwidthMb: Number(bwMb.toFixed(2)),
        shadowMapRes: null,
        note: label,
      };
    },

    dispose() {
      depthRT.dispose();
      particleGeo.dispose();
      particleMat.dispose();
      rig.dispose();
    },
  };
}
