import * as T from 'three';

// Integral wave vectors make both slopes tile across the texture seam.
export function bakeWaves() {
  const size = 512;
  const slopes = new Float32Array(size * size * 2);
  const table = new Float32Array(size);
  for (let i = 0; i < size; i++) table[i] = Math.sin((i * 2 * Math.PI) / size);
  for (let k = 0; k < 32; k++) {
    const theta = k * 2.39996323;
    const frequency = 5 * Math.pow(12, k / 31);
    const x = Math.round(frequency * Math.cos(theta));
    const z = Math.round(frequency * Math.sin(theta));
    const amplitude = 0.15 / Math.hypot(x, z);
    for (let j = 0; j < size; j++) {
      let phase = k * 137 + j * z;
      for (let i = 0; i < size; i++, phase += x) {
        const a = amplitude * table[phase & (size - 1)];
        const offset = 2 * (j * size + i);
        slopes[offset] += a * x;
        slopes[offset + 1] += a * z;
      }
    }
  }
  const bytes = Uint8Array.from(slopes, (x) => Math.round(127.5 * (1 + T.MathUtils.clamp(x, -1, 1))));
  const tex = new T.DataTexture(bytes, size, size, T.RGFormat);
  tex.name = 'River ripple slopes';
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
