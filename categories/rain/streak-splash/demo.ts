import * as THREE from 'three';
import { fallingControls, makeRain, shader } from '../runtime';
import vertex from './core/drops.vert.glsl?raw';
import fragment from './core/drops.frag.glsl?raw';

export function createDrops() {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const material = shader(vertex, fragment, {
    uTime: { value: 0 },
    uWind: { value: 0 },
    uAir: { value: true },
    uSplash: { value: true },
    uLength: { value: 1 },
    uBounce: { value: 1 },
  });
  material.transparent = true;
  material.depthWrite = false;
  material.blending = THREE.AdditiveBlending;
  material.side = THREE.DoubleSide;
  material.forceSinglePass = true;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}

export function createRuntime() {
  const mesh = createDrops();
  return makeRain({ id: 'streak-splash', mesh }, [
    ...fallingControls,
    {
      key: 'length',
      label: '雨丝长度 / Trail',
      type: 'number',
      min: 0.15,
      max: 1.75,
      step: 0.05,
      defaultValue: 0.85,
    },
    { key: 'bounce', label: '飞溅高度 / Bounce', type: 'number', min: 0, max: 2, step: 0.05, defaultValue: 1 },
  ]);
}
