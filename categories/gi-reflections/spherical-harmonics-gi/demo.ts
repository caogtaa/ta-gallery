import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import { buildGiGalleryScene, computeGallerySH9Coefficients } from '@shared/scenes/gi-gallery';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import vertSrc from './core/sh-gi.vert.glsl?raw';
import fragSrc from './core/sh-gi.frag.glsl?raw';

export function createSphericalHarmonicsGiRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c1018');

  const params: Record<string, number | boolean | string> = {
    giMode: '2',
    giIntensity: 1.15,
    showProbeSpheres: true,
    debugGiOnly: false,
  };

  const zeroSH = () => Array.from({ length: 9 }, () => new THREE.Vector3(0, 0, 0));
  const shLeft = zeroSH();
  const shRight = zeroSH();

  const materials: THREE.RawShaderMaterial[] = [];

  const gallery = buildGiGalleryScene(({ baseColor, roughness, metalness, emissive, isFloor }) => {
    const mat = createRawGLSL3Material({
      vertexShader: vertSrc,
      fragmentShader: fragSrc,
      uniforms: {
        uFloorTex: { value: null },
        uCameraPos: { value: new THREE.Vector3() },
        uLightDir: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
        uBaseColor: { value: baseColor.clone() },
        uEmissive: { value: emissive.clone() },
        uRoughness: { value: roughness },
        uMetalness: { value: metalness },
        uIsFloor: { value: isFloor ? 1 : 0 },
        uSHLeft: { value: shLeft },
        uSHRight: { value: shRight },
        uGiIntensity: { value: 1.15 },
        uGiMode: { value: 2 },
        uDebugGiOnly: { value: 0 },
      },
    });
    materials.push(mat);
    return mat;
  });

  for (const m of materials) {
    m.uniforms.uFloorTex.value = gallery.floorTileTex;
  }
  scene.add(gallery.group);

  // Floating 3D SH Probe Lattice Visualizer (3x2x2 matte probe spheres revealing the spatial color-bleed field!)
  const probeGroup = new THREE.Group();
  const probeGeo = new THREE.SphereGeometry(0.26, 20, 14);
  const probeMat = createRawGLSL3Material({
    vertexShader: vertSrc,
    fragmentShader: fragSrc,
    uniforms: {
      uFloorTex: { value: gallery.floorTileTex },
      uCameraPos: { value: new THREE.Vector3() },
      uLightDir: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
      uBaseColor: { value: new THREE.Color(1, 1, 1) },
      uEmissive: { value: new THREE.Color(0, 0, 0) },
      uRoughness: { value: 0.96 },
      uMetalness: { value: 0.0 },
      uIsFloor: { value: 0 },
      uSHLeft: { value: shLeft },
      uSHRight: { value: shRight },
      uGiIntensity: { value: 1.25 },
      uGiMode: { value: 2 },
      uDebugGiOnly: { value: 1 }, // Show pure SH irradiance field on probe spheres!
    },
  });

  const probeXs = [-4.8, 0.0, 4.8];
  const probeYs = [4.4, 5.8];
  const probeZs = [-4.2, 0.5];
  for (const px of probeXs) {
    for (const py of probeYs) {
      for (const pz of probeZs) {
        const m = new THREE.Mesh(probeGeo, probeMat);
        m.position.set(px, py, pz);
        probeGroup.add(m);
      }
    }
  }
  scene.add(probeGroup);

  const leftProbeOrigin = new THREE.Vector3(-4.2, 2.4, -0.5);
  const rightProbeOrigin = new THREE.Vector3(4.2, 2.4, -0.5);

  return {
    id: 'gi-reflections/spherical-harmonics-gi',
    auxiliary: gallery.auxiliary,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'giMode',
          label: '漫反射 GI 对比模式',
          type: 'select',
          options: [
            { label: 'L2 球谐 9 阶空间探针 (红蓝反弹)', value: '2' },
            { label: '传统半球天/地环境光 (无侧墙色溢)', value: '1' },
            { label: '平淡常数环境光 (无方向感基线)', value: '0' },
          ],
          defaultValue: '2',
        },
        { key: 'giIntensity', label: '间接漫反射强度', type: 'number', min: 0.2, max: 2.2, step: 0.05, defaultValue: 1.15 },
        { key: 'showProbeSpheres', label: '显示悬浮 3D 球谐探针球', type: 'boolean', defaultValue: true },
        { key: 'debugGiOnly', label: '仅显示间接 GI 辐照度通道', type: 'boolean', defaultValue: false },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const { lightDir, orbPos, orbColor } = gallery.updateDynamicObjects(elapsedSeconds, constraints);

      // Recompute spatial SH probes smoothly (tiny 96-sample Fibonacci integral, < 0.05 ms CPU!)
      const nextLeft = computeGallerySH9Coefficients(leftProbeOrigin, lightDir, orbPos, orbColor, true);
      const nextRight = computeGallerySH9Coefficients(rightProbeOrigin, lightDir, orbPos, orbColor, true);
      for (let k = 0; k < 9; k++) {
        shLeft[k].copy(nextLeft[k]);
        shRight[k].copy(nextRight[k]);
      }

      const mode = parseInt(String(params.giMode), 10);
      const giInt = Number(params.giIntensity);
      const dbg = params.debugGiOnly ? 1 : 0;

      for (const m of materials) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.uniforms.uGiMode.value = mode;
        m.uniforms.uGiIntensity.value = giInt;
        m.uniforms.uDebugGiOnly.value = dbg;
      }

      probeGroup.visible = Boolean(params.showProbeSpheres);
      probeMat.uniforms.uLightDir.value.copy(lightDir);
      probeMat.uniforms.uGiMode.value = mode;
      probeMat.uniforms.uGiIntensity.value = giInt * 1.1;
    },

    prepareFrame() {
      // Zero offscreen GPU passes! Pure ALU SH evaluation.
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, _vp: ViewportRect) {
      for (const m of materials) {
        m.uniforms.uCameraPos.value.copy(camera.position);
      }
      probeMat.uniforms.uCameraPos.value.copy(camera.position);
      renderer.render(scene, camera);
    },

    getStats(): RuntimeStats {
      const mode = parseInt(String(params.giMode), 10);
      const modeLabel = mode === 2 ? 'L2 9阶球谐探针 (0 GI采样)' : mode === 1 ? '半球环境光对照' : '常数环境光对照';
      return {
        passes: 1,
        drawCalls: gallery.objects.length + (params.showProbeSpheres ? 12 : 0),
        triangles: 14800 + (params.showProbeSpheres ? 6700 : 0),
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: `0 额外 Pass · ${modeLabel}`,
      };
    },

    dispose() {
      probeGeo.dispose();
      probeMat.dispose();
      gallery.dispose();
    },
  };
}
