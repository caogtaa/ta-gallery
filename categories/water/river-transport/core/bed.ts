export function bakeBed(n: number) {
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1) - 0.5) * 22,
        z = (j / (n - 1) - 0.5) * 22;
      const d = Math.abs(x - 2.15 * Math.sin(z * 0.56) - 0.76 * Math.cos(z * 0.91));
      const shelf = Math.max(0, d - 1.58 - 0.42 * Math.cos(z * 1.27));
      const ridges =
        0.15 * Math.cos(x * 3 + z * 0.74) + 0.22 * Math.sin(x + z * 0.64) + 0.12 * Math.cos(z * 3.3);
      const bank = Math.min(
        1,
        Math.max(
          0,
          shelf * (0.22 + 0.065 * Math.sin(x * 1.2 + z)) +
            0.19 * bedProfile(d) +
            ridges * Math.min(0.54, shelf * 0.19),
        ),
      );
      const island = Math.max(0, 1 - ((x - 1.1) ** 2 + (z - 0.63) ** 2) * 1.8);
      const k = (j * n + i) * 4;
      // Split height across R and B so a gentle slope isn't quantized into 1 cm steps.
      const height = Math.round(65535 * Math.min(1, bank + island * 0.39));
      data[k] = height >> 8;
      data[k + 1] = Math.round(255 * Math.min(1, 0.5 + 0.8 * ridges));
      data[k + 2] = height & 255;
      data[k + 3] = 255;
    }
  return data;
}
function bedProfile(d: number) {
  return Math.min(1, (d / 2.45) ** 3);
}
