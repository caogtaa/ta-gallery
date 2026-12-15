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
import vertSrc from './core/heat-distortion.vert.glsl?raw';
import fragSrc from './core/heat-distortion.frag.glsl?raw';

export function createHeatRefractionDistortionRuntime(): TechniqueRuntime {
  const rig = createVfxArenaScene();

  let prepassRT = createVfxPrepassTarget(512, 512);
  let rtWidth = 512;
  let rtHeight = 512;

  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const camFwd = new THREE.Vector3();

  const quadGeo = new THREE.PlaneGeometry(1, 1);

  const makeDistortMat = (shapeType: number, anchor: THREE.Vector3, size: THREE.Vector2) =>
    createRawGLSL3Material({
      vertexShader: vertSrc,
      fragmentShader: fragSrc,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      uniforms: {
        uSceneColor: { value: prepassRT.texture },
        uSceneDepth: { value: prepassRT.depthTexture },
        uNoiseTex: { value: rig.vfxNoiseTex },
        uViewportRect: { value: new THREE.Vector4(0, 0, 512, 512) },
        uCamRight: { value: camRight },
        uCamUp: { value: camUp },
        uAnchorPos: { value: anchor },
        uSize: { value: size },
        uBillboard: { value: 1 },
        uNear: { value: 0.25 },
        uFar: { value: 220.0 },
        uTime: { value: 0 },
        uDistortStrength: { value: 1.05 },
        uChromaticDispersion: { value: 0.72 },
        uPulsePhase: { value: 0.42 },
        uShapeType: { value: shapeType },
        uDepthGuard: { value: 1 },
        uShowDebugVector: { value: 0 },
      },
    });

  // 1. Rising heat haze plume directly behind the two foreground columns (great Foreground Depth Guard test!)
  const heatMat = makeDistortMat(0, new THREE.Vector3(0, 2.75, -0.6), new THREE.Vector2(5.4, 4.4));
  // 2. Pulsing arcane shockwave distortion ring bursting outward over the altar
  const shockMat = makeDistortMat(1, new THREE.Vector3(0, 2.15, -0.4), new THREE.Vector2(7.6, 7.6));

  const heatMesh = new THREE.Mesh(quadGeo, heatMat);
  const shockMesh = new THREE.Mesh(quadGeo, shockMat);
  heatMesh.frustumCulled = shockMesh.frustumCulled = false;
  heatMesh.renderOrder = 14;
  shockMesh.renderOrder = 16;
  rig.vfxLayer.add(heatMesh, shockMesh);
  rig.wireframeTargets.push(heatMat, shockMat);

  const params: Record<string, number | boolean | string> = {
    effectMode: 'both',
    foregroundDepthGuard: true,
    distortionStrength: 1.05,
    chromaticDispersion: 0.72,
    showDistortMask: false,
  };

  let currentQuality: GlobalConstraints['qualityTier'] = 'medium';

  const ensurePrepassSize = (w: number, h: number) => {
    // Low/Medium use 0.5x (2x Bilinear Opaque Downsampling = 75% bandwidth reduction!)
    const scale = currentQuality === 'low' ? 0.5 : currentQuality === 'high' ? 1.0 : 0.75;
    const tw = Math.max(64, Math.floor(w * scale));
    const th = Math.max(64, Math.floor(h * scale));
    if (tw !== rtWidth || th !== rtHeight) {
      prepassRT.dispose();
      prepassRT = createVfxPrepassTarget(tw, th);
      rtWidth = tw;
      rtHeight = th;
      heatMat.uniforms.uSceneColor.value = prepassRT.texture;
      heatMat.uniforms.uSceneDepth.value = prepassRT.depthTexture;
      shockMat.uniforms.uSceneColor.value = prepassRT.texture;
      shockMat.uniforms.uSceneDepth.value = prepassRT.depthTexture;
    }
  };

  return {
    id: 'vfx-decals/heat-refraction-distortion',
    auxiliary: [rig.opaqueGroup],
    inputScenes: [rig.scene],

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'effectMode',
          label: '扭曲特效组合',
          type: 'select',
          options: [
            { label: '熔炉热浪羽流 + 脉冲冲击波环', value: 'both' },
            { label: '仅熔炉热浪上升羽流', value: 'heat' },
            { label: '仅环形冲击波色散', value: 'shockwave' },
          ],
          defaultValue: 'both',
        },
        { key: 'foregroundDepthGuard', label: '前景深度防漏色校验 (关=前景柱体拖影!)', type: 'boolean', defaultValue: true },
        { key: 'distortionStrength', label: '屏幕折射扭曲强度', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.05 },
        { key: 'chromaticDispersion', label: '冲击波 RGB 色散强度', type: 'number', min: 0.0, max: 1.6, step: 0.05, defaultValue: 0.72 },
        { key: 'showDistortMask', label: '显示屏幕 UV 偏移矢量调试图', type: 'boolean', defaultValue: false },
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

      heatMesh.visible = params.effectMode !== 'shockwave';
      shockMesh.visible = params.effectMode !== 'heat';

      const str = Number(params.distortionStrength);
      const disp = Number(params.chromaticDispersion);
      const guard = params.foregroundDepthGuard ? 1 : 0;
      const dbg = params.showDistortMask ? 1 : 0;
      const pulse = (elapsedSeconds * 0.48 + 0.36) % 1.0;

      for (const m of [heatMat, shockMat]) {
        m.uniforms.uTime.value = elapsedSeconds;
        m.uniforms.uDistortStrength.value = str;
        m.uniforms.uChromaticDispersion.value = disp;
        m.uniforms.uDepthGuard.value = guard;
        m.uniforms.uShowDebugVector.value = dbg;
      }
      shockMat.uniforms.uPulsePhase.value = pulse;
    },

    prepareFrame() {
      // Runs inside renderViewport so prepass matches Single / Split / Side-by-Side exact viewport aspect.
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const dpr = renderer.getPixelRatio();
      const physW = Math.max(1, Math.floor(vp.width * dpr));
      const physH = Math.max(1, Math.floor(vp.height * dpr));
      ensurePrepassSize(physW, physH);

      camera.updateMatrixWorld();
      camera.matrixWorld.extractBasis(camRight, camUp, camFwd);

      // Pass 1: Capture Opaque Scene Color + Hardware Depth (with distortion VFX hidden!)
      rig.vfxLayer.visible = false;
      renderer.setScissorTest(false);
      renderer.setRenderTarget(prepassRT);
      renderer.clear(true, true, true);
      renderer.render(rig.scene, camera);

      // Pass 2: Render full scene + screen-space refractive heat haze & shockwave ring
      renderer.setRenderTarget(null);
      renderer.setScissorTest(true);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.clear(true, true, true);

      for (const m of [heatMat, shockMat]) {
        m.uniforms.uNear.value = camera.near;
        m.uniforms.uFar.value = camera.far;
        m.uniforms.uViewportRect.value.set(vp.x * dpr, vp.y * dpr, vp.width * dpr, vp.height * dpr);
      }

      rig.vfxLayer.visible = true;
      renderer.render(rig.scene, camera);
    },

    getStats(): RuntimeStats {
      const bwMb = ((rtWidth * rtHeight * 8) * 2) / (1024 * 1024);
      return {
        passes: 2,
        drawCalls: 46,
        triangles: 2700,
        activeRtCount: 1,
        estimatedRtBandwidthMb: Number(bwMb.toFixed(2)),
        shadowMapRes: null,
        note: `Opaque CopyColor+Depth (${rtWidth}×${rtHeight}) · ${params.foregroundDepthGuard ? '已开启前景防漏色' : '警告：关闭前景校验'}`,
      };
    },

    dispose() {
      prepassRT.dispose();
      quadGeo.dispose();
      heatMat.dispose();
      shockMat.dispose();
      rig.dispose();
    },
  };
}
