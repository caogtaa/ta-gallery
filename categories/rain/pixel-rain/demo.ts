import * as THREE from 'three';
import { fallingControls, makeRain, shader } from '../runtime';
import vertex from './core/rain.vert.glsl?raw';
import fragment from './core/rain.frag.glsl?raw';
export function createRuntime() {
  const material = shader(vertex, fragment, {
    uTime: { value: 0 },
    uWind: { value: 0 },
    uAir: { value: true },
    uSplash: { value: true },
    uDensity: { value: 0 },
    uMist: { value: 0 },
    uScene: { value: null },
  });
  material.depthTest = false;
  material.depthWrite = false;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  return makeRain({ id: 'pixel-rain', mesh }, [
    ...fallingControls,
    { key: 'mist', label: '雨雾 / Mist', type: 'number', min: 0, max: 1.5, step: 0.05, defaultValue: 0.65 },
    {
      key: 'rows',
      label: '像素高度 / Rows',
      type: 'select',
      defaultValue: '216',
      options: ['144', '216', '320'].map((value) => ({ value, label: value + ' px' })),
    },
  ]);
}
