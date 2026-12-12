import { createExplosionRuntime } from '../flipbook/runtime';
import fragmentShader from './core/flipbook-mv.frag.glsl?raw';
import motionUrl from './assets/explosion-mv.webp?url';

export function createFlipbookMotionVectorRuntime() {
  return createExplosionRuntime(fragmentShader, motionUrl);
}
