import * as T from 'three';

// A damped displacement field attached to material points on the mesh.
export function elastic(g: T.BufferGeometry) {
  const pos = g.attributes.position,
    base = pos.array.slice();
  const offset = new Float32Array(base.length),
    velocity = new Float32Array(base.length);
  const color = new T.BufferAttribute(new Float32Array(base.length), 3);
  g.setAttribute('color', color);
  const direction = new T.Vector3(),
    delta = new T.Vector3(),
    tangent = new T.Vector3();
  return (
    dt: number,
    hit: T.Vector3 | null,
    n: T.Vector3,
    r: number,
    k: number,
    damping: number,
    bulge: number,
    debug: number,
  ) => {
    const steps = Math.max(1, Math.ceil(dt * 120)),
      h = dt / steps;
    for (let i = 0; i < pos.count; i++) {
      const j = i * 3;
      direction.setScalar(0);
      if (hit) {
        delta.fromArray(base, j).sub(hit);
        const w = Math.exp(-delta.lengthSq() / (r * r)) * Math.min(1, base[j + 1] * 3);
        tangent.copy(delta).addScaledVector(n, -delta.dot(n));
        direction
          .copy(n)
          .multiplyScalar(-0.36 * w)
          .addScaledVector(tangent, bulge * w);
      }
      for (let c = 0; c < 3; c++) {
        const m = j + c,
          goal = direction.getComponent(c);
        for (let s = 0; s < steps; s++) {
          velocity[m] += (k * (goal - offset[m]) - damping * velocity[m]) * h;
          offset[m] += velocity[m] * h;
        }
        pos.array[m] = base[m] + offset[m];
      }
      const strength =
        debug === 2
          ? Math.hypot(velocity[j], velocity[j + 1], velocity[j + 2]) * 0.45
          : Math.hypot(offset[j], offset[j + 1], offset[j + 2]) * 3;
      if (debug) color.setXYZ(i, strength, 0.1, 1 - Math.min(1, strength));
      else color.setXYZ(i, 1, 1, 1);
    }
    color.needsUpdate = pos.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  };
}
