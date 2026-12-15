import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  bakeGalleryEnvironmentCube,
  buildGiGalleryScene,
  GI_PROBE_POS,
  GI_ROOM_MAX,
  GI_ROOM_MIN,
} from '@shared/scenes/gi-gallery';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import vertSrc from './core/box-cubemap.vert.glsl?raw';
import fragSrc from './core/box-cubemap.frag.glsl?raw';

export function createBoxProjectedCubemapRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c1018');

  const params: Record<string, number | boolean | string> = {
    boxProjection: true,
    reflIntensity: 1.05,
    debugReflOnly: false,
  };

  let envCubeRT: THREE.WebGLCubeRenderTarget | null = null;
  let lastBakedAz = 9999;
  let lastBakedEl = 9999;

  const materials: THREE.RawShaderMaterial[] = [];

  const gallery = buildGiGalleryScene(({ baseColor, roughness, metalness, emissive, isFloor }) => {
    const mat = createRawGLSL3Material({
      vertexShader: vertSrc,
      fragmentShader: fragSrc,
      uniforms: {
        uEnvCube: { value: null },
        uFloorTex: { value: null },
        uCameraPos: { value: new THREE.Vector3() },
        uLightDir: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
        uBaseColor: { value: baseColor.clone() },
        uEmissive: { value: emissive.clone() },
        uRoughness: { value: roughness },
        uMetalness: { value: metalness },
        uIsFloor: { value: isFloor ? 1 : 0 },
        uProbePos: { value: GI_PROBE_POS.clone() },
        uBoxMin: { value: GI_ROOM_MIN.clone() },
        uBoxMax: { value: GI_ROOM_MAX.clone() },
        uMaxMip: { value: 6.0 },
        uReflIntensity: { value: 1.05 },
        uBoxProjection: { value: 1 },
        uDebugReflOnly: { value: 0 },
      },
    });
    materials.push(mat);
    return mat;
  });

  for (const m of materials) {
    m.uniforms.uFloorTex.value = gallery.floorTileTex;
  }
  scene.add(gallery.group);

  let latestLightDir = new THREE.Vector3(0.5, 0.7, 0.5).normalize();

  return {
    id: 'gi-reflections/box-projected-cubemap',
    auxiliary: gallery.auxiliary,

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'boxProjection', label: '启用盒投影视差校正 (关闭对照无限远)', type: 'boolean', defaultValue: true },
        { key: 'reflIntensity', label: '环境反射强度', type: 'number', min: 0.2, max: 2.0, step: 0.05, defaultValue: 1.05 },
        { key: 'debugReflOnly', label: '仅显示反射通道 (诊断对齐)', type: 'boolean', defaultValue: false },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const { lightDir } = gallery.updateDynamicObjects(elapsedSeconds, constraints);
      latestLightDir.copy(lightDir);

      for (const m of materials) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.uniforms.uReflIntensity.value = Number(params.reflIntensity);
        m.uniforms.uBoxProjection.value = params.boxProjection ? 1 : 0;
        m.uniforms.uDebugReflOnly.value = params.debugReflOnly ? 1 : 0;
      }
    },

    prepareFrame(renderer: THREE.WebGLRenderer, constraints: GlobalConstraints) {
      // Bake room cubemap once on startup (or rebake if user drags sun lighting sliders)
      if (!envCubeRT || lastBakedAz !== constraints.lightAzimuthDeg || lastBakedEl !== constraints.lightElevationDeg) {
        envCubeRT?.dispose();
        envCubeRT = bakeGalleryEnvironmentCube(renderer, latestLightDir, 128);
        lastBakedAz = constraints.lightAzimuthDeg;
        lastBakedEl = constraints.lightElevationDeg;
        for (const m of materials) {
          m.uniforms.uEnvCube.value = envCubeRT.texture;
        }
      }
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, _vp: ViewportRect) {
      for (const m of materials) {
        m.uniforms.uCameraPos.value.copy(camera.position);
      }
      renderer.render(scene, camera);
    },

    getStats(): RuntimeStats {
      return {
        passes: 1,
        drawCalls: gallery.objects.length,
        triangles: 14800,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: params.boxProjection
          ? '0 额外运行时 Pass · 128² 盒投影视差校正 CubeMap'
          : '对照组：无限远 CubeMap（注意地板墙角倒影浮空错位）',
      };
    },

    dispose() {
      envCubeRT?.dispose();
      gallery.dispose();
    },
  };
}
