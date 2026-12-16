export const size = 1024;
export const span = 100; // One gallery unit is ten metres.
export const relief = 13;
export const maxRadius = 12;

function hash(i: number, j: number) {
  let x = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 2147483648 - 1;
}

function value(x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y);
  const dx = x - i,
    dy = y - j;
  const u = dx * dx * (3 - 2 * dx),
    v = dy * dy * (3 - 2 * dy);
  return (
    (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) +
    (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v
  );
}

let terrain: Float32Array | undefined;
export function ridge() {
  if (terrain) return terrain.slice();
  const data = new Float32Array(size * size);
  const angle = (33 * Math.PI) / 180;
  let amplitude = 1,
    frequency = 5,
    total = 0;
  for (let octave = 1; octave <= 11; octave++) {
    const cs = (Math.cos(angle * octave) * frequency) / (size - 1);
    const sn = (Math.sin(angle * octave) * frequency) / (size - 1);
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const sample = value(i * cs + j * sn + 13.4, j * cs - i * sn + 5.7);
        data[j * size + i] += amplitude * Math.pow(Math.abs(sample), 0.8);
      }
    total += amplitude;
    amplitude *= 0.55;
    frequency *= 1.85;
  }
  let min = Infinity,
    max = -Infinity;
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.pow(data[i] / total, 1.9) * 0.8 - 0.1;
    min = Math.min(min, data[i]);
    max = Math.max(max, data[i]);
  }
  for (let i = 0; i < data.length; i++) data[i] = (data[i] - min) / (max - min);
  terrain = data;
  return data.slice();
}

// A sample at or beyond the radius has zero influence after linear clamping.
const taps: number[][] = [];
for (let y = -maxRadius; y <= maxRadius; y++)
  for (let x = -maxRadius; x <= maxRadius; x++) {
    const distance = Math.hypot(x, y);
    if (distance > 0 && distance < maxRadius) taps.push([x, y, distance, 0]);
  }
export const offsets = new Float32Array(taps.sort((a, b) => a[2] - b[2]).flat());

export function erode(src: Float32Array, n: number, layers: number, r: number, gain: number) {
  if (!gain) return src.slice();
  const bins = Uint16Array.from(src, (h) => Math.ceil(h * (layers - 1)));
  const result = new Float32Array(src.length);
  const steps = taps.filter((t) => t[2] < r);
  const linear = steps.map(([x, y]) => y * n + x);
  const weight = steps.map((t) => 0.5 * (1 - t[2] / r));
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const id = y * n + x;
      let low = bins[id],
        high = low,
        sum = low;
      const edge = x < r || x >= n - r || y < r || y >= n - r;
      // Newly crossed thresholds all share this nearest distance.
      for (let k = 0; k < steps.length; k++) {
        let index = id + linear[k];
        if (edge) {
          const i = x + steps[k][0],
            j = y + steps[k][1];
          if (i < 0 || i >= n || j < 0 || j >= n) continue;
          index = j * n + i;
        }
        const v = bins[index];
        if (v < low) {
          sum -= (low - v) * weight[k];
          low = v;
        }
        if (v > high) {
          sum += (v - high) * weight[k];
          high = v;
        }
      }
      result[id] = src[id] + gain * (sum / layers - src[id]);
    }
  return result;
}
