import * as THREE from 'three';

const focus = new THREE.Vector3(0, 2, -4.5);
const pitch30 = Math.PI / 6;
const yawStep = Math.PI / 4;
const threshold = THREE.MathUtils.degToRad(24);
const durationMs = 180;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

// OrbitControls applies input to the last displayed pose. Accumulate only that
// difference, so that the easing motion never feeds back into the next drag.
export function makeIsometricOrbit() {
  const offset = new THREE.Vector3();
  const target = focus.clone();
  let previous: number | undefined;
  let pending = 0,
    from = 0,
    to = 0,
    start = 0;
  return {
    target,
    get yawDegrees() {
      return THREE.MathUtils.euclideanModulo(Math.round(THREE.MathUtils.radToDeg(previous ?? 0)), 360);
    },
    reset() {
      previous = undefined;
      pending = 0;
    },
    beginGesture() {
      pending = 0;
    },
    update(camera: THREE.PerspectiveCamera, centre: THREE.Vector3, nowMs: number) {
      target.copy(centre);
      offset.subVectors(camera.position, centre);
      const radius = offset.length();
      const input = Math.atan2(offset.x, offset.z);
      if (previous === undefined) {
        from = input;
        to = Math.round(input / yawStep) * yawStep;
        start = nowMs;
      } else {
        pending += wrap(input - previous);
        if (Math.abs(pending) >= threshold) {
          const turn = Math.round(pending / yawStep) * yawStep;
          pending -= turn;
          from = previous;
          to = from + wrap(to + turn - from);
          start = nowMs;
        }
      }
      const t = THREE.MathUtils.smoothstep(nowMs - start, 0, durationMs);
      const yaw = THREE.MathUtils.lerp(from, to, t);
      previous = yaw;
      camera.position.setFromSphericalCoords(radius, Math.PI / 2 - pitch30, yaw).add(centre);
      camera.lookAt(centre);
    },
  };
}

export function makePixelCamera() {
  const orbit = makeIsometricOrbit();
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 160);
  const direction = new THREE.Vector3(),
    delta = new THREE.Vector3();
  const right = new THREE.Vector3(),
    up = new THREE.Vector3(),
    back = new THREE.Vector3();
  const residual = new THREE.Vector2();
  function fit(source: THREE.PerspectiveCamera, w: number, h: number, mode: string) {
    source.getWorldDirection(direction);
    // With the live orbit target a pan followed by a turn keeps the same pivot
    // and radius. Other modes infer the centre along the view axis as before.
    const locked = mode === 'isometric';
    const distance = Math.max(
      2,
      delta.subVectors(locked ? orbit.target : focus, source.position).dot(direction),
    );
    if (locked) delta.subVectors(orbit.target, focus);
    else delta.copy(source.position).addScaledVector(direction, distance).sub(focus);
    const angle = Math.atan2(-direction.x, -direction.z);
    const step = Math.PI / 12;
    const yaw = mode === 'steps' ? Math.round(angle / step) * step : angle;
    const pitch = locked ? pitch30 : Math.max(0.15, Math.asin(-direction.y));
    back.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    delta.y += 0.84;
    ortho.position.copy(delta).addScaledVector(back, 72);
    ortho.lookAt(delta);
    ortho.updateMatrixWorld(true);
    ortho.matrixWorld.extractBasis(right, up, back);
    const unit = (distance * 0.57) / (h - 4);
    residual.set(0, 0);
    if (mode !== 'raw') {
      const x = ortho.position.dot(right) / unit,
        y = ortho.position.dot(up) / unit;
      residual.set(x - Math.round(x), y - Math.round(y));
      ortho.position.addScaledVector(right, -residual.x * unit).addScaledVector(up, -residual.y * unit);
    }
    ortho.right = (unit * w) / 2;
    ortho.left = -ortho.right;
    ortho.top = (unit * h) / 2;
    ortho.bottom = -ortho.top;
    ortho.updateProjectionMatrix();
    ortho.updateMatrixWorld(true);
    return unit;
  }
  return { ortho, residual, fit, orbit };
}
