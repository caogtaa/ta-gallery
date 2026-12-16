import * as T from 'three';
import type { ViewportRect } from '../types/technique';

// The harness uses logical pixels with a bottom-left origin, independent of DPR.
export function pointerNdc(
  e: Pick<PointerEvent, 'clientX' | 'clientY'>,
  canvas: HTMLCanvasElement,
  v: ViewportRect,
  out: T.Vector2,
) {
  const b = canvas.getBoundingClientRect();
  if (!b.width || !b.height || !v.width || !v.height) return false;
  const x = ((e.clientX - b.left) * Math.max(1, Math.floor(b.width))) / b.width;
  const y = ((b.bottom - e.clientY) * Math.max(1, Math.floor(b.height))) / b.height;
  if (x < v.scissorX || x >= v.scissorX + v.scissorWidth || y < v.scissorY || y >= v.scissorY + v.scissorHeight)
    return false;
  out.set((2 * (x - v.x)) / v.width - 1, (2 * (y - v.y)) / v.height - 1);
  return true;
}

// Find the first crossing, including when a shallow ray crosses several ridges.
export function heightHit(ray: T.Ray, bounds: T.Box3, height: (x: number, z: number) => number, step: number) {
  const p = new T.Vector3();
  if (bounds.containsPoint(ray.origin)) p.copy(ray.origin);
  else if (!ray.intersectBox(bounds, p)) return null;
  let a = ray.origin.distanceTo(p),
    prev = p.y - height(p.x, p.z);
  const end = a + bounds.min.distanceTo(bounds.max);
  while (a < end) {
    let b = a + step;
    ray.at(b, p);
    const d = p.y - height(p.x, p.z);
    if (prev * d <= 0) {
      for (let i = 0; i < 14; i++) {
        const mid = (a + b) / 2;
        ray.at(mid, p);
        if ((p.y - height(p.x, p.z)) * prev <= 0) b = mid;
        else a = mid;
      }
      return bounds.containsPoint(p) ? p : null;
    }
    if (!bounds.containsPoint(p)) break;
    a = b;
    prev = d;
  }
  return null;
}

export function surfacePointer(
  enable: () => boolean,
  sample: (ray: T.Raycaster, first: boolean, ndc: T.Vector2, camera: T.PerspectiveCamera) => boolean,
) {
  const events = new AbortController(),
    options = { signal: events.signal, capture: true };
  const ray = new T.Raycaster(),
    point = new T.Vector2(),
    camera = new T.PerspectiveCamera();
  let canvas: HTMLCanvasElement | undefined,
    v: ViewportRect,
    drag = -1,
    valid = false;
  function move(e: PointerEvent) {
    if (drag !== e.pointerId || !canvas) return;
    const first = !valid;
    valid = false;
    if (!enable() || !(e.buttons & 1) || !pointerNdc(e, canvas, v, point)) return;
    ray.setFromCamera(point, camera);
    valid = sample(ray, first, point, camera);
  }
  function release() {
    const id = drag;
    drag = -1;
    valid = false;
    if (id >= 0 && canvas?.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  return {
    bind(el: HTMLCanvasElement, c: T.PerspectiveCamera, rect: ViewportRect) {
      camera.copy(c);
      v = rect;
      if (canvas) return;
      canvas = el;
      el.addEventListener(
        'pointerdown',
        (e) => {
          if (!e.isPrimary || e.button !== 0 || drag !== -1 || !enable() || !pointerNdc(e, el, v, point))
            return;
          e.stopImmediatePropagation();
          drag = e.pointerId;
          el.setPointerCapture(drag);
          move(e);
        },
        options,
      );
      el.addEventListener('pointermove', move, options);
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
        el.addEventListener(
          type,
          (e) => {
            if (e.pointerId === drag) release();
          },
          options,
        );
      window.addEventListener('blur', release, options);
      document.addEventListener('visibilitychange', release, options);
    },
    get active() {
      return valid && enable();
    },
    dispose() {
      release();
      events.abort();
    },
  };
}
