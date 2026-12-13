// Small launch in local coordinates. The bow points along +X.
export function buildLaunch() {
  type Point = [number, number, number];
  const vertices: number[] = [];
  function face(a: Point, b: Point, c: Point, d: Point, hex: number, shade = 1) {
    for (const p of [a, b, c, a, c, d])
      vertices.push(
        ...p,
        (shade * (hex >> 16)) / 255,
        (shade * ((hex >> 8) & 255)) / 255,
        (shade * (hex & 255)) / 255,
      );
  }
  function section(x: number, y: number, z: number, w: number, h: number, d: number, color: number) {
    const a: Point = [x - w / 2, y, z - d / 2],
      b: Point = [x + w / 2, y, z - d / 2],
      c: Point = [x + w / 2, y, z + d / 2],
      e: Point = [x - w / 2, y, z + d / 2];
    const up = ([i, j, k]: Point): Point => [i, j + h, k];
    face(a, b, c, e, color, 0.5);
    face(up(a), up(b), up(c), up(e), color);
    for (const [l, r, t] of [
      [a, b, 0.74],
      [b, c, 0.81],
      [c, e, 0.97],
      [e, a, 0.62],
    ] as const)
      face(l, r, up(r), up(l), color, t);
  }
  const rim = [
    [-2, -0.64],
    [0.73, -0.77],
    [1.65, -0.49],
    [2.34, 0],
    [1.65, 0.49],
    [0.73, 0.77],
    [-2, 0.64],
  ];
  const ring = (height: number, s: number): Point[] =>
    rim.map(([x, z]) => [x * s, height + Math.max(x - 0.6, 0) * 0.12, z * s]);
  let lower = ring(-0.64, 0.79);
  for (const [height, scale, color] of [
    [0.04, 0.94, 0x16263a],
    [0.46, 1, 0xff4511],
    [0.55, 1.01, 0xffefca],
    [0.61, 1.02, 0x192637],
  ]) {
    const upper = ring(height, scale);
    upper.forEach((p, i) => {
      const j = (i + 1) % rim.length;
      face(lower[i], lower[j], upper[j], p, color, 0.75 + 0.24 * Math.sin(i * 1.9));
    });
    lower = upper;
  }
  lower.forEach((p, i) => face(p, lower[(i + 1) % rim.length], [0, 0.61, 0], [0, 0.61, 0], 0xe2d6b9));
  section(-0.15, 0.6, 0, 1.65, 0.6, 1.2, 0xfff3d8);
  section(-0.15, 1.2, 0, 1.54, 0.52, 1.12, 0x12364c);
  for (const x of [-0.92, -0.17, 0.61])
    for (const z of [-0.56, 0.56]) section(x, 1.2, z, 0.068, 0.54, 0.06, 0xfff6e0);
  section(-0.15, 1.72, 0, 1.92, 0.12, 1.37, 0xfff8ea);
  section(-0.42, 1.84, 0, 0.055, 1.07, 0.055, 0x263342);
  section(-0.42, 2.62, 0, 0.055, 0.045, 0.67, 0xfaf3de);
  section(-0.62, 2.67, 0, 0.38, 0.2, 0.022, 0xff4e16);
  section(0.21, 1.84, 0, 0.29, 0.18, 0.29, 0xf0831d);
  for (const z of [-0.71, 0.71])
    for (const x of [-1.34, 0.53]) section(x, 0.17, z, 0.21, 0.57, 0.19, 0x202731);
  return new Float32Array(vertices);
}
