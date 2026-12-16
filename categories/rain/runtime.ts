import * as THREE from 'three';
import { computeLightDirection } from '@shared/harness/shader-utils';
import type { TechniqueControlDef, TechniqueRuntime } from '@shared/types/technique';
import { makeCourt } from './court';
import stoneVert from './wet-pavement/core/stone.vert.glsl?raw';
import stoneFrag from './wet-pavement/core/stone.frag.glsl?raw';

export const density: TechniqueControlDef = {
  key: 'density',
  label: '雨量 / Density',
  type: 'number',
  min: 0,
  max: 1,
  step: 0.01,
  defaultValue: 0.72,
  syncGroup: 'rain',
};
export const fallingControls: TechniqueControlDef[] = [
  density,
  {
    key: 'wind',
    label: '横风 / Wind',
    type: 'number',
    min: -5,
    max: 5,
    step: 0.1,
    defaultValue: 2.1,
    syncGroup: 'rain',
  },
  { key: 'air', label: '空中雨丝 / Streaks', type: 'boolean', defaultValue: true, syncGroup: 'rain' },
  { key: 'splash', label: '落地水花 / Splashes', type: 'boolean', defaultValue: true, syncGroup: 'rain' },
];
export function shader(vert: string, frag: string, uniforms: Record<string, THREE.IUniform>) {
  const strip = (s: string) => s.replace(/^#version 300 es\s*/, '');
  return new THREE.RawShaderMaterial({
    vertexShader: strip(vert),
    fragmentShader: strip(frag),
    glslVersion: THREE.GLSL3,
    uniforms,
  });
}
type Layer =
  | { id: 'streak-splash'; mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial> }
  | { id: 'wet-pavement' }
  | { id: 'pixel-rain'; mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.RawShaderMaterial> };

export function makeRain(layer: Layer, controls: TechniqueControlDef[]): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = Object.fromEntries(
    controls.map((c) => [c.key, c.defaultValue]),
  );
  const scene = new THREE.Scene();
  const light = new THREE.Vector3();
  const court = makeCourt(light);
  const mirror = new THREE.WebGLRenderTarget(1, 1);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(154, 154).rotateX(-Math.PI / 2),
    shader(stoneVert, stoneFrag, {
      uReflection: { value: mirror.texture },
      uTime: { value: 0 },
      uLight: { value: light },
      uView: { value: 0 },
      uWet: { value: 0.77 },
      uRipple: { value: 0 },
      uDensity: { value: 0 },
      uIsolated: { value: false },
    }),
  );
  scene.add(court.group, floor);
  const post = new THREE.Scene();
  const low =
    layer.id === 'pixel-rain'
      ? new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
      : null;
  if (layer.id === 'pixel-rain') {
    post.add(layer.mesh);
    layer.mesh.material.uniforms.uScene.value = low!.texture;
  } else if (layer.id === 'streak-splash') scene.add(layer.mesh);
  let isolated = false,
    mb = 0;
  return {
    id: `rain/${layer.id}`,
    auxiliary:
      layer.id === 'pixel-rain' ? [] : layer.id === 'streak-splash' ? [court.group, floor] : [court.group],
    inputScenes: low ? [court.mirror, scene] : undefined,
    setCoreOnly(value) {
      isolated = value;
    },
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) {
      params[key] = value;
    },
    prepareFrame() {},
    update(time, c) {
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, light);
      court.mat.wireframe = floor.material.wireframe = c.showWireframe;
      const ground = floor.material.uniforms;
      ground.uTime.value = time;
      ground.uIsolated.value = isolated && !low;
      ground.uReflection.value = isolated && !low ? null : mirror.texture;
      if (layer.id === 'wet-pavement') {
        ground.uRipple.value = params.ripple;
        ground.uDensity.value = params.density;
        ground.uView.value = Number(params.view);
        ground.uWet.value = params.wet;
        return;
      }
      const u = layer.mesh.material.uniforms;
      u.uTime.value = time;
      u.uWind.value = params.wind;
      u.uAir.value = params.air;
      u.uSplash.value = params.splash;
      if (layer.id === 'streak-splash') {
        const count = { low: 2400, medium: 5800, high: 9400 }[c.qualityTier];
        layer.mesh.geometry.instanceCount = 4 * Math.round(count * Number(params.density));
        layer.mesh.visible = !!(params.air || params.splash) && layer.mesh.geometry.instanceCount > 0;
        u.uLength.value = params.length;
        u.uBounce.value = params.bounce;
      } else {
        u.uDensity.value = params.density;
        u.uMist.value = params.mist;
      }
    },
    renderViewport(renderer, camera, vp, c) {
      const scale = { low: 0.33, medium: 0.5, high: 0.75 }[c.qualityTier];
      const h = low ? Number(params.rows) : Math.round(vp.height * renderer.getPixelRatio());
      const w = Math.max(1, Math.round(h * camera.aspect));
      mb = 0;
      if (!isolated || low) {
        mirror.setSize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
        court.height.value = mirror.height;
        renderer.setRenderTarget(mirror);
        renderer.clear();
        renderer.render(court.mirror, camera);
        mb = (mirror.width * mirror.height * 8) / 1048576;
      }
      court.height.value = h;
      if (low) {
        low.setSize(w, h);
        renderer.setRenderTarget(low);
        renderer.clear();
        renderer.render(scene, camera);
        mb = isolated ? 0 : mb + (w * h * 8) / 1048576;
      }
      // setRenderTarget(null) restores the engine's viewport and scissor, including curtain clipping.
      renderer.setRenderTarget(null);
      renderer.render(low ? post : scene, camera);
    },
    getStats() {
      // The frame profiler replaces these defaults with actual submissions in the lab.
      const drops = layer.id === 'streak-splash' && layer.mesh.visible ? layer.mesh.geometry.instanceCount : 0;
      const rt = isolated ? 0 : low ? 2 : 1;
      const base = isolated ? Number(layer.id !== 'streak-splash') : 7 + Number(!!low);
      return {
        passes: rt + 1,
        activeRtCount: rt,
        drawCalls: base + Number(drops > 0),
        triangles: 2 * drops + 2 * Number(base > 0) + (isolated ? 0 : 2 * court.triangles + 2 * Number(!!low)),
        estimatedRtBandwidthMb: mb,
        shadowMapRes: null,
      };
    },
    dispose() {
      if (layer.id !== 'wet-pavement') {
        layer.mesh.geometry.dispose();
        layer.mesh.material.dispose();
      }
      low?.dispose();
      mirror.dispose();
      floor.geometry.dispose();
      floor.material.dispose();
      court.dispose();
    },
  };
}
