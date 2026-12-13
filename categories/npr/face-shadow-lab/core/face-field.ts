import * as THREE from 'three';

// Seven hand-shaped light boundaries at 30 degree intervals. Distance is
// positive on the lit side. All coordinates are relative to the face centre.
export function createFaceField() {
  const size = 192;
  const pixels = new Uint8Array(7 * size * size);
  const edge = [-1.42, -0.63, -0.21, 0.085, 0.48, 0.9, 1.38];
  for (let k = 0; k < 7; k++)
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const x = (2 * (i + 0.5)) / size - 1,
          y = (2 * (j + 0.5)) / size - 1;
        const weight = Math.sin((k * Math.PI) / 6);
        const line = edge[k] + weight * (0.14 * y + 0.078 * Math.sin(8 * y + 0.5));
        // Signed distances to the key-light boundary and the small shadow below the nose.
        const plane =
          (x - line) / Math.sqrt(1 + Math.pow(weight * (0.14 + 0.624 * Math.cos(8 * y + 0.5)), 2));
        const nose = Math.abs(x + 0.033) * 0.61 + Math.abs(y + 0.249 - 0.24 * x);
        const d = Math.min(plane, nose - 0.051 * weight + 0.062 * (1 - weight));
        pixels[(j * 7 + k) * size + i] = Math.round(255 * THREE.MathUtils.clamp(0.5 + 0.5 * d, 0, 1));
      }
  const t = new THREE.DataTexture(pixels, 7 * size, size, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
