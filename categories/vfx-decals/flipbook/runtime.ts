import * as THREE from 'three';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import { createVfxArenaScene } from '@shared/scenes/vfx-arena';
import type { TechniqueControlDef, TechniqueRuntime } from '@shared/types/technique';
import mainUrl from '@shared/assets/explosion/explosion-main.webp?url';
import vertexShader from './core/flipbook.vert.glsl?raw';

const GRID = 8;
const FRAME_COUNT = GRID * GRID;
const FPS = 10;
const MOTION_SCALE = 0.02;

function loadAtlas(url: string, colorSpace: THREE.ColorSpace) {
  const map = new THREE.TextureLoader().load(url);
  map.colorSpace = colorSpace;
  map.generateMipmaps = false;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  return map;
}

// Both sides of a comparison can use the same GPU allocation.
let sharedMain: THREE.Texture | undefined;
let mainUsers = 0;

export function createExplosionRuntime(fragmentShader: string, motionUrl?: string): TechniqueRuntime {
  const rig = createVfxArenaScene();
  const main = sharedMain ??= loadAtlas(mainUrl, THREE.SRGBColorSpace);
  mainUsers++;
  const motion = motionUrl ? loadAtlas(motionUrl, THREE.NoColorSpace) : null;
  const material = createRawGLSL3Material({
    vertexShader,
    fragmentShader,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    uniforms: {
      uMain: { value: main },
      uGrid: { value: GRID },
      uFrame: { value: 0 },
      ...(motion && {
        uMotion: { value: motion },
        uMotionScale: { value: MOTION_SCALE },
        uShowMotion: { value: false },
      }),
    },
  });

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 7.8), material);
  quad.position.copy(rig.pedestalTop);
  quad.position.y += 1.05;
  rig.vfxLayer.add(quad);
  rig.wireframeTargets.push(material);

  const controls: TechniqueControlDef[] = [
    { key: 'fps', syncGroup: 'explosion', label: '播放帧率 / FPS', type: 'number', min: 1, max: 60, step: 1, defaultValue: FPS },
    { key: 'manual', syncGroup: 'explosion', label: '手动选帧 / Scrub', type: 'boolean', defaultValue: false },
    { key: 'frame', syncGroup: 'explosion', label: '手动帧位置 / Frame', type: 'number', min: 0, max: FRAME_COUNT - 1, step: 0.05, defaultValue: 8.5 },
  ];
  if (motion) {
    controls.push(
      { key: 'motionScale', label: '运动向量缩放 / MV scale', type: 'number', min: 0, max: 0.1, step: 0.001, defaultValue: MOTION_SCALE },
      { key: 'showMotion', label: '显示运动向量 / Show RG', type: 'boolean', defaultValue: false },
    );
  }
  const params = Object.fromEntries(controls.map(c => [c.key, c.defaultValue]));
  let drawCalls = 0;
  let triangles = 0;

  return {
    id: motion ? 'vfx-decals/flipbook-motion-vector' : 'vfx-decals/flipbook',
    auxiliary: [rig.opaqueGroup],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) {
      params[key] = value;
    },
    update(elapsed, constraints) {
      rig.syncFrame(elapsed, constraints);
      // Use the engine clock for both viewports, including pause and resume.
      const frame = params.manual ? Number(params.frame) : (elapsed * Number(params.fps)) % FRAME_COUNT;
      material.uniforms.uFrame.value = motion ? Math.min(frame, FRAME_COUNT - 1) : Math.floor(frame);
      if (motion) {
        material.uniforms.uMotionScale.value = Number(params.motionScale);
        material.uniforms.uShowMotion.value = params.showMotion;
      }
      quad.visible = !!main.image && (!motion || !!motion.image);
    },
    prepareFrame() {},
    renderViewport(renderer, camera) {
      renderer.render(rig.scene, camera);
      drawCalls = renderer.info.render.calls;
      triangles = renderer.info.render.triangles;
    },
    getStats() {
      return { passes: 1, drawCalls, triangles, activeRtCount: 0, estimatedRtBandwidthMb: 0, shadowMapRes: null };
    },
    dispose() {
      if (--mainUsers === 0) {
        main.dispose();
        sharedMain = undefined;
      }
      motion?.dispose();
      quad.geometry.dispose();
      material.dispose();
      rig.dispose();
    },
  };
}
