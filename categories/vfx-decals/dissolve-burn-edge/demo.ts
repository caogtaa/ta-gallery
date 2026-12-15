import * as THREE from 'three';
import { createVfxArenaScene } from '@shared/scenes/vfx-arena';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import vertSrc from './core/dissolve-burn.vert.glsl?raw';
import fragSrc from './core/dissolve-burn.frag.glsl?raw';

export function createDissolveBurnEdgeRuntime(): TechniqueRuntime {
  const rig = createVfxArenaScene();

  // Ornate central dissolving arcane relic (TorusKnot + rotating outer rune ring) on pedestal
  const knotGeo = new THREE.TorusKnotGeometry(0.92, 0.29, 128, 24);
  const ringGeo = new THREE.TorusGeometry(1.62, 0.11, 16, 64);

  const dissolveMat = createRawGLSL3Material({
    vertexShader: vertSrc,
    fragmentShader: fragSrc,
    side: THREE.DoubleSide,
    depthWrite: true,
    depthTest: true,
    uniforms: {
      uNoiseTex: { value: rig.vfxNoiseTex },
      uCameraPos: { value: new THREE.Vector3() },
      uLightDir: { value: new THREE.Vector3(0.45, 0.67, 0.58).normalize() },
      uTime: { value: 0 },
      uDissolve: { value: 0.44 },
      uEdgeWidth: { value: 0.11 },
      uCharWidth: { value: 0.12 },
      uNoiseMode: { value: 3 },
      uEdgeTheme: { value: 0 },
    },
  });

  const relicGroup = new THREE.Group();
  relicGroup.position.set(0, 2.75, -0.6);

  const knotMesh = new THREE.Mesh(knotGeo, dissolveMat);
  const ringMesh = new THREE.Mesh(ringGeo, dissolveMat);
  ringMesh.rotation.x = Math.PI * 0.28;
  relicGroup.add(knotMesh, ringMesh);

  // Flanking guardian monolith shields so directional wipe & voronoi read across multiple silhouettes
  const shieldGeo = new THREE.BoxGeometry(0.95, 2.15, 0.28);
  const shieldL = new THREE.Mesh(shieldGeo, dissolveMat);
  shieldL.position.set(-2.35, 1.55, -1.65);
  shieldL.rotation.y = 0.42;
  const shieldR = new THREE.Mesh(shieldGeo, dissolveMat);
  shieldR.position.set(2.35, 1.55, -1.65);
  shieldR.rotation.y = -0.42;

  rig.vfxLayer.add(relicGroup, shieldL, shieldR);
  rig.wireframeTargets.push(dissolveMat);

  const params: Record<string, number | boolean | string> = {
    noiseMode: 'triplanar-fbm',
    edgeTheme: 'ember',
    autoCycle: true,
    dissolveProgress: 0.44,
    edgeWidth: 0.11,
    charWidth: 0.12,
  };

  let activeProgress = 0.44;

  return {
    id: 'vfx-decals/dissolve-burn-edge',
    auxiliary: [rig.opaqueGroup],

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'noiseMode',
          label: '溶解噪声与投影方式',
          type: 'select',
          options: [
            { label: '3D Triplanar fBM (零 UV 接缝)', value: 'triplanar-fbm' },
            { label: '方向性世界空间擦除 (Directional Wipe)', value: 'directional-wipe' },
            { label: 'Voronoi 细胞晶体崩解', value: 'voronoi' },
            { label: '2D UV fBM (1-Tap 最省但易露接缝)', value: 'uv-fbm' },
          ],
          defaultValue: 'triplanar-fbm',
        },
        {
          key: 'edgeTheme',
          label: '燃烧边发光色板',
          type: 'select',
          options: [
            { label: '熔岩灼烧 (Molten Ember)', value: 'ember' },
            { label: '奥术青焰 (Arcane Plasma)', value: 'arcane' },
            { label: '暗影蚀刻 (Shadow Void)', value: 'void' },
          ],
          defaultValue: 'ember',
        },
        { key: 'autoCycle', label: '自动往复燃烧循环 (关=手动控进度)', type: 'boolean', defaultValue: true },
        { key: 'dissolveProgress', label: '手动溶解进度', type: 'number', min: 0.0, max: 1.0, step: 0.01, defaultValue: 0.44 },
        { key: 'edgeWidth', label: 'HDR 燃烧发光边宽度', type: 'number', min: 0.02, max: 0.24, step: 0.01, defaultValue: 0.11 },
        { key: 'charWidth', label: '炭化焦黑过渡带宽度', type: 'number', min: 0.0, max: 0.24, step: 0.01, defaultValue: 0.12 },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const lightDir = rig.syncFrame(elapsedSeconds, constraints);
      dissolveMat.uniforms.uLightDir.value.copy(lightDir);
      dissolveMat.uniforms.uTime.value = elapsedSeconds;

      // Gentle levitation and slow rotation of the central relic
      relicGroup.position.y = 2.75 + Math.sin(elapsedSeconds * 1.4) * 0.12;
      knotMesh.rotation.y = elapsedSeconds * 0.35;
      ringMesh.rotation.z = -elapsedSeconds * 0.42;

      if (params.autoCycle) {
        // Ping-pong smoothly between 0.20 and 0.54 so sculpted silhouette + thick molten burn edges stay unmistakably clear
        activeProgress = 0.37 + 0.17 * Math.sin(elapsedSeconds * 0.72 - 1.1);
      } else {
        activeProgress = Number(params.dissolveProgress);
      }

      const noiseIdx =
        params.noiseMode === 'uv-fbm'
          ? 0
          : params.noiseMode === 'voronoi'
            ? 1
            : params.noiseMode === 'directional-wipe'
              ? 2
              : 3;
      const themeIdx = params.edgeTheme === 'arcane' ? 1 : params.edgeTheme === 'void' ? 2 : 0;

      dissolveMat.uniforms.uDissolve.value = activeProgress;
      dissolveMat.uniforms.uEdgeWidth.value = Number(params.edgeWidth);
      dissolveMat.uniforms.uCharWidth.value = Number(params.charWidth);
      dissolveMat.uniforms.uNoiseMode.value = noiseIdx;
      dissolveMat.uniforms.uEdgeTheme.value = themeIdx;
    },

    prepareFrame() {
      // Zero offscreen RT passes! Pure single-pass forward shader.
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, _vp: ViewportRect) {
      dissolveMat.uniforms.uCameraPos.value.copy(camera.position);
      rig.vfxLayer.visible = true;
      renderer.render(rig.scene, camera);
    },

    getStats(): RuntimeStats {
      const pct = Math.round(activeProgress * 100);
      return {
        passes: 1,
        drawCalls: 26,
        triangles: 11200,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: `0-RT 溶解 (${pct}%) · ${params.noiseMode} · 警告：含 discard 会触发 Late-ZS`,
      };
    },

    dispose() {
      knotGeo.dispose();
      ringGeo.dispose();
      shieldGeo.dispose();
      dissolveMat.dispose();
      rig.dispose();
    },
  };
}
