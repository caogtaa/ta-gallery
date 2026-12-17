import { MOUSE, Spherical, Vector3 } from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const directions = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE']);

export function moveCamera(
  controls: Pick<OrbitControls, 'object' | 'target' | 'cursor' | 'maxTargetRadius'>,
  keys: ReadonlySet<string>,
  seconds: number,
  delta: Vector3,
  fast = false,
) {
  const { object: camera, target, cursor, maxTargetRadius } = controls;
  delta.set(
    Number(keys.has('KeyD')) - Number(keys.has('KeyA')),
    Number(keys.has('KeyE')) - Number(keys.has('KeyQ')),
    Number(keys.has('KeyS')) - Number(keys.has('KeyW')),
  );
  if (!delta.lengthSq()) return;

  // Scale travel to the orbit distance, from close-up portraits to landscapes.
  const speed = camera.position.distanceTo(target) * 0.4 * (fast ? 4 : 1);
  delta
    .normalize()
    .applyQuaternion(camera.quaternion)
    .multiplyScalar(speed * seconds);
  if (Number.isFinite(maxTargetRadius)) {
    // Constrain the pivot first, then move the eye by the same displacement.
    delta.add(target).sub(cursor).clampLength(0, maxTargetRadius).add(cursor).sub(target);
  }
  target.add(delta);
  camera.position.add(delta);
}

// Turn the eye in place. OrbitControls reconstructs the same pose from the new pivot.
export function lookCamera(
  controls: Pick<OrbitControls, 'object' | 'target' | 'cursor' | 'maxTargetRadius' | 'maxPolarAngle'>,
  dx: number,
  dy: number,
  angles: Spherical,
) {
  const { object: camera, target, cursor } = controls;
  const bounded = Number.isFinite(controls.maxTargetRadius);
  if (bounded) cursor.sub(target);
  angles.setFromVector3(target.sub(camera.position));
  angles.theta -= dx * 0.0035;
  angles.phi = Math.max(0.01, Math.min(Math.PI - 0.01, angles.phi + dy * 0.0035));
  target.setFromSpherical(angles).add(camera.position);
  // Keep the translation budget independent of the viewing direction.
  if (bounded) cursor.add(target);
  controls.maxPolarAngle = Math.PI;
  camera.lookAt(target);
}

export function bindCameraMovement(canvas: HTMLCanvasElement, controls: OrbitControls) {
  controls.mouseButtons = { LEFT: null, MIDDLE: MOUSE.PAN, RIGHT: null };
  const angles = new Spherical();
  let x = 0,
    y = 0,
    fast = false;
  const keys = new Set<string>();
  const delta = new Vector3();
  const events = new AbortController();
  const options = { signal: events.signal, capture: true };
  // Cancel native middle-click autoscroll on press. Stay in the bubble phase
  // so OrbitControls can still capture the pointer and pan on this canvas.
  function containPan(e: MouseEvent) {
    if (e.button !== 1 && !(e.buttons & 4)) return;
    e.preventDefault();
    e.stopPropagation();
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup', 'auxclick'] as const) {
    canvas.addEventListener(type, containPan, { signal: events.signal, passive: false });
  }
  let pointer: number | undefined;
  function reset() {
    pointer = undefined;
    keys.clear();
  }

  // OrbitControls still owns pointer capture and the wheel, even with an unmapped button.
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 2 || !controls.enabled) return;
      pointer = e.pointerId;
      x = e.clientX;
      y = e.clientY;
      fast = e.shiftKey;
    },
    options,
  );
  function checkButton(e: PointerEvent) {
    if (pointer === e.pointerId && !(e.buttons & 2)) reset();
  }
  window.addEventListener(
    'pointermove',
    (e) => {
      checkButton(e);
      if (pointer !== e.pointerId || !controls.enabled || controls.mouseButtons.RIGHT != null) return;
      lookCamera(controls, e.clientX - x, e.clientY - y, angles);
      x = e.clientX;
      y = e.clientY;
    },
    options,
  );
  window.addEventListener('pointerup', checkButton, options);
  function cancel(e: PointerEvent) {
    if (pointer === e.pointerId) reset();
  }
  canvas.addEventListener('lostpointercapture', cancel, options);
  window.addEventListener('pointercancel', cancel, options);
  window.addEventListener('blur', reset, options);
  document.addEventListener('visibilitychange', reset, options);
  window.addEventListener(
    'keydown',
    (e) => {
      if (pointer === undefined) return;
      fast = e.shiftKey;
      if (!directions.has(e.code) || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.closest('input,textarea,select'))
      )
        return;
      e.preventDefault();
      keys.add(e.code);
    },
    options,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      fast = e.shiftKey;
      keys.delete(e.code);
    },
    options,
  );

  return {
    reset,
    update(seconds: number) {
      if (keys.size && controls.enabled) moveCamera(controls, keys, Math.min(0.1, seconds), delta, fast);
    },
    dispose() {
      reset();
      events.abort();
    },
  };
}
