// Surface-area CDF, in metres. Cylinders and rings have a local Y axis.
type XYZ = [number, number, number];
export function workshop() {
  const data: number[] = [];
  let area = 0;
  function shape(pos: XYZ, kind: number, size: XYZ, axis: number, color: number, weight: number, style = 0) {
    area += weight;
    data.push(
      ...pos,
      kind,
      ...size,
      axis,
      (color >> 16) / 255,
      ((color >> 8) & 255) / 255,
      (color & 255) / 255,
      style,
      area,
      0,
      0,
      0,
    );
  }
  function box(pos: XYZ, size: XYZ, color: number, style = 0) {
    const [a, b, c] = size;
    shape(pos, 0, [a / 2, b / 2, c / 2], 1, color, 2 * (a * b + b * c + a * c), style);
  }
  function pipe(pos: XYZ, r: number, h: number, axis: number, color: number, style = 0) {
    shape(pos, 1, [r, h / 2, 0], axis, color, 2 * Math.PI * r * (r + h), style);
  }
  function wheel(pos: XYZ, r: number, t: number, axis: number, color: number) {
    shape(pos, 2, [r, t, 0], axis, color, 4 * Math.PI ** 2 * r * t);
  }
  const iron = 0x495569,
    rust = 0xd36236,
    brass = 0xffb444,
    teal = 0x398584,
    dark = 0x232935,
    light = 0xffec97;
  box([0, -0.34, 0], [8, 0.6, 6], iron);
  box([0, 1.76, -2.86], [8, 3.62, 0.3], 0x899199, 1);
  box([-3.85, 1.22, 0], [0.3, 2.52, 6], 0x83909a, 1);
  box([-2.24, 1.38, -1.24], [1.56, 2.76, 1.56], teal);
  pipe([1.9, 1.4, -1.53], 0.91, 2.8, 1, rust);
  box([0, 0, 0], [7.97, 0.09, 5.97], 0x74808b, 1);
  for (const x of [-3.45, -0.8, 3.68]) box([x, 1.8, -2.64], [0.25, 3.7, 0.3], iron);
  box([0, 3.61, -2.83], [8.1, 0.17, 0.43], iron);
  box([-3.85, 2.54, 0], [0.41, 0.16, 6.1], iron);
  for (const z of [1.1, 2.72]) box([0, 0.059, z], [7.9, 0.032, 0.16], dark, 2);
  box([0.3, 0.06, 1.92], [2.9, 0.048, 1.13], dark);
  for (let i = 0; i < 18; i++) box([-0.99 + 0.15 * i, 0.093, 1.92], [0.079, 0.052, 1.07], iron);
  for (const y of [0.19, 1.95, 2.76]) {
    pipe([1.9, y, -1.53], 0.96, 0.16, 1, iron);
    wheel([1.9, y + 0.073, -1.53], 0.945, 0.036, 1, brass);
  }
  pipe([1.9, 2.92, -1.53], 0.72, 0.2, 1, iron);
  pipe([1.9, 3.19, -1.53], 0.24, 0.48, 1, rust);
  pipe([-0.43, 3.4, -1.53], 0.215, 5.08, 0, rust);
  for (const x of [-2.76, -1.42, 0.3, 1.6]) pipe([x, 3.4, -1.53], 0.278, 0.13, 0, iron);
  pipe([-2.76, 3, -1.53], 0.215, 0.8, 1, rust);
  for (const y of [0.6, 1.29]) {
    pipe([-3.36, y, 0.15], 0.16, 5.67, 2, rust);
    for (const z of [-0.3, 1, 2.68]) pipe([-3.36, y, z], 0.218, 0.14, 2, iron);
  }
  pipe([0, 0.64, -1.3], 0.26, 3.6, 0, rust);
  for (const x of [-1.1, 0.74]) pipe([x, 0.64, -1.3], 0.34, 0.16, 0, iron);
  pipe([1.9, 1.22, -0.58], 0.16, 0.75, 2, iron);
  wheel([1.9, 1.22, -0.18], 0.5, 0.068, 2, 0xee3826);
  for (const axis of [0, 1]) pipe([1.9, 1.22, -0.18], 0.045, 1, axis, 0xff5232);
  pipe([1.9, 1.22, -0.14], 0.109, 0.16, 2, brass);
  pipe([1.9, 2.39, -0.61], 0.292, 0.18, 2, iron);
  pipe([1.9, 2.39, -0.51], 0.229, 0.05, 2, 0xf6e4b2);
  box([1.91, 2.47, -0.469], [0.035, 0.2, 0.034], dark);
  for (const y of [0.18, 2.7]) box([-2.24, y, -1.24], [1.69, 0.2, 1.7], iron);
  box([-2.24, 1.92, -0.45], [1.2, 0.86, 0.14], dark);
  for (let i = 0; i < 5; i++)
    box([-2.24, 1.61 + i * 0.15, -0.36], [1.06, 0.055, 0.08], i === 3 ? light : iron, i === 3 ? 3 : 0);
  box([-2.24, 0.86, -0.44], [1.18, 0.79, 0.11], iron);
  for (const x of [-2.58, -2.25, -1.92]) pipe([x, 1.02, -0.33], 0.096, 0.14, 2, brass);
  for (const x of [-0.66, 3.43]) {
    box([x, 2.5, -2.39], [0.57, 1, 0.21], dark);
    box([x, 2.5, -2.23], [0.36, 0.74, 0.18], light, 3);
    for (const y of [2.1, 2.5, 2.9]) box([x, y, -2.1], [0.53, 0.07, 0.14], iron);
  }
  for (const [x, z] of [
    [-2.3, 1.88],
    [2.8, 1.91],
    [3.18, 0.73],
  ]) {
    pipe([x, 0.58, z], 0.449, 1.08, 1, teal);
    for (const y of [0.13, 0.86, 1.1]) pipe([x, y, z], 0.487, 0.089, 1, y === 0.86 ? brass : iron);
    pipe([x + 0.2, 1.16, z], 0.084, 0.08, 1, dark);
  }
  return { items: new Float32Array(data), area };
}
