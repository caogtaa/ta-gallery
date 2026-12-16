import * as THREE from 'three';
// Store passage time, height and two normal components. Leave space around each column.
export function createTimeMap() {
  const size = 256,
    data = new Uint8Array(size * size * 4);
  let state = 327;
  const rand = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
  for (let col = 0; col < 12; col++)
    for (let row = 0; row < 5; row++) {
      const x = ((col + 0.32 + 0.36 * rand()) * size) / 12,
        y = ((row + 0.13 + 0.16 * rand()) * size) / 5;
      const bead = rand() < 0.69,
        r = bead ? 2.7 + rand() * 3.9 : 1.7 + rand() * 1.9;
      const len = bead ? 0 : 17 + rand() * 14,
        start = rand();
      for (let j = 0; j < size; j++) {
        const cy = THREE.MathUtils.clamp(j, y, y + len);
        if (Math.abs(j - cy) > r) continue;
        const cx = x + Math.sin((cy - y) * 0.125) * 1.35;
        for (let i = Math.floor(cx - r); i <= cx + r; i++) {
          const dx = (i - cx) / r,
            dy = (j - cy) / r,
            h = 1 - dx * dx - dy * dy;
          if (h <= 0 || i < 0 || i >= size) continue;
          const k = (j * size + i) * 4;
          data[k] = Math.round(255 * ((bead ? 0.56 : 0) + 0.44 * ((start + (cy - y) * 0.012) % 1)));
          data[k + 1] = Math.round(255 * Math.sqrt(h));
          data[k + 2] = 128 + dx * 126;
          data[k + 3] = 128 + dy * 126;
        }
      }
    }
  const tex = new THREE.DataTexture(data, size, size);
  tex.name = 'Rain passage · 256²';
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
