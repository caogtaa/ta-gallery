import { createExplosionRuntime } from './runtime';
import fragmentShader from './core/flipbook.frag.glsl?raw';

export function createFlipbookRuntime() {
  return createExplosionRuntime(fragmentShader);
}
