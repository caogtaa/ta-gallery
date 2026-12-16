import { heightHit, pointerNdc } from '@shared/harness/surface-pointer';
import { evaluateValleyHeight } from '@shared/scenes/fog-valley';
import * as THREE from 'three';
import type { ViewportRect } from '@shared/types/technique';

/** Queue only pointer coordinates. Resolve the hit with the current side's camera and scissor. */
export function createFogPointer() {
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let bound = false;
  let press: PointerEvent | null = null;
  let hover: PointerEvent | null = null;
  let tap: PointerEvent | null = null;
  const point = new THREE.Vector2();
  const caster = new THREE.Raycaster();
  const bounds = new THREE.Box3(new THREE.Vector3(-15, -1, -19), new THREE.Vector3(15, 20, 11));
  const guideHeight = (x: number, z: number) => Math.max(evaluateValleyHeight(x, z) + 1.15, -0.55);

  function bind(canvas: HTMLCanvasElement) {
    bound = true;
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (press && Math.hypot(press.clientX - e.clientX, press.clientY - e.clientY) >= 5) press = null;
        hover = e.buttons === 0 && e.pointerType !== 'touch' ? e : null;
      },
      options,
    );
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        press = e.isPrimary && e.button === 0 ? e : null;
        hover = null;
      },
      options,
    );
    canvas.addEventListener(
      'pointerup',
      (e) => {
        if (
          press?.pointerId === e.pointerId &&
          Math.hypot(press.clientX - e.clientX, press.clientY - e.clientY) < 5
        ) {
          tap = e;
        }
        press = null;
      },
      options,
    );
    canvas.addEventListener(
      'pointercancel',
      () => {
        press = hover = null;
      },
      options,
    );
    canvas.addEventListener(
      'pointerleave',
      () => {
        hover = null;
      },
      options,
    );
  }

  return {
    read(canvas: HTMLCanvasElement, camera: THREE.Camera, rect: ViewportRect) {
      if (!bound) bind(canvas);
      const event = tap ?? hover;
      const burst = !!tap;
      tap = null;
      if (!event) return null;
      if (!pointerNdc(event, canvas, rect, point)) return null;
      caster.setFromCamera(point, camera);
      const hit = heightHit(caster.ray, bounds, guideHeight, 0.15);
      if (!hit) return null;
      return { x: hit.x, z: hit.z, burst };
    },
    dispose: () => listeners.abort(),
  };
}
