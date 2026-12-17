import * as T from 'three';

// RGB is display-referred pigment, A is the exact material index.
export function habitat() {
  const n = 512,
    size = 24;
  const bytes = new Uint8Array(n * n * 4);
  const colors = [0xeac186, 0x74b749, 0x299fb6, 0x706782];
  for (let i = 0; i < n * n; i++) {
    const x = (((i % n) + 0.5) / n - 0.5) * size,
      z = ((Math.floor(i / n) + 0.5) / n - 0.5) * size;
    const wobble = 0.45 * Math.sin(1.46 * z) + 0.25 * Math.cos(2.6 * x + z);
    const id = Math.min(3, Math.max(0, Math.floor((x + wobble + 4.5) / 2.25)));
    const grain =
      0.92 + 0.05 * Math.sin(Math.sin(x * 45 + z * 8) * 23 + z * 43) + 0.03 * Math.cos(x * 5 - z * 9);
    for (let c = 0; c < 3; c++) bytes[4 * i + c] = ((colors[id] >> (16 - 8 * c)) & 255) * grain;
    bytes[4 * i + 3] = id;
  }
  const texture = new T.DataTexture(bytes, n, n);
  texture.needsUpdate = true;
  const axis = (x: number) => Math.max(0, Math.min(n - 1, Math.floor((x / size + 0.5) * n)));
  function sample(p: T.Vector3, color: T.Vector3) {
    const index = 4 * (axis(p.x) + axis(p.z) * n);
    color.fromArray(bytes, index).multiplyScalar(1 / 255);
    return bytes[index + 3];
  }
  return { texture, size, sample };
}
