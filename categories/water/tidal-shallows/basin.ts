import * as THREE from 'three';

function hash(x: number, z: number) {
  let a = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  a = Math.imul(a ^ (a >>> 13), 1274126177);
  return ((a ^ (a >>> 16)) >>> 0) / 4294967296;
}
function noise(x: number, z: number) {
  const i = Math.floor(x),
    j = Math.floor(z);
  const u = THREE.MathUtils.smoothstep(x - i, 0, 1),
    v = THREE.MathUtils.smoothstep(z - j, 0, 1);
  return (
    THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(hash(i, j), hash(i + 1, j), u),
      THREE.MathUtils.lerp(hash(i, j + 1), hash(i + 1, j + 1), u),
      v,
    ) - 0.5
  );
}

// Each reef has a broad shoulder and a fractured, tilted top. Coordinates
// are shared by the finite volume cells, the optical lookup and dry geometry.
const reefs = [
  [-8.5, -4, 3.1, 4.8, 3.3, 0.4],
  [-6.8, -1.3, 1.4, 1.9, 1.8, -0.35],
  [-5.6, -4.8, 1.45, 2.1, 1.55, 0.42],
  [-3.35, -3.1, 1.03, 1.5, 1.46, -0.42],
  [-1.6, -4.3, 0.91, 1.05, 0.82, 0.48],
  [0.3, -4.55, 0.74, 0.91, 0.65, 0.1],
  [2.2, -2.25, 1.05, 1.43, 1.92, 0.53],
  [3.9, -4.6, 1.58, 1.1, 1.14, -0.36],
  [6.6, -3.2, 2.12, 3.35, 3.1, -0.42],
  [7.5, -0.7, 1.34, 2.42, 1.92, 0.25],
  [9.7, -2.1, 2.4, 5.3, 3.3, 0.3],
  [-8.5, 3.3, 1.5, 2.0, 2.35, 0.63],
  [5.7, 2.8, 1.1, 1.3, 1.2, 0.4],
  [-1.2, -8.5, 1.16, 1.05, 0.9, -0.2],
];
export function makeBasin(n: number) {
  const half = THREE.DataUtils.toHalfFloat;
  const data = new Uint16Array(n * n * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n - 0.5) * 24,
        z = ((j + 0.5) / n - 0.5) * 24;
      const warp = noise(x * 0.69, z * 0.69),
        wrinkle = noise(x * 2.8, z * 2.8),
        grit = noise(x * 6, z * 6);
      const coast = z + 0.9 * Math.sin(x * 0.68) + 1.5 * noise(x * 0.31, z * 0.22) - 0.035 * x * x;
      const floor = Math.max(-1.87, -0.215 * (coast + 5.55)) + 0.09 * warp + 0.035 * wrinkle;
      const px = x + 0.34 * warp + 0.14 * wrinkle,
        pz = z + 0.42 * noise(z, x * 0.7) + 0.09 * grit;
      let rock = 0;
      for (const [cx, cz, w, d, h, angle] of reefs) {
        const a = px - cx,
          b = pz - cz;
        if (Math.abs(a) + Math.abs(b) > 2 * (w + d)) continue;
        const u = (a + angle * b) / w,
          v = (b - angle * a) / d;
        const r = Math.sqrt(Math.sqrt(u ** 4 + v ** 4));
        const top = 1.03 + 0.14 * u - 0.11 * v + 0.14 * warp + 0.13 * wrinkle + 0.063 * grit;
        rock = Math.max(rock, h * top * THREE.MathUtils.smoothstep(1.22 - r, 0, 0.56));
      }
      const offset = 4 * (j * n + i);
      data[offset] = half(floor + rock);
      data[offset + 1] = half(THREE.MathUtils.smoothstep(rock, 0.08, 0.38));
      data[offset + 2] = half(0.54 + 0.44 * warp + 0.35 * wrinkle + 0.19 * grit);
      data[offset + 3] = half(
        THREE.MathUtils.smoothstep(noise(x * 0.32, z * 0.39) + 0.2 * wrinkle, 0.03, 0.38),
      );
    }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
