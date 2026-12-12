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
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.55);
  const hit = new THREE.Vector3();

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
      const bounds = canvas.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = bounds.bottom - event.clientY;
      if (
        x < rect.scissorX ||
        x >= rect.scissorX + rect.scissorWidth ||
        y < rect.scissorY ||
        y >= rect.scissorY + rect.scissorHeight
      )
        return null;
      point.set((2 * (x - rect.x)) / rect.width - 1, (2 * (y - rect.y)) / rect.height - 1);
      caster.setFromCamera(point, camera);
      if (!caster.ray.intersectPlane(plane, hit)) return null;
      if (Math.abs(hit.x) > 15 || Math.abs(hit.z + 4) > 15) return null;
      return { x: hit.x, z: hit.z, burst };
    },
    dispose: () => listeners.abort(),
  };
}
