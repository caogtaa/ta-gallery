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
import vertSrc from './core/screen-space-decal.vert.glsl?raw';
import fragSrc from './core/screen-space-decal.frag.glsl?raw';

/**
 * Generate a 256x256 procedural multi-channel Decal Atlas (0 KB binary assets):
 * - R: Intricate geometric Arcane Magic Seal (concentric rune circles, hexagram, radial ticks)
 * - G: Sharp radial blast impact fracture cracks
 * - B: Organic charred blast soot falloff
 */
function createDecalPatternTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size * 2.0 - 1.0;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size * 2.0 - 1.0;
      const r = Math.hypot(u, v);
      const ang = Math.atan2(v, u);

      // R: Arcane Magic Seal (rings + rotating triangles + radial runes)
      const ringOuter = Math.exp(-Math.pow((r - 0.84) / 0.028, 2.0));
      const ringMid   = Math.exp(-Math.pow((r - 0.64) / 0.022, 2.0));
      const ringInner = Math.exp(-Math.pow((r - 0.28) / 0.024, 2.0));

      // Inscribed 6-point star (two opposing equilateral triangles)
      const triDist = (aOff: number) => {
        const sector = ((ang + aOff + Math.PI * 4.0) % ((Math.PI * 2) / 3)) - Math.PI / 3;
        const d = r * Math.cos(sector);
        return Math.exp(-Math.pow((d - 0.36) / 0.026, 2.0)) * (r < 0.80 ? 1.0 : 0.0);
      };
      const star = Math.max(triDist(0), triDist(Math.PI));

      // Ring glyph notches between r=0.66 and r=0.82
      const glyphBand = r > 0.67 && r < 0.81 ? 1.0 : 0.0;
      const glyphPat =
        (Math.sin(ang * 18.0) > 0.25 ? 1.0 : 0.0) *
        (0.55 + 0.45 * Math.cos(ang * 36.0 + r * 28.0));
      const seal = THREE.MathUtils.clamp(
        Math.max(ringOuter, ringMid, ringInner, star * 0.92, glyphBand * glyphPat * 0.85),
        0,
        1
      );

      // G: Radial impact fracture cracks
      const crackWave =
        Math.abs(Math.sin(ang * 7.0 + Math.sin(r * 14.0) * 0.45)) *
        Math.abs(Math.sin(ang * 11.0 - r * 5.0 + 1.2));
      const crackLine = THREE.MathUtils.clamp(1.0 - crackWave * 8.5, 0, 1) * Math.exp(-r * 1.45);
      const centerCrater = Math.exp(-Math.pow(r / 0.22, 2.0));
      const cracks = THREE.MathUtils.clamp(Math.max(crackLine, centerCrater * 0.85), 0, 1);

      // B: Soft charred scorch soot cloud
      const sootNoise = 0.82 + 0.18 * Math.sin(ang * 5.0 + r * 8.0) * Math.cos(ang * 9.0 - r * 6.0);
      const soot = THREE.MathUtils.clamp(Math.exp(-Math.pow(r / 0.62, 2.2)) * sootNoise, 0, 1);

      const idx = (y * size + x) * 4;
      data[idx + 0] = Math.round(seal * 255);
      data[idx + 1] = Math.round(cracks * 255);
      data[idx + 2] = Math.round(soot * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface DecalEntry {
  mesh: THREE.Mesh;
  wireframe: THREE.LineSegments;
  mat: THREE.RawShaderMaterial;
  invModel: THREE.Matrix4;
  upAxis: THREE.Vector3;
}

export function createScreenSpaceDecalsRuntime(): TechniqueRuntime {
  const rig = createVfxArenaScene();
  const decalTex = createDecalPatternTexture(256);

  let depthRT = createVfxPrepassTarget(512, 512);
  let rtWidth = 512;
  let rtHeight = 512;

  const vpMatrix = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();

  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  const edgesGeo = new THREE.EdgesGeometry(unitBoxGeo);
  const wireMat = new THREE.LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.72 });

  const decals: DecalEntry[] = [];

  const addDecalProjector = (
    type: number,
    pos: [number, number, number],
    scale: [number, number, number],
    rotEuler: [number, number, number]
  ) => {
    const invModel = new THREE.Matrix4();
    const upAxis = new THREE.Vector3(0, 1, 0);
    const mat = createRawGLSL3Material({
      vertexShader: vertSrc,
      fragmentShader: fragSrc,
      side: THREE.BackSide, // BackSide + depthTest:false lets camera safely enter decal box without clipping!
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uSceneDepth: { value: depthRT.depthTexture },
        uDecalTex: { value: decalTex },
        uInvViewProj: { value: invViewProj },
        uInvDecalModel: { value: invModel },
        uDecalUpAxis: { value: upAxis },
        uViewportRect: { value: new THREE.Vector4(0, 0, 512, 512) },
        uTime: { value: 0 },
        uOpacity: { value: 0.94 },
        uAngleCutoff: { value: 0.42 },
        uDecalType: { value: type },
        uAngleFade: { value: 1 },
      },
    });

    const mesh = new THREE.Mesh(unitBoxGeo, mat);
    mesh.position.set(...pos);
    mesh.scale.set(...scale);
    mesh.rotation.set(...rotEuler);
    mesh.renderOrder = 20 + type;
    mesh.updateMatrixWorld(true);
    invModel.copy(mesh.matrixWorld).invert();
    upAxis.set(0, 1, 0).applyQuaternion(mesh.quaternion).normalize();

    const wireframe = new THREE.LineSegments(edgesGeo, wireMat);
    wireframe.position.copy(mesh.position);
    wireframe.scale.copy(mesh.scale);
    wireframe.rotation.copy(mesh.rotation);
    wireframe.renderOrder = 30;
    wireframe.visible = false;

    rig.vfxLayer.add(mesh, wireframe);
    decals.push({ mesh, wireframe, mat, invModel, upAxis });
  };

  // 1. Giant Rotating Arcane Seal wrapping seamlessly over the 3-tier stepped altar stairs & floor!
  addDecalProjector(0, [0.0, 0.72, 0.35], [5.4, 2.2, 5.4], [0, 0, 0]);
  // 2. Charred Blast Impact Crater wrapping over the front-left stone column plinth & courtyard floor corner!
  addDecalProjector(1, [-2.75, 0.45, 1.85], [2.9, 1.8, 2.9], [0, 0.35, 0]);
  // 3. Boss Combat AoE Warning Ring projecting cleanly across the sloped stone wedge & floor!
  addDecalProjector(2, [3.05, 0.42, -0.95], [3.4, 1.9, 3.4], [0, 0, 0]);

  const params: Record<string, number | boolean | string> = {
    angleStretchFade: true,
    angleCutoff: 0.42,
    showProxyBoxes: false,
    decalOpacity: 0.94,
  };

  let currentQuality: GlobalConstraints['qualityTier'] = 'medium';

  const ensureDepthSize = (w: number, h: number) => {
    const scale = currentQuality === 'low' ? 0.5 : currentQuality === 'high' ? 1.0 : 1.0;
    const tw = Math.max(64, Math.floor(w * scale));
    const th = Math.max(64, Math.floor(h * scale));
    if (tw !== rtWidth || th !== rtHeight) {
      depthRT.dispose();
      depthRT = createVfxPrepassTarget(tw, th);
      rtWidth = tw;
      rtHeight = th;
      for (const d of decals) {
        d.mat.uniforms.uSceneDepth.value = depthRT.depthTexture;
      }
    }
  };

  return {
    id: 'vfx-decals/screen-space-decals',
    auxiliary: [rig.opaqueGroup],
    inputScenes: [rig.scene],

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'angleStretchFade', label: '法线夹角防拉丝剔除 (关=暴露台阶竖壁条纹拉丝!)', type: 'boolean', defaultValue: true },
        { key: 'angleCutoff', label: '陡坡剔除夹角阈值 (|N·Up|)', type: 'number', min: 0.05, max: 0.75, step: 0.02, defaultValue: 0.42 },
        { key: 'showProxyBoxes', label: '显示贴花投影包围盒 (Unit Cube Proxy)', type: 'boolean', defaultValue: false },
        { key: 'decalOpacity', label: '贴花不透明度', type: 'number', min: 0.25, max: 1.0, step: 0.05, defaultValue: 0.94 },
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

      const fadeOn = params.angleStretchFade ? 1 : 0;
      const cutoff = Number(params.angleCutoff);
      const opacity = Number(params.decalOpacity);
      const showBox = Boolean(params.showProxyBoxes);

      for (const d of decals) {
        d.mat.uniforms.uTime.value = elapsedSeconds;
        d.mat.uniforms.uAngleFade.value = fadeOn;
        d.mat.uniforms.uAngleCutoff.value = cutoff;
        d.mat.uniforms.uOpacity.value = opacity;
        d.wireframe.visible = showBox;
      }
    },

    prepareFrame() {
      // Depth prepass runs inside renderViewport so aspect & camera match Split / Side-by-Side accurately.
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const dpr = renderer.getPixelRatio();
      const physW = Math.max(1, Math.floor(vp.width * dpr));
      const physH = Math.max(1, Math.floor(vp.height * dpr));
      ensureDepthSize(physW, physH);

      camera.updateMatrixWorld();
      vpMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(vpMatrix).invert();

      // Pass 1: Render opaque sanctum geometry into hardware DepthTexture (decals hidden)
      rig.vfxLayer.visible = false;
      renderer.setScissorTest(false);
      renderer.setRenderTarget(depthRT);
      renderer.clear(true, true, true);
      renderer.render(rig.scene, camera);

      // Pass 2: Render opaque scene + BackSide Depth-Reconstructed Screen-Space Decals!
      renderer.setRenderTarget(null);
      renderer.setScissorTest(true);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.clear(true, true, true);

      for (const d of decals) {
        d.mat.uniforms.uViewportRect.value.set(vp.x * dpr, vp.y * dpr, vp.width * dpr, vp.height * dpr);
      }

      rig.vfxLayer.visible = true;
      renderer.render(rig.scene, camera);
    },

    getStats(): RuntimeStats {
      const bwMb = ((rtWidth * rtHeight * 4) * 2) / (1024 * 1024);
      return {
        passes: 2,
        drawCalls: 48,
        triangles: 2760,
        activeRtCount: 1,
        estimatedRtBandwidthMb: Number(bwMb.toFixed(2)),
        shadowMapRes: null,
        note: `3× BackSide Depth Decals (${rtWidth}×${rtHeight}) · ${params.angleStretchFade ? 'dFdx/dFdy 防竖壁拉丝开启' : '关闭防拉丝（观察台阶竖面条纹）'}`,
      };
    },

    dispose() {
      depthRT.dispose();
      decalTex.dispose();
      unitBoxGeo.dispose();
      edgesGeo.dispose();
      wireMat.dispose();
      for (const d of decals) d.mat.dispose();
      rig.dispose();
    },
  };
}
